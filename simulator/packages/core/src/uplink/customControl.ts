// CustomControl：30 字节的私有扩展通道。
//
// 协议只给了 `bytes data`（§2.2.2，最大 30 字节），内容完全由队伍自定义，
// 客户端能做的协议相关的事只有两件：长度校验、按自己的频率发送。
//
// 关键约定：不要和 KeyboardMouseControl 共用一个 75Hz 循环。
// 键鼠要的是「每拍必发、延迟最低」，扩展通道要的是「变化即发、省带宽」，
// 两者节拍不同频，混在一起只会让键鼠抖动被扩展数据放大。

import { PacedChannel, type PacedChannelStats } from "./pacedChannel.ts";
import type { LoopScheduler } from "./scheduler.ts";

/** §2.2.2 规定 data 最大 30 字节；超了就不要发，而不是让服务器截断。 */
export const CUSTOM_CONTROL_MAX_BYTES = 30;

/** 协议频率上限 75Hz，与 KeyboardMouseControl 相同。 */
export const CUSTOM_CONTROL_MAX_HZ = 75;

export class CustomControlSizeError extends RangeError {
  constructor(actual: number) {
    super(`CustomControl 载荷最大 ${CUSTOM_CONTROL_MAX_BYTES} 字节，收到 ${actual} 字节`);
    this.name = "CustomControlSizeError";
  }
}

export function assertCustomControlPayload(data: Uint8Array): Uint8Array {
  if (data.byteLength > CUSTOM_CONTROL_MAX_BYTES) throw new CustomControlSizeError(data.byteLength);
  return data;
}

export interface CustomControlChannelOptions {
  /** 默认 20Hz：足够表达参数变化，又不占带宽。 */
  hz?: number;
  send: (payload: Uint8Array) => void;
  canSend?: () => boolean;
  now?: () => number;
  scheduler?: LoopScheduler;
}

export interface CustomControlChannel {
  /** 推入一帧扩展数据；未发出的旧帧会被覆盖。超长直接抛 CustomControlSizeError。 */
  push(payload: Uint8Array): void;
  start(): void;
  stop(): void;
  /** 立刻发一次，不等节拍。 */
  flush(): void;
  stats(): PacedChannelStats;
}

export function createCustomControlChannel(options: CustomControlChannelOptions): CustomControlChannel {
  const hz = options.hz ?? 20;
  if (hz > CUSTOM_CONTROL_MAX_HZ) {
    throw new RangeError(`CustomControl 上限 ${CUSTOM_CONTROL_MAX_HZ}Hz，收到 ${hz}Hz`);
  }

  const channel = new PacedChannel<Uint8Array>({
    hz,
    send: (payload) => options.send(payload),
    ...(options.canSend ? { canSend: options.canSend } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.scheduler ? { scheduler: options.scheduler } : {}),
  });

  return {
    push(payload) {
      channel.push(assertCustomControlPayload(payload));
    },
    start: () => channel.start(),
    stop: () => channel.stop(),
    flush: () => channel.flush(),
    stats: () => channel.stats(),
  };
}
