// 终端状态仓库：把「收到一条 topic」变成「状态向前走一步」。
//
// 三条硬规则（沿用前人仓库里被实战验证过的做法）：
//   1. 每个 topic 记录最近收到时间，界面按 TTL 判断过期并遮蔽，不显示陈旧值；
//   2. 解码失败直接抛出，不做静默降级；
//   3. 断线后清空链路标记，界面据此把整屏标为不可信。

import type { Codec } from "../protocol/codec.ts";
import { DOWNLINK_TOPICS } from "../protocol/topics.ts";
import { initState, type GameStateData, type TeamSide } from "../model/types.ts";
import { DOWNLINK_HANDLERS } from "../normalize/downlink.ts";

export interface StoreOptions {
  allyTeam: TeamSide;
  /** 终端绑定的机器人 ID：RobotDynamicStatus / RobotModuleStatus 没有 robot_id，靠它归属。 */
  boundRobotId: number;
  /** 编解码器由调用方注入：Node 读文件，浏览器解析下载的 .proto 文本。 */
  codec: Codec;
  now?: () => number;
}

export interface StaleRule {
  ttlMs: number;
}

/** 高频消息 TTL 放宽，低频消息收紧；触发式消息不参与过期判定。 */
export const DEFAULT_TTL: Record<string, number> = {
  GameStatus: 1500,
  GlobalUnitStatus: 3000,
  GlobalLogisticsStatus: 3000,
  GlobalSpecialMechanism: 3000,
  RobotStaticStatus: 3000,
  RobotDynamicStatus: 800,
  RobotModuleStatus: 3000,
  RobotPosition: 3000,
  Buff: 3000,
  "Course/RosterStatus": 5000,
  "Course/BuildingStatus": 5000,
  "Course/AirSystemStatus": 5000,
  "Course/BattleControlStatus": 5000,
};

export class TerminalStore {
  readonly state: GameStateData;
  private readonly codec: Codec;
  private readonly boundRobotId: number;
  private readonly clock: () => number;
  private readonly listeners = new Set<(state: GameStateData) => void>();
  readonly raw = new Map<string, Record<string, unknown>>();

  constructor(options: StoreOptions) {
    this.state = initState(options.allyTeam, options.now?.() ?? Date.now());
    this.codec = options.codec;
    this.boundRobotId = options.boundRobotId;
    this.clock = options.now ?? (() => Date.now());
  }

  subscribe(listener: (state: GameStateData) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 处理一条已解码报文。未知 topic 抛错，避免拼写错误被忽略。 */
  apply(topic: string, payload: Record<string, unknown>): void {
    const now = this.clock();
    this.raw.set(topic, payload);
    this.state.seen[topic] = now;
    this.state.link.lastMessageAt = now;
    this.state.link.lastTopic = topic;

    const handler = DOWNLINK_HANDLERS[topic];
    if (handler) {
      handler(this.state, payload, this.boundRobotId, now);
    } else if (!DOWNLINK_TOPICS.includes(topic)) {
      // 协议外的 topic 一律拒绝；协议内未深加工的消息只保留原始报文。
      throw new Error(`未注册的 topic: ${topic}`);
    }
    this.emit();
  }

  /** 处理一条原始报文：先解码，再按 topic 归一化。 */
  applyBytes(topic: string, bytes: Uint8Array): void {
    const payload = this.codec.decode(topic, bytes);
    this.apply(topic, payload);
  }

  setConnected(connected: boolean): void {
    this.state.link.connected = connected;
    // 断线不清空 seen：时间戳自然过期，界面据 TTL 统一遮蔽；
    // 一旦清空就无法区分「从未下发」与「断线后失联」。
    this.emit();
  }

  /** 某个 topic 是否在 TTL 内。触发式消息不设 TTL，返回 true。 */
  fresh(topic: string): boolean {
    const ttl = DEFAULT_TTL[topic];
    if (ttl === undefined) return true;
    const at = this.state.seen[topic];
    if (at === undefined) return false;
    return this.clock() - at <= ttl;
  }

  staleTopics(): string[] {
    // 只统计「收到过但已过期」的 topic；从未下发的低频消息不进入过期列表。
    return Object.keys(DEFAULT_TTL).filter(
      (topic) => this.state.seen[topic] !== undefined && !this.fresh(topic),
    );
  }

  reset(): void {
    const fresh = initState(this.state.allyTeam, this.clock());
    Object.assign(this.state, fresh);
    this.raw.clear();
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.state);
  }
}
