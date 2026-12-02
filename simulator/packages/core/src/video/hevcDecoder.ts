// WebCodecs HEVC 流解码器：Annex-B 进、VideoFrame 出。
//
// 三个必须处理好的点，缺一个都会在现场出问题：
//   1. 关键帧门禁：reset / 出错 / 丢帧之后，解码器必须先拿到 IDR 才能出画面；
//   2. 背压：decodeQueueSize 涨起来说明渲染跟不上，此时丢「非关键帧」而不是排队，
//      排队的结果是画面越来越延迟，操作手会以为设备卡了；
//   3. 参数集变化：分辨率或 profile 一变，旧的 description 就失效，必须重配。

import {
  HEVC_NAL,
  buildCodecString,
  buildHvcC,
  findParameterSets,
  isKeyframeType,
  parseSps,
  splitAnnexB,
  toLengthPrefixedSample,
  type NalUnit,
  type ParameterSets,
  type SpsInfo,
} from "./bitstream.ts";

export type HardwareAcceleration = "prefer-hardware" | "prefer-software" | "no-preference";

export type IngestResult =
  /** 已送进解码器（不代表已经出帧）。 */
  | "decoded"
  /** 背压丢帧；调用方可以据此降码率。 */
  | "dropped"
  /** 还在等 IDR，收到的都是 delta。 */
  | "waiting-keyframe"
  /** 还没有参数集，无法建解码器。 */
  | "no-video";

export interface DecoderStats {
  accessUnits: number;
  frames: number;
  dropped: number;
  waitingKeyframe: number;
  reconfigured: number;
  queue: number;
}

export interface StreamDecoderOptions {
  /** 每出一帧调一次；**回调负责 frame.close()**，否则会稳定泄漏显存。 */
  onFrame: (frame: VideoFrame) => void;
  onError?: (error: Error) => void;
  /** 解码队列上限，超过就丢非关键帧。默认 6（约 200ms@30fps）。 */
  maxQueue?: number;
  hardwareAcceleration?: HardwareAcceleration;
  /** 微秒时间戳来源，测试可注入。 */
  now?: () => number;
}

const DEFAULT_MAX_QUEUE = 6;

/** 参数集与 AUD/SEI 不进样本：前者已经在 description 里，后两者对解码无意义。 */
const SKIPPED_NAL_TYPES = new Set<number>([
  HEVC_NAL.VPS,
  HEVC_NAL.SPS,
  HEVC_NAL.PPS,
  HEVC_NAL.AUD,
]);

export class HevcStreamDecoder {
  private readonly options: StreamDecoderOptions;
  private readonly now: () => number;

  private decoder: VideoDecoder | undefined;
  private description: Uint8Array | undefined;
  private codec: string | undefined;
  private sps: SpsInfo | undefined;
  private spsBytes: Uint8Array | undefined;

  private needKeyframe = true;
  private lastTimestamp = 0;

  private readonly counters = {
    accessUnits: 0,
    frames: 0,
    dropped: 0,
    waitingKeyframe: 0,
    reconfigured: 0,
  };

  constructor(options: StreamDecoderOptions) {
    if (typeof (globalThis as { VideoDecoder?: unknown }).VideoDecoder !== "function") {
      throw new Error("当前环境没有 WebCodecs，请先跑 probeHevcDecoder 并走降级路径");
    }
    this.options = options;
    this.now = options.now ?? (() => Math.round(performance.now() * 1000));
  }

  get currentCodec(): string | undefined {
    return this.codec;
  }

  get currentDescription(): Uint8Array | undefined {
    return this.description;
  }

  get currentSps(): SpsInfo | undefined {
    return this.sps;
  }

  /**
   * 送入一段 Annex-B 字节（可以是一帧，也可以是 UDP 重组出来的一整帧）。
   * 内部会自行切分 NAL、识别参数集并建解码器。
   */
  ingest(bytes: Uint8Array, timestampUs?: number): IngestResult {
    const units = splitAnnexB(bytes);
    if (units.length === 0) return "no-video";

    const sets = findParameterSets(units);
    if (sets) this.maybeReconfigure(sets);

    if (!this.decoder) return "no-video";

    const payload = units.filter((unit) => !SKIPPED_NAL_TYPES.has(unit.type)).map((unit) => unit.data);
    if (payload.length === 0) return "no-video";

    const key = units.some((unit) => isKeyframeType(unit.type));
    return this.submit(payload, key, timestampUs);
  }

  /** 外部已经切好 NAL 的场景（例如想自己缓存参数集）。 */
  ingestUnits(units: readonly NalUnit[], timestampUs?: number): IngestResult {
    if (units.length === 0) return "no-video";
    const sets = findParameterSets(units);
    if (sets) this.maybeReconfigure(sets);
    if (!this.decoder) return "no-video";

    const payload = units.filter((unit) => !SKIPPED_NAL_TYPES.has(unit.type)).map((unit) => unit.data);
    if (payload.length === 0) return "no-video";
    return this.submit(payload, units.some((unit) => isKeyframeType(unit.type)), timestampUs);
  }

  /** 丢弃当前解码状态，等下一个 IDR。解码出错时调用。 */
  reset(): void {
    this.needKeyframe = true;
    if (this.decoder && this.decoder.state === "configured") {
      try {
        this.decoder.reset();
      } catch {
        this.recreateDecoder();
      }
    }
  }

  close(): void {
    const decoder = this.decoder;
    this.decoder = undefined;
    if (!decoder) return;
    try {
      if (decoder.state !== "closed") decoder.close();
    } catch {
      // 已经关掉了，忽略
    }
  }

  stats(): DecoderStats {
    return {
      ...this.counters,
      queue: this.decoder?.decodeQueueSize ?? 0,
    };
  }

  private submit(payload: readonly Uint8Array[], key: boolean, timestampUs?: number): IngestResult {
    const decoder = this.decoder;
    if (!decoder || decoder.state !== "configured") return "no-video";

    if (this.needKeyframe) {
      if (!key) {
        this.counters.waitingKeyframe++;
        return "waiting-keyframe";
      }
      this.needKeyframe = false;
    }

    const maxQueue = this.options.maxQueue ?? DEFAULT_MAX_QUEUE;
    if (decoder.decodeQueueSize > maxQueue) {
      this.counters.dropped++;
      // 关键帧被丢掉时后续 delta 一定解不出来，重新门禁
      if (key) this.needKeyframe = true;
      return "dropped";
    }

    const timestamp = this.nextTimestamp(timestampUs);

    try {
      decoder.decode(
        new EncodedVideoChunk({
          type: key ? "key" : "delta",
          timestamp,
          data: toLengthPrefixedSample(payload, 4),
        }),
      );
    } catch (error) {
      this.needKeyframe = true;
      this.emitError(error);
      return "dropped";
    }

    this.counters.accessUnits++;
    return "decoded";
  }

  private nextTimestamp(timestampUs?: number): number {
    const raw = timestampUs ?? this.now();
    const timestamp = Math.max(raw, this.lastTimestamp + 1);
    this.lastTimestamp = timestamp;
    return timestamp;
  }

  private maybeReconfigure(sets: ParameterSets): void {
    const description = buildHvcC(sets);
    const sameDescription = this.description !== undefined && sameBytes(this.description, description);
    if (sameDescription) return;

    const sps = parseSps(sets.sps);
    this.description = description;
    this.sps = sps;
    this.spsBytes = sets.sps.slice();
    this.codec = buildCodecString(sps);

    this.counters.reconfigured++;
    this.recreateDecoder();
  }

  private recreateDecoder(): void {
    this.close();

    const codec = this.codec;
    const description = this.description;
    if (!codec || !description) return;

    const decoder = new VideoDecoder({
      output: (frame) => {
        this.counters.frames++;
        try {
          this.options.onFrame(frame);
        } catch (error) {
          frame.close();
          this.emitError(error);
        }
      },
      error: (error) => {
        this.needKeyframe = true;
        this.emitError(error);
      },
    });

    try {
      decoder.configure({
        codec,
        description,
        hardwareAcceleration: this.options.hardwareAcceleration ?? "prefer-hardware",
        optimizeForLatency: true,
      });
    } catch (error) {
      // 配置失败不能把异常抛给调用方：图传线程要能继续收包，
      // 由上层读取 stats() 决定是否降级到原生层或 MJPEG。
      try {
        decoder.close();
      } catch {
        // 忽略重复关闭
      }
      this.emitError(error);
      return;
    }

    this.decoder = decoder;
    this.needKeyframe = true;
  }

  private emitError(error: unknown): void {
    const normalized = error instanceof Error ? error : new Error(String(error));
    this.options.onError?.(normalized);
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * 画到 canvas 的现成 sink：按显示尺寸调整画布并立即释放 VideoFrame。
 * 用 desynchronized 走低延迟合成路径，避免多一帧排队。
 */
export function createCanvasSink(
  canvas: HTMLCanvasElement,
  contextOptions: CanvasRenderingContext2DSettings = { alpha: false, desynchronized: true },
): (frame: VideoFrame) => void {
  const context = canvas.getContext("2d", contextOptions);
  return (frame) => {
    try {
      const width = frame.displayWidth || frame.codedWidth;
      const height = frame.displayHeight || frame.codedHeight;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context?.drawImage(frame, 0, 0, width, height);
    } finally {
      frame.close();
    }
  };
}
