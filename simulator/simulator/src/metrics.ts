// 量化指标采集：把「收 / 看 / 控 / 发指令 / 自检」落成可读的数字。
//
// 设计原则：
//   - 只统计真实流量，不估、不造假；
//   - 每个指标都能回答「现在是多少、合不合规、差多少」；
//   - 诊断结果是 pass / fail / pending 三态，pending 表示还没数据，不算通过。

import { MESSAGES, metaOf } from "../../packages/core/src/protocol/topics.ts";

export type UplinkKind = "control" | "command";

export interface TopicMetric {
  topic: string;
  hz: number;
  count: number;
  bytes: number;
  lastAt: number;
  staleMs: number;
}

export interface UplinkMetric extends TopicMetric {
  kind: UplinkKind;
  limitHz: number;
  peakHz: number;
  overRate: number;
  overSize: number;
}

export interface CheckResult {
  id: string;
  label: string;
  status: "pass" | "fail" | "pending";
  value: string;
  detail: string;
}

const WINDOW_MS = 1000;
const KEEP_SAMPLES = 240;

/** 上行限速：键鼠与自定义数据 75Hz，其余指令 10Hz（协议表 2-1）。 */
const CONTROL_TOPICS = new Set(["KeyboardMouseControl", "CustomControl"]);
const CONTROL_LIMIT_HZ = 75;
const COMMAND_LIMIT_HZ = 10;
const CUSTOM_CONTROL_MAX_BYTES = 60;

interface Sample {
  at: number;
  bytes: number;
}

export class Metrics {
  private readonly uplink = new Map<string, Sample[]>();
  private readonly downlink = new Map<string, Sample[]>();
  private readonly uplinkTotals = new Map<string, { count: number; bytes: number }>();
  private readonly downlinkTotals = new Map<string, { count: number; bytes: number }>();
  private readonly overRate = new Map<string, number>();
  private readonly overSize = new Map<string, number>();
  private readonly unknownUplink = new Map<string, number>();
  private readonly peak = new Map<string, number>();

  private brokerClients = 0;
  private brokerEvents: Array<{ at: number; event: string; client: string }> = [];
  private startedAt = Date.now();

  /** 视频链路的实时参数，由 video 模块写入。 */
  video = {
    running: false,
    source: "测试图案",
    lambda: 1,
    targetWidth: 1920,
    targetHeight: 1080,
    actualWidth: 0,
    actualHeight: 0,
    fps: 0,
    restarts: 0,
    sentFrames: 0,
    sentPackets: 0,
    sentBytes: 0,
    lastError: "" as string,
  };

  recordUplink(topic: string, bytes: number, now = Date.now()): void {
    if (!metaOf(topic)) {
      this.unknownUplink.set(topic, (this.unknownUplink.get(topic) ?? 0) + 1);
      return;
    }
    push(this.uplink, topic, { at: now, bytes });
    bump(this.uplinkTotals, topic, bytes);
    this.checkUplink(topic, bytes, now);
  }

  recordDownlink(topic: string, bytes: number, now = Date.now()): void {
    push(this.downlink, topic, { at: now, bytes });
    bump(this.downlinkTotals, topic, bytes);
  }

  private checkUplink(topic: string, bytes: number, now: number): void {
    const limit = CONTROL_TOPICS.has(topic) ? CONTROL_LIMIT_HZ : COMMAND_LIMIT_HZ;
    const hz = this.hz(this.uplink.get(topic) ?? [], now);
    const recorded = this.peak.get(topic) ?? 0;
    if (hz > recorded) this.peak.set(topic, Math.round(hz * 10) / 10);
    if (hz > limit * 1.1) {
      this.overRate.set(topic, (this.overRate.get(topic) ?? 0) + 1);
    }
    if (topic === "CustomControl" && bytes > CUSTOM_CONTROL_MAX_BYTES) {
      this.overSize.set(topic, (this.overSize.get(topic) ?? 0) + 1);
    }
    void limit;
  }

  /** 按窗口求平均速率，低频 topic 用更长窗口才不会被 1 秒窗口误判。 */
  private avgHz(samples: Sample[], windowMs: number, now = Date.now()): number {
    const recent = samples.filter((sample) => now - sample.at <= windowMs);
    return (recent.length * 1000) / windowMs;
  }

  private hz(samples: Sample[], now = Date.now()): number {
    const recent = samples.filter((sample) => now - sample.at <= WINDOW_MS);
    return recent.length;
  }

  setBrokerClients(count: number): void {
    if (count !== this.brokerClients) {
      this.brokerEvents.push({ at: Date.now(), event: count > this.brokerClients ? "connect" : "disconnect", client: "" });
      if (this.brokerEvents.length > 50) this.brokerEvents.shift();
      this.brokerClients = count;
    }
  }

  reset(): void {
    this.uplink.clear();
    this.downlink.clear();
    this.uplinkTotals.clear();
    this.downlinkTotals.clear();
    this.overRate.clear();
    this.overSize.clear();
    this.unknownUplink.clear();
    this.peak.clear();
    this.brokerEvents = [];
    this.startedAt = Date.now();
  }

  /** 下行每个 topic 的实际速率与期望速率。 */
  downlinkSnapshot(now = Date.now()): TopicMetric[] {
    const result: TopicMetric[] = [];
    for (const meta of MESSAGES) {
      if (meta.direction !== "down") continue;
      const samples = this.downlink.get(meta.name) ?? [];
      const totals = this.downlinkTotals.get(meta.name) ?? { count: 0, bytes: 0 };
      const last = samples.length > 0 ? (samples[samples.length - 1]?.at ?? 0) : 0;
      result.push({
        topic: meta.name,
        hz: this.hz(samples, now),
        count: totals.count,
        bytes: totals.bytes,
        lastAt: last,
        staleMs: last === 0 ? -1 : now - last,
      });
    }
    return result.sort((a, b) => a.topic.localeCompare(b.topic));
  }

  uplinkSnapshot(now = Date.now()): UplinkMetric[] {
    const names = new Set<string>([...this.uplink.keys(), ...this.uplinkTotals.keys()]);
    const result: UplinkMetric[] = [];
    for (const topic of names) {
      const meta = metaOf(topic);
      if (!meta || meta.direction !== "up") continue;
      const samples = this.uplink.get(topic) ?? [];
      const totals = this.uplinkTotals.get(topic) ?? { count: 0, bytes: 0 };
      const last = samples.length > 0 ? (samples[samples.length - 1]?.at ?? 0) : 0;
      const control = CONTROL_TOPICS.has(topic);
      result.push({
        topic,
        hz: this.hz(samples, now),
        count: totals.count,
        bytes: totals.bytes,
        lastAt: last,
        staleMs: last === 0 ? -1 : now - last,
        kind: control ? "control" : "command",
        limitHz: control ? CONTROL_LIMIT_HZ : COMMAND_LIMIT_HZ,
        peakHz: this.peak.get(topic) ?? 0,
        overRate: this.overRate.get(topic) ?? 0,
        overSize: this.overSize.get(topic) ?? 0,
      });
    }
    return result.sort((a, b) => a.topic.localeCompare(b.topic));
  }

  /** 自检：每条都能回答「现在是否达标」。 */
  diagnose(now = Date.now()): CheckResult[] {
    const results: CheckResult[] = [];
    const down = this.downlinkSnapshot(now);
    const up = this.uplinkSnapshot(now);

    const active = down.filter((item) => item.staleMs >= 0 && item.staleMs <= 2000);
    const pending = down.filter((item) => item.staleMs < 0);
    results.push({
      id: "downlink_active",
      label: "下行活跃 topic",
      status: active.length >= 10 ? "pass" : active.length > 0 ? "fail" : "pending",
      value: `${active.length} / ${down.length}`,
      detail: pending.length > 0 ? `${pending.length} 条尚未下发（触发式或未开始）` : "全部在 2 秒内有过报文",
    });

    const stale = down.filter((item) => item.staleMs > 5000);
    results.push({
      id: "downlink_stale",
      label: "下行超时 topic",
      status: stale.length === 0 ? "pass" : "fail",
      value: `${stale.length}`,
      detail: stale.length === 0 ? "没有超过 5 秒未更新的 topic" : stale.map((item) => item.topic).join(", "),
    });

    const expected = down.filter((item) => (metaOf(item.topic)?.hz ?? 0) > 0);
    const rateOk = expected.filter((item) => {
      const target = metaOf(item.topic)?.hz ?? 0;
      const samples = this.downlink.get(item.topic) ?? [];
      const measured = this.avgHz(samples, 3000, now);
      return measured >= target * 0.5;
    });
    results.push({
      id: "downlink_rate",
      label: "下行频率达标",
      status: expected.length === 0 ? "pending" : rateOk.length >= expected.length * 0.8 ? "pass" : "fail",
      value: `${rateOk.length} / ${expected.length}`,
      detail: "按最近 3 秒平均速率，达到协议频率 50% 即算达标",
    });

    const control = up.filter((item) => item.kind === "control");
    const controlOver = control.reduce((sum, item) => sum + item.overRate, 0);
    results.push({
      id: "uplink_control_rate",
      label: "键鼠 / 自定义数据 ≤75Hz",
      status: control.length === 0 ? "pending" : controlOver === 0 ? "pass" : "fail",
      value: control.length === 0 ? "无上行" : `${controlOver} 次超速`,
      detail: control.length === 0 ? "还没有收到键鼠报文" : control.map((item) => `${item.topic} 峰值 ${item.peakHz}Hz`).join("；"),
    });

    const commands = up.filter((item) => item.kind === "command");
    const commandOver = commands.reduce((sum, item) => sum + item.overRate, 0);
    results.push({
      id: "uplink_command_rate",
      label: "指令 ≤10Hz",
      status: commands.length === 0 ? "pending" : commandOver === 0 ? "pass" : "fail",
      value: commands.length === 0 ? "无上行" : `${commandOver} 次超速`,
      detail: commands.length === 0 ? "还没有收到指令报文" : commands.map((item) => `${item.topic} 峰值 ${item.peakHz}Hz`).join("；"),
    });

    const custom = up.find((item) => item.topic === "CustomControl");
    results.push({
      id: "custom_control_size",
      label: "CustomControl ≤60B",
      status: !custom ? "pending" : custom.overSize === 0 ? "pass" : "fail",
      value: custom ? `${custom.overSize} 次超长` : "无数据",
      detail: custom ? `累计 ${custom.count} 条，平均 ${custom.count > 0 ? Math.round(custom.bytes / custom.count) : 0} 字节` : "还没有收到自定义数据",
    });

    results.push({
      id: "broker_clients",
      label: "Broker 客户端",
      status: this.brokerClients > 0 ? "pass" : "fail",
      value: `${this.brokerClients} 个`,
      detail: this.brokerClients > 0 ? "至少有一个客户端连上" : "没有客户端连接，检查 Client ID 与端口",
    });

    results.push({
      id: "unknown_uplink",
      label: "协议外 topic",
      status: this.unknownUplink.size === 0 ? "pass" : "fail",
      value: `${this.unknownUplink.size} 个`,
      detail: this.unknownUplink.size === 0 ? "没有收到协议外的上行" : [...this.unknownUplink.keys()].join(", "),
    });

    results.push({
      id: "video_link",
      label: "图传链路",
      status: this.video.running ? (this.video.lastError ? "fail" : "pass") : "pending",
      value: this.video.running ? `${this.video.targetWidth}×${this.video.targetHeight} λ=${this.video.lambda.toFixed(3)}` : "未启动",
      detail: this.video.running
        ? `${this.video.source}；` + (this.video.lastError || `λ² 缩放到 ${this.video.targetWidth}×${this.video.targetHeight}，重启 ${this.video.restarts} 次`)
        : "在控制台点「开始发送」后统计",
    });

    return results;
  }

  snapshot(now = Date.now()) {
    return {
      startedAt: this.startedAt,
      uptimeSec: Math.round((now - this.startedAt) / 1000),
      broker: { clients: this.brokerClients, events: this.brokerEvents.slice(-10) },
      downlink: this.downlinkSnapshot(now),
      uplink: this.uplinkSnapshot(now),
      video: this.video,
      checks: this.diagnose(now),
    };
  }
}

function push(map: Map<string, Sample[]>, key: string, sample: Sample): void {
  const list = map.get(key);
  if (!list) {
    map.set(key, [sample]);
    return;
  }
  list.push(sample);
  if (list.length > KEEP_SAMPLES) list.splice(0, list.length - KEEP_SAMPLES);
}

function bump(map: Map<string, { count: number; bytes: number }>, key: string, bytes: number): void {
  const item = map.get(key) ?? { count: 0, bytes: 0 };
  item.count += 1;
  item.bytes += bytes;
  map.set(key, item);
}

/** λ 与图传分辨率：λ = 1 − Δ/20000，面积按 λ² 缩放。 */
export function videoResolutionFor(lambda: number, baseWidth = 1920, baseHeight = 1080) {
  const clamped = Math.max(0.15, Math.min(1, lambda));
  const areaScale = clamped * clamped;
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  return {
    lambda: clamped,
    areaScale,
    width: even(baseWidth * areaScale),
    height: even(baseHeight * areaScale),
  };
}
