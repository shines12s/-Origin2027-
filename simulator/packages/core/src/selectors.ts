// 派生数据：界面只读这些结构，不再自己算。
//
// 每个选择器都是纯函数，输入状态输出视图模型，方便单测与在任意前端复用
// （React、Vue、QML 都能接）。

import {
  BASE_MAX_HEALTH,
  END_REASON_TEXT,
  ROSTER,
  type GameStateData,
  type OutpostState,
  type RobotState,
  type TeamSide,
} from "./model/types.ts";
import { lambda, controlDegreeRate } from "./rules/calc.ts";

export function teamLabel(team: TeamSide): string {
  return team === 1 ? "红方" : team === 2 ? "蓝方" : "未知";
}

export function ratio(value: number, max: number): number {
  if (!Number.isFinite(value) || max <= 0) return 0;
  return Math.max(0, Math.min(1, value / max));
}

/** 秒数 → mm:ss。 */
export function matchClock(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const mm = String(Math.floor(safe / 60)).padStart(2, "0");
  const ss = String(safe % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export interface StatusBarVM {
  phase: string;
  stage: number;
  clock: string;
  paused: boolean;
  result: string;
  round: number;
  scoreRed: number;
  scoreBlue: number;
}

export function statusBar(state: GameStateData): StatusBarVM {
  return {
    phase: state.match.phase,
    stage: state.match.stage,
    clock: matchClock(state.match.countdownSec),
    paused: state.match.paused,
    result: state.match.stage === 5 ? END_REASON_TEXT[state.match.endReason] ?? "未结算" : "未结算",
    round: state.match.round,
    scoreRed: state.match.redScore,
    scoreBlue: state.match.blueScore,
  };
}

export interface BuildingRowVM {
  siteId: string;
  label: string;
  owner: string;
  health: number;
  maxHealth: number;
  percent: number;
  control: string;
  state: string;
}

function outpostLabel(outpost: OutpostState): string {
  return outpost.siteId === "red_outpost" ? "R 前哨" : "B 前哨";
}

const CONTROL_TEXT: Record<string, string> = {
  ally_full: "己方完全控制",
  ally_temp: "己方临时控制",
  enemy_temp: "对方临时控制",
  enemy_full: "对方完全控制",
  unknown: "未知",
};

export function buildingRows(state: GameStateData): BuildingRowVM[] {
  const rows: BuildingRowVM[] = [];
  const bases = [
    { siteId: "red_base", label: "红方基地", teamLabelText: "红方", health: state.baseHealthByTeam.red, armor: state.allyTeam === 1 ? state.base.armorCode : state.enemyBase.armorCode },
    { siteId: "blue_base", label: "蓝方基地", teamLabelText: "蓝方", health: state.baseHealthByTeam.blue, armor: state.allyTeam === 2 ? state.base.armorCode : state.enemyBase.armorCode },
  ];
  for (const base of bases) {
    rows.push({
      siteId: base.siteId,
      label: base.label,
      owner: base.teamLabelText,
      health: base.health,
      maxHealth: BASE_MAX_HEALTH,
      percent: ratio(base.health, BASE_MAX_HEALTH),
      control: armorText(base.armor),
      state: base.health > 0 ? "alive" : "destroyed",
    });
  }
  for (const outpost of [state.outpostRed, state.outpostBlue]) {
    rows.push({
      siteId: outpost.siteId,
      label: outpostLabel(outpost),
      owner: teamLabel(outpost.ownerTeam),
      health: outpost.health,
      maxHealth: outpost.maxHealth,
      percent: ratio(outpost.health, outpost.maxHealth),
      control: CONTROL_TEXT[outpost.control] ?? "未知",
      state: outpost.health > 0 ? "alive" : "destroyed",
    });
  }
  return rows;
}

/** base_status：0 拥有 100% 防御增益；1 未展开护甲；2 已展开护甲。 */
function armorText(code: number): string {
  if (code === 0) return "护甲 100% 防御";
  if (code === 1) return "护甲未展开";
  if (code === 2) return "护甲已展开";
  return "—";
}

export interface RobotRowVM {
  robotId: number;
  label: string;
  role: string;
  online: boolean;
  alive: boolean;
  level: number;
  health: number;
  maxHealth: number;
  percent: number;
  heat: number;
  maxHeat: number;
  ammo: number;
  outOfCombat: boolean;
  stale: boolean;
  /** 官方协议没有飞镖与雷达的遥测消息，这两类只能显示阵容占位。 */
  hasTelemetry: boolean;
}

export function robotRows(state: GameStateData, now: number, ttlMs = 3000): RobotRowVM[] {
  const rows: RobotRowVM[] = [];
  for (const identity of ROSTER) {
    const robot: RobotState | undefined = state.robots.get(identity.robotId);
    const hasTelemetry = identity.role !== "dart" && identity.role !== "radar";
    rows.push({
      robotId: identity.robotId,
      label: identity.label,
      role: identity.role,
      online: robot?.online ?? false,
      alive: robot?.alive ?? false,
      level: robot?.level ?? 1,
      health: robot?.health ?? 0,
      maxHealth: robot?.maxHealth ?? 0,
      percent: ratio(robot?.health ?? 0, robot?.maxHealth ?? 0),
      heat: robot?.heat ?? 0,
      maxHeat: robot?.maxHeat ?? 0,
      ammo: robot?.remainingAmmo ?? 0,
      outOfCombat: robot?.outOfCombat ?? true,
      stale: hasTelemetry ? (robot ? now - robot.updatedAt > ttlMs : true) : false,
      hasTelemetry,
    });
  }
  return rows;
}

export interface ControlVM {
  allyCP: number;
  enemyCP: number;
  diff: number;
  allyOutposts: number;
  enemyOutposts: number;
  allyBases: number;
  enemyBases: number;
  rate: number;
  lambda: number;
  mechanisms: { id: number; seconds: number }[];
}

export function controlPanel(state: GameStateData): ControlVM {
  const allyOutposts = [state.outpostRed, state.outpostBlue].filter((o) => o.ownerTeam === state.allyTeam).length;
  const enemyTeam: TeamSide = state.allyTeam === 1 ? 2 : 1;
  const enemyOutposts = [state.outpostRed, state.outpostBlue].filter((o) => o.ownerTeam === enemyTeam).length;
  // 基地阵地只有两档，且两个字段的编号口径相反：
  // 己方基地 1 = 被己方完全控制；对方基地 1 = 被对方完全控制、2 = 被己方临时控制。
  const ownBaseFull = state.base.control === "ally_full";
  const enemyBaseHeld = state.enemyBase.control === "ally_temp";
  const allyBases = ownBaseFull && enemyBaseHeld ? 2 : ownBaseFull ? 1 : 0;
  const enemyOwnBaseFull = state.enemyBase.control === "enemy_full";
  const allyBaseLost = state.base.control === "enemy_temp";
  const enemyBases = enemyOwnBaseFull && allyBaseLost ? 2 : enemyOwnBaseFull ? 1 : 0;
  const allyBaseHealth = state.allyTeam === 1 ? state.baseHealthByTeam.red : state.baseHealthByTeam.blue;
  return {
    allyCP: state.control.allyCP,
    enemyCP: state.control.enemyCP,
    diff: state.control.allyCP - state.control.enemyCP,
    allyOutposts,
    enemyOutposts,
    allyBases,
    enemyBases,
    rate: controlDegreeRate(allyOutposts, allyBases),
    lambda: lambda(allyBaseHealth),
    mechanisms: state.control.mechanisms,
  };
}

export function recentEvents(state: GameStateData, limit = 8) {
  return state.events.slice(0, limit);
}
