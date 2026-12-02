// 定频上行通道：把「产生」和「发送」解耦。
//
// 用于 CustomControl 这类不该跟着 75Hz 跑的通道。产生侧可以任意频率 push
// （每帧姿态、每次参数变化），发送侧只按自己的 hz 取最新值，中间的旧值由
// LatestBox 合并——既不丢「最后一次状态」，也不会把历史帧排队发出去。

import { LatestBox } from "./latestBox.ts";
import { FixedRateTicker, type LoopScheduler } from "./scheduler.ts";

export interface PacedChannelOptions<T> {
  hz: number;
  send: (value: T) => void;
  canSend?: () => boolean;
  now?: () => number;
  scheduler?: LoopScheduler;
  /** 没有新值时是否仍按拍重发上一个值。默认 false（只在变化时发）。 */
  repeatLast?: boolean;
}

export interface PacedChannelStats {
  pushed: number;
  sent: number;
  /** 被合并掉的旧值数量。 */
  merged: number;
  /** 传输层拒绝的拍数。 */
  rejected: number;
}

export class PacedChannel<T> {
  private readonly box = new LatestBox<T>();
  private readonly ticker: FixedRateTicker;
  private readonly send: (value: T) => void;
  private readonly canSend: (() => boolean) | undefined;
  private readonly repeatLast: boolean;

  private last: T | undefined;
  private readonly counters = { pushed: 0, sent: 0, rejected: 0 };

  constructor(options: PacedChannelOptions<T>) {
    if (options.hz <= 0) throw new RangeError(`hz 必须是正数，收到 ${options.hz}`);
    this.send = options.send;
    this.canSend = options.canSend ?? undefined;
    this.repeatLast = options.repeatLast ?? false;

    this.ticker = new FixedRateTicker({
      hz: options.hz,
      onTick: () => this.pump(),
      ...(options.now ? { now: options.now } : {}),
      ...(options.scheduler ? { scheduler: options.scheduler } : {}),
    });
  }

  get isRunning(): boolean {
    return this.ticker.isRunning;
  }

  start(): void {
    this.ticker.start();
  }

  stop(): void {
    this.ticker.stop();
  }

  /** 推入一个新值；中间的旧值如果还没发出去会被覆盖。 */
  push(value: T): void {
    this.counters.pushed++;
    this.box.push(value);
  }

  /** 立刻发送最新值（不等节拍），用于「必须马上生效」的场景。 */
  flush(): void {
    if (this.ticker.isRunning) this.ticker.flushNow();
    else this.pump();
  }

  stats(): PacedChannelStats {
    return {
      pushed: this.counters.pushed,
      sent: this.counters.sent,
      merged: this.box.dropped,
      rejected: this.counters.rejected,
    };
  }

  private pump(): void {
    const fresh = this.box.take();
    const value = fresh ?? (this.repeatLast ? this.last : undefined);
    if (value === undefined) return;

    if (this.canSend && !this.canSend()) {
      this.counters.rejected++;
      // 放回去，下一拍再试；期间若又有新值，新值会覆盖它
      if (fresh !== undefined) this.box.push(fresh);
      return;
    }

    this.send(value);
    this.last = value;
    this.counters.sent++;
  }
}
