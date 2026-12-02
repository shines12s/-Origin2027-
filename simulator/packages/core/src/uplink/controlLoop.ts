// 75Hz 键鼠上行闭环（KeyboardMouseControl）。
//
// 协议上限 75Hz（见 protocol/topics.ts），这条约束决定了四件事：
//   1. 绝不能按 mousemove 事件发送——高刷鼠标的事件率能到 1000Hz，会直接打爆链路；
//   2. 两拍之间把鼠标增量累加起来，一拍只发一次（合并，不是排队）；
//   3. 传输跟不上时只保留最新一帧（见 LatestBox），旧帧丢弃并计数；
//   4. 窗口失焦必须补发一帧全零，否则服务器会认为按键一直按着——这是最常见的现场事故。
//
// 频率取协议表里的 hz，不在代码里写死 75，避免协议改版后两处对不上。

import { metaOf } from "../protocol/topics.ts";
import { FixedRateTicker, type LoopScheduler } from "./scheduler.ts";

export interface ControlFrame {
  mouseX: number;
  mouseY: number;
  mouseZ: number;
  leftButtonDown: boolean;
  rightButtonDown: boolean;
  midButtonDown: boolean;
  /** 16 位按键掩码。位序官方不规定，由队伍自定义，只要求是 uint32 掩码。 */
  keyboardValue: number;
}

export type ControlButton = "left" | "right" | "mid";

export const KEY_BIT_COUNT = 16;
export const KEYBOARD_MASK = (1 << KEY_BIT_COUNT) - 1;

export const ZERO_FRAME: Readonly<ControlFrame> = Object.freeze({
  mouseX: 0,
  mouseY: 0,
  mouseZ: 0,
  leftButtonDown: false,
  rightButtonDown: false,
  midButtonDown: false,
  keyboardValue: 0,
});

export interface ControlLoopOptions {
  /** 编码并投递一帧；QoS 0、不阻塞，实现里不要 await。 */
  send: (frame: ControlFrame) => void;
  /** 默认取协议表里的 75Hz。 */
  hz?: number;
  now?: () => number;
  scheduler?: LoopScheduler;
  /** 空闲时是否每拍都发（维持心跳）。默认 true。 */
  idleHeartbeat?: boolean;
  /** 鼠标灵敏度倍率，默认 1。 */
  sensitivity?: number;
  /** 单拍鼠标增量上限，默认 400，防止一次尖峰把视角甩飞。 */
  maxMousePerTick?: number;
  /** 传输层是否还有余量；返回 false 表示本拍发不出去。 */
  canSend?: () => boolean;
}

export interface ControlLoopMetrics {
  ticks: number;
  sent: number;
  /** canSend 拒绝的拍数（输入被并入下一拍，没有丢）。 */
  rejected: number;
  maxLateMs: number;
  /** 实测发送频率，按最近 75 帧估算。 */
  hz: number;
}

const HZ_WINDOW = 75;

/**
 * 固定节拍的上行控制循环。
 *
 * 用法：
 *   const loop = new ControlLoop({ send: (f) => transport.publish("KeyboardMouseControl", f, { qos: 0 }) });
 *   loop.start();
 *   // 输入层只管往里塞事件，节奏由 loop 决定
 *   loop.pushMouse(e.movementX, e.movementY);
 */
export class ControlLoop {
  private readonly send: (frame: ControlFrame) => void;
  private readonly ticker: FixedRateTicker;
  private readonly idleHeartbeat: boolean;
  private readonly sensitivity: number;
  private readonly maxMousePerTick: number;
  private readonly canSend: (() => boolean) | undefined;
  private readonly now: () => number;

  private accX = 0;
  private accY = 0;
  private accZ = 0;
  private keyboardValue = 0;
  private leftButton = false;
  private rightButton = false;
  private midButton = false;

  private readonly counters = { ticks: 0, sent: 0, rejected: 0 };
  private maxLateMs = 0;
  private readonly sentTimes: number[] = [];

  constructor(options: ControlLoopOptions) {
    const hz = options.hz ?? metaOf("KeyboardMouseControl")?.hz ?? 75;
    if (hz > 75) {
      throw new RangeError(`KeyboardMouseControl 上限 75Hz，收到 ${hz}Hz`);
    }

    this.send = options.send;
    this.idleHeartbeat = options.idleHeartbeat ?? true;
    this.sensitivity = options.sensitivity ?? 1;
    this.maxMousePerTick = options.maxMousePerTick ?? 400;
    this.canSend = options.canSend ?? undefined;
    this.now = options.now ?? (() => Date.now());

    this.ticker = new FixedRateTicker({
      hz,
      onTick: (lateMs) => {
        this.counters.ticks++;
        if (lateMs > this.maxLateMs) this.maxLateMs = lateMs;
        this.emit(false);
      },
      ...(options.now ? { now: options.now } : {}),
      ...(options.scheduler ? { scheduler: options.scheduler } : {}),
    });
  }

  get isRunning(): boolean {
    return this.ticker.isRunning;
  }

  get hz(): number {
    return Math.round(1000 / this.ticker.periodMs);
  }

  /** 当前按键掩码（未发送状态），给界面展示用。 */
  get keyboardMask(): number {
    return this.keyboardValue;
  }

  start(): void {
    this.ticker.start();
  }

  stop(): void {
    this.ticker.stop();
  }

  /**
   * 累积鼠标增量。单位与协议一致（像素/拍的比例量），
   * 负值分别是向左、向上、向后滚。
   */
  pushMouse(deltaX: number, deltaY: number, deltaZ = 0): void {
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY) || !Number.isFinite(deltaZ)) return;
    this.accX += deltaX;
    this.accY += deltaY;
    this.accZ += deltaZ;
  }

  /** 置位/清零某个按键位。bit 取 0..15，位序由队伍约定。 */
  setKey(bit: number, down: boolean): void {
    if (!Number.isInteger(bit) || bit < 0 || bit >= KEY_BIT_COUNT) {
      throw new RangeError(`按键位必须在 0..${KEY_BIT_COUNT - 1}，收到 ${bit}`);
    }
    const flag = 1 << bit;
    this.keyboardValue = down ? this.keyboardValue | flag : this.keyboardValue & ~flag;
  }

  setKeyboardValue(mask: number): void {
    this.keyboardValue = mask & KEYBOARD_MASK;
  }

  setButton(button: ControlButton, down: boolean): void {
    if (button === "left") this.leftButton = down;
    else if (button === "right") this.rightButton = down;
    else this.midButton = down;
  }

  /**
   * 全部松开并立刻补发一帧（失焦、切屏、退出指针锁定时调用）。
   *
   * 这里不发「按下一拍」而是直接发，是因为安全动作不能等节拍：
   * 服务器端按键粘住的代价远高于多发一帧。
   */
  releaseAll(): void {
    this.keyboardValue = 0;
    this.leftButton = false;
    this.rightButton = false;
    this.midButton = false;
    this.accX = 0;
    this.accY = 0;
    this.accZ = 0;
    this.emit(true);
  }

  /** 当前状态快照，不含未合并的增量，不会改变内部状态。 */
  snapshot(): ControlFrame {
    return {
      mouseX: 0,
      mouseY: 0,
      mouseZ: 0,
      leftButtonDown: this.leftButton,
      rightButtonDown: this.rightButton,
      midButtonDown: this.midButton,
      keyboardValue: this.keyboardValue & KEYBOARD_MASK,
    };
  }

  metrics(): ControlLoopMetrics {
    const times = this.sentTimes;
    let hz = 0;
    if (times.length >= 2) {
      const first = times[0];
      const last = times[times.length - 1];
      if (first !== undefined && last !== undefined && last > first) {
        hz = ((times.length - 1) * 1000) / (last - first);
      }
    }
    return {
      ticks: this.counters.ticks,
      sent: this.counters.sent,
      rejected: this.counters.rejected,
      maxLateMs: this.maxLateMs,
      hz: Math.round(hz * 10) / 10,
    };
  }

  private emit(force: boolean): void {
    const hasInput =
      this.keyboardValue !== 0 ||
      this.leftButton ||
      this.rightButton ||
      this.midButton ||
      this.accX !== 0 ||
      this.accY !== 0 ||
      this.accZ !== 0;

    if (!hasInput && !this.idleHeartbeat && !force) return;

    if (this.canSend && !this.canSend()) {
      // 不清零：把这一拍的输入并到下一拍，而不是丢掉
      this.counters.rejected++;
      return;
    }

    const frame = this.buildFrame();
    this.send(frame);

    this.counters.sent++;
    this.sentTimes.push(this.now());
    if (this.sentTimes.length > HZ_WINDOW) this.sentTimes.shift();

    this.accX = 0;
    this.accY = 0;
    this.accZ = 0;
  }

  private buildFrame(): ControlFrame {
    const scale = this.sensitivity;
    return {
      mouseX: clampMouse(Math.round(this.accX * scale), this.maxMousePerTick),
      mouseY: clampMouse(Math.round(this.accY * scale), this.maxMousePerTick),
      mouseZ: clampMouse(Math.round(this.accZ * scale), this.maxMousePerTick),
      leftButtonDown: this.leftButton,
      rightButtonDown: this.rightButton,
      midButtonDown: this.midButton,
      keyboardValue: this.keyboardValue & KEYBOARD_MASK,
    };
  }
}

function clampMouse(value: number, limit: number): number {
  if (value > limit) return limit;
  if (value < -limit) return -limit;
  return value;
}
