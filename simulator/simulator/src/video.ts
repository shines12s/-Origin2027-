// 图传发送端：外部画面 → HEVC → 按官方 8 字节大端包头分片 → UDP 3334。
//
// 官方约定（协议 §2）：帧编号 2B / 帧内分片序号 2B / 当前帧总字节数 4B，
// 全部大端；单包上限 1400B，负载 1392B；HEVC 标准码流，无重传。
//
// 画面来源三选一：
//   test   —— ffmpeg 生成的测试图案（仅用于联通性检查）
//   file   —— 本地视频/图片，循环播放（最接近真实相机画面）
//   screen —— 屏幕捕获，用于演示「把任意窗口当相机」
//
// 需要本机 ffmpeg（包内 04-FFmpeg 或 PATH）。受限沙箱禁止子进程管道，
// 真实出流要在普通终端里跑。

import { spawn, type ChildProcess } from 'node:child_process'
import { createSocket, type Socket } from 'node:dgram'
import { existsSync } from 'node:fs'

const MAX_DATAGRAM = 1400
const HEADER = 8
const PAYLOAD = MAX_DATAGRAM - HEADER

export type VideoSourceKind = 'test' | 'file' | 'screen'

/**
 * 把用户输入规整成 ffmpeg 能吃的本地路径：
 *   file:///C:/a/b.mp4  ->  C:\a\b.mp4
 *   "C:\a b\c.mp4"     ->  C:\a b\c.mp4
 *   %E4%B8%AD.mp4       ->  中文.mp4
 */
export function normalizeVideoPath(input: string): string {
  let path = input.trim().replace(/^["']|["']$/g, '');
  if (/^file:\/\//i.test(path)) {
    path = decodeURIComponent(path.replace(/^file:\/\//i, ''));
    if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1);
  }
  return path.replace(/\//g, '\\');
}

export interface VideoSource {
  kind: VideoSourceKind
  /** file 时为绝对路径；screen 时可填显示区域（如 "desktop"），留空用全屏 */
  value?: string
}

export interface VideoSenderOptions {
  host?: string
  port?: number
  width?: number
  height?: number
  fps?: number
  bitrateKbps?: number
  ffmpegPath?: string
  source?: VideoSource
}

/** 构造 ffmpeg 入参与输出参数：抽出来便于单测。 */
export function buildFfmpegArgs(
  source: VideoSource,
  width: number,
  height: number,
  fps: number,
  bitrateKbps: number
): string[] {
  const inputArgs: string[] = []

  if (source.kind === 'file') {
    const filePath = normalizeVideoPath(source.value ?? '')
    inputArgs.push('-re', '-stream_loop', '-1', '-i', filePath)
  } else if (source.kind === 'screen') {
    inputArgs.push('-f', 'gdigrab', '-framerate', String(fps), '-i', source.value || 'desktop')
  } else {
    inputArgs.push('-re', '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=${fps}`)
  }

  return [
    '-hide_banner',
    '-loglevel',
    'error',
    ...inputArgs,
    // 统一缩放到目标分辨率并补边，保证 λ² 缩放后画面比例不变
    '-vf',
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
    '-r',
    String(fps),
    '-c:v',
    'libx265',
    '-preset',
    'ultrafast',
    '-tune',
    'zerolatency',
    '-b:v',
    `${bitrateKbps}k`,
    '-g',
    String(fps),
    '-x265-params',
    'keyint=30:min-keyint=30:scenecut=0:repeat-headers=1:aud=1:bframes=0',
    '-f',
    'hevc',
    'pipe:1'
  ]
}

export class VideoSender {
  private child: ChildProcess | undefined
  private frameNo = 0
  private socket: Socket | undefined

  private options: VideoSenderOptions

  constructor(options: VideoSenderOptions = {}) {
    this.options = { ...options }
  }

  /** 切换画面来源；运行中会重启编码器。 */
  setSource(input: VideoSource): { ok: boolean; error?: string } {
    const source: VideoSource =
      input.kind === 'file' && input.value
        ? { ...input, value: normalizeVideoPath(input.value) }
        : input;

    const wasRunning = this.running()
    this.stop()
    this.options = { ...this.options, source }
    return wasRunning ? this.start() : { ok: true }
  }

  setFps(fps: number): void {
    this.options = { ...this.options, fps: Math.max(1, Math.min(60, Math.round(fps))) }
  }

  setBitrate(kbps: number): void {
    this.options = { ...this.options, bitrateKbps: Math.max(200, Math.min(20000, Math.round(kbps))) }
  }

  currentSource(): VideoSource {
    return this.options.source ?? { kind: 'test' }
  }

  describeSource(): string {
    const source = this.currentSource()
    if (source.kind === 'file') return `文件 ${source.value ?? ''}`
    if (source.kind === 'screen') return `屏幕捕获 ${source.value || 'desktop'}`
    return '测试图案'
  }

  start(): { ok: boolean; error?: string } {
    if (this.child) return { ok: true }
    const width = this.options.width ?? 1920
    const height = this.options.height ?? 1080
    const fps = this.options.fps ?? 30
    const bitrate = this.options.bitrateKbps ?? 4000
    const source = this.currentSource()

    if (source.kind === 'file') {
      const filePath = normalizeVideoPath(source.value ?? '')
      if (!filePath || !existsSync(filePath)) {
        const message = `文件不存在: ${filePath || '(空路径)'}`
        console.log(`[video] ${message}`)
        return { ok: false, error: message }
      }
      source.value = filePath
    }

    let child: ChildProcess
    try {
      child = spawn(
        this.options.ffmpegPath ?? 'ffmpeg',
        buildFfmpegArgs(source, width, height, fps, bitrate),
        { stdio: ['ignore', 'pipe', 'pipe'] }
      )
    } catch (err) {
      const message = (err as Error).message
      console.log(`[video] 启动 ffmpeg 失败: ${message}`)
      return { ok: false, error: message }
    }
    this.child = child

    let buffer: Buffer = Buffer.alloc(0)
    child.stdout!.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]) as Buffer
      buffer = this.sendAccessUnits(buffer)
    })
    child.stderr!.on('data', (chunk: Buffer) => {
      const text = chunk.toString().trim()
      if (text) console.log('[video] ffmpeg', text.split('\n').pop())
    })
    // 只处理「当前」子进程的事件：重启时旧进程的 exit 不能把新进程清掉
    child.on('error', (err) => {
      if (this.child !== child) return
      console.log(`[video] 启动 ffmpeg 失败: ${err.message}`)
      this.child = undefined
    })
    child.on('exit', (code) => {
      if (this.child !== child) return
      console.log(`[video] ffmpeg 退出 code=${code}`)
      this.child = undefined
    })
    console.log(
      `[video] 开始发送 ${width}x${height}@${fps}（${this.describeSource()}）→ ${this.options.host ?? '127.0.0.1'}:${this.options.port ?? 3334}`
    )
    return { ok: true }
  }

  stop(): void {
    this.child?.kill()
    this.child = undefined
  }

  /** 按新的分辨率重启编码器：λ² 缩放后调用。 */
  restart(width: number, height: number): { ok: boolean; error?: string } {
    this.stop()
    this.options = { ...this.options, width, height }
    return this.start()
  }

  currentSize(): { width: number; height: number } {
    return {
      width: this.options.width ?? 1920,
      height: this.options.height ?? 1080
    }
  }

  running(): boolean {
    return this.child !== undefined
  }

  /** 按 AUD（00 00 01 09）切分 access unit，每帧分片发送。 */
  private sendAccessUnits(buffer: Buffer): Buffer {
    // HEVC 的 AUD 是 NAL type 35（首字节 0x46），不是 H.264 的 0x09
    const aud = Buffer.from([0x00, 0x00, 0x01, 0x46])
    let last = -1
    let index = buffer.indexOf(aud)
    while (index !== -1) {
      if (last >= 0) {
        this.sendFrame(buffer.subarray(last, index))
      }
      last = index
      index = buffer.indexOf(aud, index + aud.length)
    }
    if (last < 0) return buffer
    return buffer.subarray(last)
  }

  private sendFrame(frame: Buffer): void {
    this.stats.frames += 1;
    if (frame.length === 0) return
    const totalBytes = frame.length
    const fragments = Math.ceil(totalBytes / PAYLOAD)
    this.frameNo = (this.frameNo + 1) & 0xffff
    for (let frag = 0; frag < fragments; frag += 1) {
      const start = frag * PAYLOAD
      const payload = frame.subarray(start, Math.min(start + PAYLOAD, totalBytes))
      const packet = Buffer.alloc(HEADER + payload.length)
      packet.writeUInt16BE(this.frameNo, 0)
      packet.writeUInt16BE(frag, 2)
      packet.writeUInt32BE(totalBytes, 4)
      payload.copy(packet, HEADER)
      this.sendUdp(packet)
    }
  }

  /** 出流统计：用于控制台/自检确认真的在发。 */
  stats = { frames: 0, packets: 0, bytes: 0 };

  private sendUdp(packet: Buffer): void {
    this.stats.packets += 1;
    this.stats.bytes += packet.length;
    if (!this.socket) {
      this.socket = createSocket('udp4')
    }
    this.socket.send(packet, this.options.port ?? 3334, this.options.host ?? '127.0.0.1')
  }
}
