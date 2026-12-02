// 下行消息 → 状态。每条函数只负责一条 topic，返回值直接写进 state。
//
// 这里集中处理旧版与 2027 的语义差异，界面层不再判断协议版本：
//   * base_shield / enemy_base_shield 的名字没变，语义已是「基地阵地控制状态」；
//   * outpost_R_* / outpost_B_* 是绝对口径，与终端属于哪一方无关；
//   * robot_health 固定 8 个元素；
//   * end_reason 只有 7 项，2 号是控制度；
//   * RobotDynamicStatus 没有 robot_id，身份来自连接绑定与 RobotStaticStatus。

import {
  BASE_MAX_HEALTH,
  HEALTH_SLOTS,
  MODULE_KEYS,
  OUTPOST_MAX_HEALTH,
  OUTPOST_REBUILD_HEALTH,
  PENALTY_TEXT,
  PHASE_BY_STAGE,
  RED,
  BLUE,
  BUFF_TEXT,
  EVENT_TEXT,
  baseControlFromAllyCode,
  baseControlFromEnemyCode,
  outpostControlFromCode,
  emptyRobot,
  type BaseState,
  type BuffType,
  type GameStateData,
  type OutpostState,
  type PenaltyType,
  type RobotState,
  type TeamSide,
} from "../model/types.ts";

type Payload = Record<string, unknown>;

function num(p: Payload, key: string, fallback = 0): number {
  const v = p[key];
  return typeof v === "number" ? v : fallback;
}

function bool(p: Payload, key: string): boolean {
  return p[key] === true;
}

function list<T>(p: Payload, key: string): T[] {
  const v = p[key];
  return Array.isArray(v) ? (v as T[]) : [];
}

function ensureRobot(state: GameStateData, robotId: number, now: number): RobotState {
  let robot = state.robots.get(robotId);
  if (!robot) {
    robot = emptyRobot(robotId, now);
    state.robots.set(robotId, robot);
  }
  return robot;
}

/** 己方在 8 个血量槽里的 4 个 ID：1、3、4、7；对方为 +100。 */
export function healthIds(allyTeam: TeamSide): { ally: number[]; enemy: number[] } {
  if (allyTeam === BLUE) {
    return { ally: [101, 103, 104, 107], enemy: [1, 3, 4, 7] };
  }
  return { ally: [1, 3, 4, 7], enemy: [101, 103, 104, 107] };
}

export function applyGameStatus(state: GameStateData, p: Payload, now: number): void {
  const stage = num(p, "current_stage");
  state.match.round = num(p, "current_round");
  state.match.totalRounds = num(p, "total_rounds");
  state.match.redScore = num(p, "red_score");
  state.match.blueScore = num(p, "blue_score");
  state.match.stage = stage;
  state.match.phase = PHASE_BY_STAGE[stage] ?? "idle";
  state.match.countdownSec = num(p, "stage_countdown_sec");
  state.match.elapsedSec = num(p, "stage_elapsed_sec");
  state.match.paused = bool(p, "is_paused");
  // 官方约定：仅「比赛结算中」阶段 result 与 end_reason 有意义，其余时间发送 255。
  state.match.result = stage === 5 ? num(p, "game_result", 255) : 255;
  state.match.endReason = stage === 5 ? num(p, "end_reason", 255) : 255;
  state.seen.GameStatus = now;
}

export function applyGlobalUnitStatus(state: GameStateData, p: Payload, now: number): void {
  const allyTeam = state.allyTeam;
  const allyBaseHealth = num(p, "base_health");
  const enemyBaseHealth = num(p, "enemy_base_health");

  const redBaseHealth = allyTeam === RED ? allyBaseHealth : enemyBaseHealth;
  const blueBaseHealth = allyTeam === RED ? enemyBaseHealth : allyBaseHealth;

  const allyBase: BaseState = {
    health: allyBaseHealth,
    maxHealth: BASE_MAX_HEALTH,
    controlCode: num(p, "base_shield"),
    control: baseControlFromAllyCode(num(p, "base_shield")),
    armorCode: num(p, "base_status"),
  };
  const enemyBase: BaseState = {
    health: enemyBaseHealth,
    maxHealth: BASE_MAX_HEALTH,
    controlCode: num(p, "enemy_base_shield"),
    control: baseControlFromEnemyCode(num(p, "enemy_base_shield")),
    armorCode: num(p, "enemy_base_status"),
  };
  state.base = allyBase;
  state.enemyBase = enemyBase;

  // R / B 前哨按场地位置固定：R 恒为开局红方一侧，B 恒为开局蓝方一侧。
  updateOutpost(state.outpostRed, num(p, "outpost_R_health"), num(p, "outpost_R_status"), allyTeam, now);
  updateOutpost(state.outpostBlue, num(p, "outpost_B_health"), num(p, "outpost_B_status"), allyTeam, now);

  const ids = healthIds(allyTeam);
  const health = list<number>(p, "robot_health");
  if (health.length === 8) {
    HEALTH_SLOTS.forEach((slotKey, index) => {
      const isAllySlot = index < 4;
      const robotId = isAllySlot ? ids.ally[index] : ids.enemy[index - 4];
      if (robotId === undefined) return;
      const robot = ensureRobot(state, robotId, now);
      robot.health = health[index] ?? 0;
      robot.updatedAt = now;
      // 血量与存活状态一起更新：血量为 0 即战亡。
      robot.alive = robot.health > 0;
    });
  }

  const bullets = list<number>(p, "robot_bullets");
  ids.ally.forEach((robotId, index) => {
    const robot = ensureRobot(state, robotId, now);
    const value = bullets[index];
    if (typeof value === "number") robot.remainingAmmo = value;
  });

  state.control.allyCP = num(p, "total_CP_ally");
  state.control.enemyCP = num(p, "total_CP_enemy");
  state.seen.GlobalUnitStatus = now;

  // 双方基地血量：给界面两个独立字段，避免相对口径与绝对口径混用。
  state.baseHealthByTeam = { red: redBaseHealth, blue: blueBaseHealth };
}

function updateOutpost(
  outpost: OutpostState,
  health: number,
  controlCode: number,
  allyTeam: TeamSide,
  now: number,
): void {
  const control = outpostControlFromCode(controlCode);
  outpost.health = health;
  outpost.controlCode = controlCode;
  outpost.control = control;
  outpost.observedAt = now;

  // 完全控制决定归属：1 己方完全控制；4 对方完全控制。
  // 临时控制（2、3）不改变归属；重建只发生在前哨站被击毁后归属转换。
  const enemyTeam: TeamSide = allyTeam === RED ? BLUE : RED;
  if (control === "ally_full") outpost.ownerTeam = allyTeam;
  else if (control === "enemy_full") outpost.ownerTeam = enemyTeam;

  if (health === 0) {
    outpost.maxHealth = OUTPOST_MAX_HEALTH;
  } else if (health <= OUTPOST_REBUILD_HEALTH) {
    // 重建后的前哨站血量上限仍按 1000 记录，当前血量由报文给出。
    outpost.maxHealth = OUTPOST_MAX_HEALTH;
  }
}

export function applyGlobalLogisticsStatus(state: GameStateData, p: Payload, now: number): void {
  state.economy.remaining = num(p, "remaining_economy");
  state.economy.total = num(p, "total_economy_obtained");
  state.economy.techLevel = num(p, "tech_level");
  state.economy.encryptionLevel = num(p, "encryption_level");
  state.seen.GlobalLogisticsStatus = now;
}

export function applyGlobalSpecialMechanism(state: GameStateData, p: Payload, now: number): void {
  const ids = list<number>(p, "mechanism_id");
  const times = list<number>(p, "mechanism_time_sec");
  state.control.mechanisms = ids.map((id, i) => ({ id, seconds: times[i] ?? 0 }));
  state.seen.GlobalSpecialMechanism = now;
}

export function applyEvent(state: GameStateData, p: Payload, now: number): void {
  const id = num(p, "event_id");
  const param = typeof p["param"] === "string" ? (p["param"] as string) : "";
  state.events.unshift({ id, text: EVENT_TEXT[id] ?? `未知事件 ${id}`, param, receivedAt: now });
  state.events = state.events.slice(0, 200);
  state.seen.Event = now;
}

export function applyRobotStaticStatus(state: GameStateData, p: Payload, now: number): void {
  const robotId = num(p, "robot_id");
  if (robotId === 0) return;
  const robot = ensureRobot(state, robotId, now);
  robot.level = num(p, "level", 1);
  robot.maxHealth = num(p, "max_health");
  robot.maxHeat = num(p, "max_heat");
  robot.heatCooldownRate = num(p, "heat_cooldown_rate");
  robot.maxPower = num(p, "max_power");
  robot.online = num(p, "connection_state") === 1;
  // alive_state: 0 未知 / 1 存活 / 2 战亡
  const aliveState = num(p, "alive_state");
  if (aliveState === 1) robot.alive = true;
  else if (aliveState === 2) robot.alive = false;
  robot.updatedAt = now;
  state.seen.RobotStaticStatus = now;
}

export function applyRobotDynamicStatus(
  state: GameStateData,
  p: Payload,
  boundRobotId: number,
  now: number,
): void {
  // 该消息没有 robot_id 字段，身份来自连接绑定。
  if (boundRobotId === 0) return;
  const robot = ensureRobot(state, boundRobotId, now);
  robot.health = num(p, "current_health");
  robot.heat = num(p, "current_heat");
  robot.bufferEnergy = num(p, "current_buffer_energy");
  robot.remainingAmmo = num(p, "remaining_ammo");
  robot.outOfCombat = bool(p, "is_out_of_combat");
  robot.updatedAt = now;
  state.seen.RobotDynamicStatus = now;
}

export function applyRobotModuleStatus(
  state: GameStateData,
  p: Payload,
  boundRobotId: number,
  now: number,
): void {
  if (boundRobotId === 0) return;
  const robot = ensureRobot(state, boundRobotId, now);
  for (const key of MODULE_KEYS) {
    const v = p[key];
    if (typeof v === "number") robot.modules[key] = v;
  }
  robot.updatedAt = now;
  state.seen.RobotModuleStatus = now;
}

export function applyRobotPosition(state: GameStateData, p: Payload, now: number): void {
  const robotId = num(p, "robot_id");
  if (robotId === 0) return;
  const robot = ensureRobot(state, robotId, now);
  robot.position = {
    x: num(p, "x"),
    y: num(p, "y"),
    z: num(p, "z"),
    yaw: num(p, "yaw"),
  };
  robot.updatedAt = now;
  state.seen.RobotPosition = now;
}

export function applyBuff(state: GameStateData, p: Payload, now: number): void {
  const robotId = num(p, "robot_id");
  if (robotId === 0) return;
  const robot = ensureRobot(state, robotId, now);
  const type = num(p, "buff_type") as BuffType;
  robot.buffs = robot.buffs.filter((b) => b.type !== type);
  robot.buffs.push({
    robotId,
    type,
    level: num(p, "buff_level"),
    maxTime: num(p, "buff_max_time"),
    leftTime: num(p, "buff_left_time"),
    receivedAt: now,
  });
  state.seen.Buff = now;
}

export function applyPenaltyInfo(state: GameStateData, p: Payload, now: number): void {
  const type = num(p, "penalty_type") as PenaltyType;
  state.events.unshift({
    id: 9000 + type,
    text: PENALTY_TEXT[type] ?? `未知判罚 ${type}`,
    param: `${num(p, "penalty_effect_sec")} 秒 / 累计 ${num(p, "total_penalty_num")} 次`,
    receivedAt: now,
  });
  state.events = state.events.slice(0, 200);
  state.seen.PenaltyInfo = now;
}

export function applyBuffText(type: BuffType): string {
  return BUFF_TEXT[type] ?? `未知增益 ${type}`;
}

/** 消息名 → 处理函数。未列出的指令只记录时间戳，不做深加工。 */
export const DOWNLINK_HANDLERS: Record<
  string,
  (state: GameStateData, payload: Payload, boundRobotId: number, now: number) => void
> = {
  GameStatus: (s, p, _b, now) => applyGameStatus(s, p, now),
  GlobalUnitStatus: (s, p, _b, now) => applyGlobalUnitStatus(s, p, now),
  GlobalLogisticsStatus: (s, p, _b, now) => applyGlobalLogisticsStatus(s, p, now),
  GlobalSpecialMechanism: (s, p, _b, now) => applyGlobalSpecialMechanism(s, p, now),
  Event: (s, p, _b, now) => applyEvent(s, p, now),
  RobotStaticStatus: (s, p, _b, now) => applyRobotStaticStatus(s, p, now),
  RobotDynamicStatus: (s, p, b, now) => applyRobotDynamicStatus(s, p, b, now),
  RobotModuleStatus: (s, p, b, now) => applyRobotModuleStatus(s, p, b, now),
  RobotPosition: (s, p, _b, now) => applyRobotPosition(s, p, now),
  Buff: (s, p, _b, now) => applyBuff(s, p, now),
  PenaltyInfo: (s, p, _b, now) => applyPenaltyInfo(s, p, now),
};
