// RM2027 场地相关机制（规则手册 §5.6 / §4.6）。
//
// 阵营与阵地（4.6 场地元素）：
//   红方：红方前哨阵地（红方前哨站增益点 + 中央高地增益点）、红方基地阵地（红方基地增益点 + 堡垒增益点）
//   蓝方：镜像
// 阵地控制（5.6.2）：完全控制 / 临时控制 / 争夺中（进度）/ 无人控制。
//
// 表 5-21 的四类转化：
//   1) 对方完全控制 → 己方临时控制：连续激活任一增益点 5s；
//   2) 对方临时控制 → 己方完全控制：对方停止激活后由己方完成 5s 进度；
//   3) 对方完全控制的前哨阵地 → 对方临时控制：击毁该阵地上的前哨站；
//   4) 己方临时控制的前哨阵地 → 己方完全控制：击毁该阵地上的前哨站。
// 进度在停止激活后按原速度均匀倒退，双方同时激活时暂停。

export const BASE_MAX_HEALTH = 10000;
export const OUTPOST_MAX_HEALTH = 1000;
export const OUTPOST_REBUILD_HEALTH = 500;
export const CAPTURE_SECONDS = 5;
export const BASE_DEFENSE_PERCENT = 100;

export type Team = 1 | 2;
export type ZoneId = "red_outpost" | "blue_outpost" | "red_base" | "blue_base";
export type ZoneState = "full" | "temp" | "none";

export interface ZoneDefinition {
  id: ZoneId;
  team: Team;
  kind: "outpost" | "base";
  /** 构成阵地的增益点（4.6） */
  buffs: ["outpost", "central_highland"] | ["base", "fortress"];
}

export const ZONE_DEFINITIONS: Record<ZoneId, ZoneDefinition> = {
  red_outpost: { id: "red_outpost", team: 1, kind: "outpost", buffs: ["outpost", "central_highland"] },
  blue_outpost: { id: "blue_outpost", team: 2, kind: "outpost", buffs: ["outpost", "central_highland"] },
  red_base: { id: "red_base", team: 1, kind: "base", buffs: ["base", "fortress"] },
  blue_base: { id: "blue_base", team: 2, kind: "base", buffs: ["base", "fortress"] },
};

export interface ZoneControl {
  /** 当前控制方，0 = 无人控制 */
  controller: 0 | Team;
  state: ZoneState;
  /** 争夺进度 0–5 秒 */
  progress: number;
  /** 正在积累进度的一方，0 = 无 */
  progressTeam: 0 | Team;
}

export function initialZones(): Record<ZoneId, ZoneControl> {
  return {
    red_outpost: { controller: 1, state: "full", progress: 0, progressTeam: 0 },
    blue_outpost: { controller: 2, state: "full", progress: 0, progressTeam: 0 },
    red_base: { controller: 1, state: "full", progress: 0, progressTeam: 0 },
    blue_base: { controller: 2, state: "full", progress: 0, progressTeam: 0 },
  };
}

/** 基地 100% 防御：己方前哨阵地被己方完全控制。 */
export function baseDefenseActive(team: Team, zone: ZoneControl): boolean {
  return zone.controller === team && zone.state === "full";
}

/** 连续激活增益点（seconds），返回是否发生控制权变化。 */
export function activateZone(
  zone: ZoneControl,
  team: Team,
  seconds: number
): { changed: boolean; converted?: "temp" | "full" } {
  if (seconds <= 0) return { changed: false };

  if (zone.controller === team && zone.state === "full") {
    zone.progress = 0;
    zone.progressTeam = 0;
    return { changed: false };
  }

  if (zone.progressTeam !== team) {
    zone.progressTeam = team;
    zone.progress = 0;
  }
  zone.progress = Math.min(CAPTURE_SECONDS, zone.progress + seconds);
  if (zone.progress < CAPTURE_SECONDS) return { changed: false };

  zone.progress = 0;
  zone.progressTeam = 0;

  // 对方完全控制 → 己方临时控制；对方临时/无人 → 己方完全控制
  if (zone.controller !== team) {
    const wasFull = zone.controller !== 0 && zone.state === "full";
    zone.controller = team;
    zone.state = wasFull ? "temp" : "full";
    return { changed: true, converted: wasFull ? "temp" : "full" };
  }

  // 己方临时控制 → 己方完全控制
  zone.state = "full";
  return { changed: true, converted: "full" };
}

/** 没有激活时进度均匀倒退（速度与增速一致）。 */
export function decayZone(zone: ZoneControl, seconds: number): void {
  if (zone.progress <= 0 || seconds <= 0) return;
  zone.progress = Math.max(0, zone.progress - seconds);
  if (zone.progress === 0) zone.progressTeam = 0;
}

/**
 * 击毁前哨站后的阵地转化（表 5-21 第 3、4 条）。
 * 返回重建信息：由另一方完全控制时，前哨站重建为该方所有、500 血。
 */
export function destroyOutpostTransition(
  zone: ZoneControl,
  destroyer: Team,
  outpostOwner: Team
): { rebuilt: boolean; newOwner: Team; state: ZoneState } {
  if (zone.controller === destroyer && zone.state === "temp") {
    // 己方临时控制 → 己方完全控制
    zone.controller = destroyer;
    zone.state = "full";
  } else if (zone.controller === outpostOwner && zone.state === "full") {
    // 对方完全控制 → 对方临时控制
    zone.state = "temp";
  } else if (zone.controller === outpostOwner && zone.state === "temp" && destroyer !== outpostOwner) {
    // 拥有者仅临时控制时被对方击毁 → 击毁者取得完全控制
    zone.controller = destroyer;
    zone.state = "full";
  } else if (zone.controller === outpostOwner && zone.state === "temp") {
    // 己方（拥有者）临时控制 → 己方完全控制
    zone.state = "full";
  } else if (zone.controller !== 0 && zone.state === "temp" && zone.controller !== destroyer) {
    // 其他临时控制被击毁 → 击毁者完全控制
    zone.controller = destroyer;
    zone.state = "full";
  }

  if (zone.state === "full" && zone.controller !== outpostOwner && zone.controller !== 0) {
    return { rebuilt: true, newOwner: zone.controller, state: "full" };
  }
  return { rebuilt: false, newOwner: outpostOwner, state: zone.state };
}

/** 后勤系数 λ = 1 − Δ/20000（Δ 为己方基地已损失血量）。 */
export function logisticsLambda(lostHealth: number): number {
  const clamped = Math.max(0, Math.min(BASE_MAX_HEALTH, lostHealth));
  return Math.max(0, Math.min(1, 1 - clamped / 20000));
}

export interface LogisticsEffect {
  lambda: number;
  /** 复活所需读条（×λ？规则表记为 x，这里保持原值并单独给出系数） */
  reviveReadTime: number;
  /** 补给区回血速率 ×λ */
  supplyHealRate: number;
  /** 远程兑换血量比例 ×λ */
  remoteHealRatio: number;
  /** 机器人交互数据带宽 ×λ */
  interactionBandwidth: number;
  /** 图传清晰度 ×λ²（按面积降采样） */
  videoResolution: number;
}

export function logisticsEffect(lambda: number): LogisticsEffect {
  const value = Math.max(0, Math.min(1, lambda));
  return {
    lambda: value,
    reviveReadTime: 1,
    supplyHealRate: value,
    remoteHealRatio: value,
    interactionBandwidth: value,
    videoResolution: value * value,
  };
}

/** 5.6.4.6：只有完全控制该前哨阵地的一方才能激活前哨站增益点。 */
export function canActivateOutpostBuff(team: Team, zone: ZoneControl): boolean {
  return zone.controller === team && zone.state === "full";
}
