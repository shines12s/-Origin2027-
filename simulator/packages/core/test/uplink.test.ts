// 上行控制层测试：定拍精度、增量合并、背压不丢输入、失焦清零。
//
// 全部用假时钟跑，不 sleep：定拍器把 setTimeout 抽出来了，就是为了这里能精确到微秒。

import { test } from "node:test";
import assert from "node:assert/strict";

import { ControlLoop, type ControlFrame } from "../src/uplink/controlLoop.ts";
import { CUSTOM_CONTROL_MAX_BYTES, CustomControlSizeError, createCustomControlChannel } from "../src/uplink/customControl.ts";
import { LatestBox } from "../src/uplink/latestBox.ts";
import { PacedChannel } from "../src/uplink/pacedChannel.ts";
import type { LoopScheduler } from "../src/uplink/scheduler.ts";

interface Timer {
  id: number;
  at: number;
  fn: () => void;
}

class FakeClock {
  time = 0;
  private timers: Timer[] = [];
  private seq = 0;

  readonly now = (): number => this.time;

  readonly scheduler: LoopScheduler = {
    setTimeout: (fn, ms) => {
      const id = ++this.seq;
      this.timers.push({ id, at: this.time + ms, fn });
      return id;
    },
    clearTimeout: (handle) => {
      this.timers = this.timers.filter((timer) => timer.id !== handle);
    },
  };

  /** 推进时间，按时间顺序触发定时器。 */
  advance(ms: number): void {
    const target = this.time + ms;
    for (;;) {
      let earliest: Timer | undefined;
      for (const timer of this.timers) {
        if (timer.at > target) continue;
        if (earliest === undefined || timer.at < earliest.at) earliest = timer;
      }
      if (earliest === undefined) break;
      this.timers = this.timers.filter((timer) => timer !== earliest);
      // 时间只前进不后退：jump() 之后到期的定时器应当以「当前时间」执行，
      // 这样被测代码才能看到真实的迟滞量。
      this.time = Math.max(this.time, earliest.at);
      earliest.fn();
    }
    this.time = target;
  }

  /** 只把时间往前跳，不触发定时器——模拟页面被挂起或长 GC。 */
  jump(ms: number): void {
    this.time += ms;
  }
}

function createLoop(overrides: Partial<ConstructorParameters<typeof ControlLoop>[0]> = {}) {
  const clock = new FakeClock();
  const frames: ControlFrame[] = [];
  const loop = new ControlLoop({
    send: (frame) => frames.push(frame),
    now: clock.now,
    scheduler: clock.scheduler,
    ...overrides,
  });
  return { clock, frames, loop };
}

test("75Hz 定拍：1 秒发出 75 帧，实测频率不漂", () => {
  const { clock, frames, loop } = createLoop();
  loop.start();
  clock.advance(1001);

  assert.equal(frames.length, 75);
  const hz = loop.metrics().hz;
  assert.ok(Math.abs(hz - 75) < 1, `实测 ${hz}Hz`);
});

test("两拍之间的多次鼠标移动合并成一帧", () => {
  const { clock, frames, loop } = createLoop({ idleHeartbeat: false });
  loop.start();

  loop.pushMouse(10, -4);
  loop.pushMouse(5, 6);
  loop.pushMouse(0, 0, -2);
  clock.advance(14);

  assert.equal(frames.length, 1);
  assert.equal(frames[0]?.mouseX, 15);
  assert.equal(frames[0]?.mouseY, 2);
  assert.equal(frames[0]?.mouseZ, -2);

  // 没有新输入就不再发
  clock.advance(200);
  assert.equal(frames.length, 1);
});

test("单拍鼠标增量被限幅，防止一次尖峰甩飞视角", () => {
  const { clock, frames, loop } = createLoop({ idleHeartbeat: false, maxMousePerTick: 100 });
  loop.start();
  loop.pushMouse(9999, -9999);
  clock.advance(14);

  assert.equal(frames[0]?.mouseX, 100);
  assert.equal(frames[0]?.mouseY, -100);
});

test("空闲心跳默认开启，每拍都发", () => {
  const { clock, frames, loop } = createLoop();
  loop.start();
  clock.advance(100);
  assert.equal(frames.length, 7);
  assert.equal(frames[0]?.keyboardValue, 0);
});

test("传输层拒绝时不丢输入，并入下一拍", () => {
  const clock = new FakeClock();
  const frames: ControlFrame[] = [];
  let allow = false;
  const loop = new ControlLoop({
    send: (frame) => frames.push(frame),
    idleHeartbeat: false,
    canSend: () => allow,
    now: clock.now,
    scheduler: clock.scheduler,
  });

  loop.start();
  loop.pushMouse(7, 0);
  clock.advance(20);

  assert.equal(frames.length, 0);
  assert.equal(loop.metrics().rejected, 1);

  allow = true;
  clock.advance(20);

  assert.equal(frames.length, 1);
  assert.equal(frames[0]?.mouseX, 7, "被拒绝的增量应该在下一拍补发，而不是丢掉");
});

test("releaseAll 立即补发全零帧并清空按键", () => {
  const { clock, frames, loop } = createLoop({ idleHeartbeat: false });
  loop.start();

  loop.setKey(0, true);
  loop.setButton("left", true);
  clock.advance(14);
  assert.equal(frames[0]?.keyboardValue, 1);
  assert.equal(frames[0]?.leftButtonDown, true);

  const before = frames.length;
  loop.releaseAll();

  assert.equal(frames.length, before + 1, "安全动作不等节拍");
  assert.equal(frames.at(-1)?.keyboardValue, 0);
  assert.equal(frames.at(-1)?.leftButtonDown, false);
  assert.equal(loop.keyboardMask, 0);
});

test("按键位越界与超频 hz 直接拒绝", () => {
  const { loop } = createLoop();
  assert.throws(() => loop.setKey(16, true), RangeError);
  assert.throws(() => loop.setKey(-1, true), RangeError);
  assert.throws(() => createLoop({ hz: 76 }), RangeError);
});

test("长停顿后重新对齐，不补发一串过期帧", () => {
  const { clock, frames, loop } = createLoop();
  loop.start();
  clock.advance(20);
  const before = frames.length;

  clock.jump(500);
  clock.advance(0);

  assert.ok(frames.length - before <= 2, `停顿 500ms 后发了 ${frames.length - before} 帧`);
});

test("LatestBox 只保留最新值并统计覆盖次数", () => {
  const box = new LatestBox<number>();
  box.push(1);
  box.push(2);
  box.push(3);

  assert.equal(box.size, 1);
  assert.equal(box.dropped, 2);
  assert.equal(box.take(), 3);
  assert.equal(box.take(), undefined);
  assert.equal(box.size, 0);
});

test("定频通道把高频 push 合并成一次发送", () => {
  const clock = new FakeClock();
  const sent: number[] = [];
  const channel = new PacedChannel<number>({
    hz: 20,
    send: (value) => sent.push(value),
    now: clock.now,
    scheduler: clock.scheduler,
  });

  channel.start();
  channel.push(1);
  channel.push(2);
  channel.push(3);
  clock.advance(60);

  assert.deepEqual(sent, [3]);
  assert.equal(channel.stats().merged, 2);
});

test("CustomControl 限制 30 字节与 75Hz 上限", () => {
  const clock = new FakeClock();
  const channel = createCustomControlChannel({
    send: () => {},
    now: clock.now,
    scheduler: clock.scheduler,
  });

  assert.throws(() => channel.push(new Uint8Array(CUSTOM_CONTROL_MAX_BYTES + 1)), CustomControlSizeError);
  channel.push(new Uint8Array(CUSTOM_CONTROL_MAX_BYTES));

  assert.throws(() => createCustomControlChannel({ hz: 76, send: () => {} }), RangeError);
});
