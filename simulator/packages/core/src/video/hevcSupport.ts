// WebCodecs HEVC 支持探测与路径决策。
//
// 图传有三条路，能力探测必须在开流之前跑完，不能等第一个 IDR 到了才发现解不了：
//   webcodecs      —— 压缩流直送 webview，由平台解码器出帧（首选）
//   native-surface —— Rust 侧硬件解码 + 原生视频层（WebCodecs 不可用时）
//   mjpeg-fallback —— 旧路径：解码后转 JPEG，每帧重编码，只当兜底
//
// 探测本身也只做「能不能解」这一个判断，不负责建解码器——那是 hevcDecoder 的事。

import { buildCodecString, type SpsInfo } from "./bitstream.ts";

export type VideoPath = "webcodecs" | "native-surface" | "mjpeg-fallback";

export type ProbeReason = "ok" | "no-webcodecs" | "rejected" | "threw";

export interface HevcProbe {
  supported: boolean;
  /** 探测通过时给出建议路径，否则给出降级路径。 */
  path: VideoPath;
  codec: string;
  config?: VideoDecoderConfig;
  hardwareAcceleration: "prefer-hardware" | "prefer-software" | "no-preference";
  reason: ProbeReason;
  detail?: string;
}

export interface ProbeOptions {
  /** hvcC 描述；不给则只探 codec 串，某些实现会因此判为不支持。 */
  description?: Uint8Array;
  codedWidth?: number;
  codedHeight?: number;
  /** 强制软解用于排查问题；默认先试硬解。 */
  preferHardware?: boolean;
}

type HardwareAcceleration = "prefer-hardware" | "prefer-software" | "no-preference";

function decoderConstructor(): typeof VideoDecoder | undefined {
  const ctor = (globalThis as { VideoDecoder?: typeof VideoDecoder }).VideoDecoder;
  return typeof ctor === "function" ? ctor : undefined;
}

/**
 * 探测 HEVC 解码能力。
 *
 * 顺序是先 `prefer-hardware` 再 `no-preference`：WebView2 在系统装了
 * HEVC 视频扩展且有硬件解码器时才会通过前者；一旦软件解码也算通过，
 * 1080p60 会把 CPU 吃满，所以软解只作为明确的兜底项排在最后。
 */
export async function probeHevcDecoder(
  sps: SpsInfo,
  options: ProbeOptions = {},
): Promise<HevcProbe> {
  const codec = buildCodecString(sps);
  const ctor = decoderConstructor();

  if (!ctor) {
    return {
      supported: false,
      path: "mjpeg-fallback",
      codec,
      hardwareAcceleration: "no-preference",
      reason: "no-webcodecs",
      detail: "当前环境没有 WebCodecs（Node 或旧版 WebView）",
    };
  }

  const order: HardwareAcceleration[] =
    options.preferHardware === false
      ? ["prefer-software", "no-preference"]
      : ["prefer-hardware", "no-preference", "prefer-software"];

  let detail: string | undefined;

  for (const hardwareAcceleration of order) {
    const config: VideoDecoderConfig = {
      codec,
      hardwareAcceleration,
      optimizeForLatency: true,
      ...(options.description ? { description: options.description } : {}),
      ...(options.codedWidth && options.codedHeight
        ? { codedWidth: options.codedWidth, codedHeight: options.codedHeight }
        : {}),
    };

    try {
      const support = await ctor.isConfigSupported(config);
      if (support.supported) {
        return {
          supported: true,
          path: "webcodecs",
          codec,
          config: support.config ?? config,
          hardwareAcceleration,
          reason: "ok",
        };
      }
      detail = `${codec} / ${hardwareAcceleration} 被拒绝`;
    } catch (error) {
      detail = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    supported: false,
    path: "mjpeg-fallback",
    codec,
    hardwareAcceleration: "no-preference",
    reason: detail?.includes("被拒绝") ? "rejected" : "threw",
    detail,
  };
}

/**
 * 探测失败后的降级决策。
 *
 * `nativeSurface` 由外壳层传入（Tauri 里能否开一个原生视频子窗口）。
 * 有原生层就走原生层，否则才退回 MJPEG——因为 MJPEG 是唯一会吃满 CPU 的路径。
 */
export function decideFallbackPath(
  probe: HevcProbe,
  options: { nativeSurface?: boolean } = {},
): VideoPath {
  if (probe.supported) return "webcodecs";
  return options.nativeSurface === true ? "native-surface" : "mjpeg-fallback";
}

/** 一行可读摘要，直接丢日志或状态栏。 */
export function describeProbe(probe: HevcProbe): string {
  if (probe.supported) {
    return `HEVC 可解：${probe.codec}（${probe.hardwareAcceleration}）`;
  }
  return `HEVC 不可解：${probe.codec}（${probe.reason}${probe.detail ? `：${probe.detail}` : ""}）`;
}
