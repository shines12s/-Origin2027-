// 定拍器抽象：把 setTimeout 抽出来，测试里就能用假时钟跑出精确的 75Hz，
// 不用 sleep 等真实时间。

export interface LoopScheduler {
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemScheduler: LoopScheduler = {
  setTimeout: (handler, ms) => globalThis.setTimeout(handler, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

/**
 * 按绝对时间排下一拍的定时器。
 *
 * 不用 setInterval：浏览器/Node 的 interval 会累积漂移，跑几分钟后 75Hz 变 74Hz；
 * 这里每次都用 `nextAt - now()` 重新算延时，把漂移压到单拍以内。
 * 落后超过一整拍（页面被挂起、断点、GC 长停顿）时直接重新对齐，不补发——
 * 补发只会把一串过时的鼠标增量灌给服务器。
 */
export class FixedRateTicker {
  private readonly hz: number;
  private readonly scheduler: LoopScheduler;
  private readonly now: () => number;
  private readonly onTick: (lateMs: number) => void;

  private handle: unknown;
  private nextAt = 0;
  private running = false;

  constructor(options: {
    hz: number;
    onTick: (lateMs: number) => void;
    scheduler?: LoopScheduler;
    now?: () => number;
  }) {
    if (!Number.isFinite(options.hz) || options.hz <= 0) {
      throw new RangeError(`hz 必须是正数，收到 ${options.hz}`);
    }
    this.hz = options.hz;
    this.onTick = options.onTick;
    this.scheduler = options.scheduler ?? systemScheduler;
    this.now = options.now ?? (() => Date.now());
  }

  get periodMs(): number {
    return 1000 / this.hz;
  }

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.nextAt = this.now() + this.periodMs;
    this.arm(this.periodMs);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.scheduler.clearTimeout(this.handle);
    this.handle = undefined;
  }

  /** 立即补一拍并重排后续节拍（失焦清零这类安全动作走这里）。 */
  flushNow(): void {
    if (!this.running) return;
    this.scheduler.clearTimeout(this.handle);
    this.nextAt = this.now() + this.periodMs;
    this.onTick(0);
    if (!this.running) return;
    this.arm(this.periodMs);
  }

  private arm(delayMs: number): void {
    this.handle = this.scheduler.setTimeout(this.tick, Math.max(0, delayMs));
  }

  private readonly tick = (): void => {
    if (!this.running) return;
    const now = this.now();
    const late = now - this.nextAt;

    if (late > this.periodMs) {
      // 落后超过一拍：重新对齐，不补发
      this.nextAt = now + this.periodMs;
    } else {
      this.nextAt += this.periodMs;
    }

    this.onTick(Math.max(0, late));
    // 回调里可能 stop()，这时不能再排下一拍
    if (!this.running) return;
    this.arm(this.nextAt - this.now());
  };
}
