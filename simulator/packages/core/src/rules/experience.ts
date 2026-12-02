// RM2027 经验体系（规则手册 V1.0.0 §5.5.1，表 5-14 / 5-15）。
//
// 分类（每种机器人独立体系）：
//   infantry  步兵：唯一使用「经验→等级」的机器人，经验来源见 INFANTRY_XP；
//   hero      重装：不使用经验值，靠科技核心装配难度直接升级（表 5-12）；
//   sentry    哨兵：不适用经验体系，结算时视为 1 级；
//   dart/radar 不参与经验体系。
//
// 细化键：`机器人-底盘优先-发射机构优先`（如 infantry-power-burst），
// 重装为 `hero-assembly-<stage>`，哨兵为 `sentry-fixed`。

import { clampLevel, INFANTRY_EXP, levelFromExp, INFANTRY_MAX_LEVEL } from "./levels.ts";

export type RobotKind = "infantry" | "hero" | "sentry" | "other";

/** 表 5-14：步兵经验来源与数值。 */
export const INFANTRY_XP = {
  /** 每发射 1 发弹丸。 */
  perShot: 1,
  /** 对机器人造成 1 点伤害。 */
  perRobotDamage: 4,
  /** 对前哨站装甲模块造成 1 点伤害。 */
  perOutpostDamage: 2,
  /** 对基地装甲模块：每 2 点伤害 1 点经验（奇数向上取整）。 */
  baseDamagePerXp: 2,
  /** 地形跨越/制高点四类增益首次获得。 */
  terrainFirst: 300,
  /** 大能量机关激活：750 点经验平分给存活步兵。 */
  runeLargeSplit: 750,
  /** 小能量机关增益期间步兵额外获得 100% 经验，单次增益期间上限 1200。 */
  runeSmallBonusRatio: 1,
  runeSmallBonusCap: 1200,
  /** 飞镖命中收益（平分给存活步兵）。 */
  dart: {
    outpost: 200,
    baseFixed: 200,
    baseRandomFixed: 600,
    baseMoving: 2500,
  },
} as const;

export type DartTarget = keyof typeof INFANTRY_XP.dart;

export function usesExperience(kind: RobotKind): boolean {
  return kind === "infantry";
}

/** 步兵：击杀经验（表 5-14 机器人战亡）。 */
export function killXp(killerLevel: number, victimLevel: number): number {
  const victim = clampLevel(victimLevel);
  const killer = clampLevel(killerLevel);
  const diff = Math.max(0, victim - killer);
  const value = 50 * victim * (1 + 0.2 * diff);
  return Math.round(value * 10) / 10;
}

/** 步兵：攻击伤害经验（robots/outpost/base 三种口径）。 */
export function damageXp(target: "robot" | "outpost" | "base", damage: number): number {
  const amount = Math.max(0, damage);
  if (target === "robot") return amount * INFANTRY_XP.perRobotDamage;
  if (target === "outpost") return amount * INFANTRY_XP.perOutpostDamage;
  // 基地：每 2 点伤害 1 点经验，奇数向上取整
  return Math.ceil(amount / INFANTRY_XP.baseDamagePerXp);
}

/** 平均分配并保留 1 位小数（表 5-14 的“四舍五入，精确到小数点后一位”）。 */
export function splitXp(total: number, count: number): number {
  if (count <= 0) return 0;
  return Math.round((total / count) * 10) / 10;
}

/** 飞镖命中：按目标类型取总经验，再平分给存活步兵。 */
export function dartXp(target: DartTarget, aliveInfantry: number): number {
  return splitXp(INFANTRY_XP.dart[target], aliveInfantry);
}

/** 步兵：由累计经验推等级（表 5-15）。 */
export function infantryLevelFromExp(exp: number): number {
  return levelFromExp(exp);
}

/** 步兵：升到下一级还差多少经验（满级返回 0）。 */
export function expToNextLevel(exp: number): number {
  const level = levelFromExp(exp);
  if (level >= INFANTRY_MAX_LEVEL) return 0;
  return Math.max(0, (INFANTRY_EXP[level] ?? 0) - Math.max(0, exp));
}

// ==================== 重装：装配难度收益（表 5-12） ====================

export interface AssemblyReward {
  /** 科技核心装配难度 1–4。 */
  difficulty: number;
  /** 首次完成后的重装等级（无则 undefined，表示不升级）。 */
  level?: number;
  /** 首次完成解锁的等级上限。 */
  levelCap?: number;
  /** 首次完成额外金币（每 10 秒）。 */
  firstGoldPer10s: number;
  /** 非首次完成金币（每 10 秒）。 */
  repeatGoldPer10s: number;
  /** 防御增益（百分比，持续到比赛结束）。 */
  defensePercent?: number;
  /** 解锁模块化 42mm 发射机构。 */
  unlock42mm?: boolean;
}

export const HERO_ASSEMBLY_REWARDS: AssemblyReward[] = [
  {
    difficulty: 1,
    level: 5,
    levelCap: 5,
    firstGoldPer10s: 40,
    repeatGoldPer10s: 4,
  },
  {
    difficulty: 2,
    level: 7,
    levelCap: 7,
    firstGoldPer10s: 20,
    repeatGoldPer10s: 8,
  },
  {
    difficulty: 3,
    level: 10,
    levelCap: 10,
    firstGoldPer10s: 20,
    repeatGoldPer10s: 12,
    defensePercent: 25,
    unlock42mm: true,
  },
  {
    difficulty: 4,
    levelCap: 10,
    firstGoldPer10s: 40,
    repeatGoldPer10s: 0,
    defensePercent: 50,
  },
];

export function heroAssemblyReward(difficulty: number, firstTime: boolean): AssemblyReward | undefined {
  const reward = HERO_ASSEMBLY_REWARDS.find((item) => item.difficulty === Math.round(difficulty));
  if (!reward) return undefined;
  return firstTime ? reward : { ...reward, level: undefined, levelCap: undefined, defensePercent: undefined, unlock42mm: undefined };
}

/** 重装等级由已完成的最高装配难度决定（顺序装配 1→2→3 级难度）。 */
export function heroLevelFromAssembly(completedDifficulties: number[]): number {
  let level = 1;
  for (const difficulty of completedDifficulties) {
    const reward = HERO_ASSEMBLY_REWARDS.find((item) => item.difficulty === Math.round(difficulty));
    if (reward?.level) level = Math.max(level, reward.level);
  }
  return Math.min(10, level);
}

/** 机器人种类判定（与协议 robot_id 对齐：1 重装、3/4 步兵、7 哨兵）。 */
export function kindOf(robotId: number): RobotKind {
  const base = robotId % 100;
  if (base === 1) return "hero";
  if (base === 3 || base === 4) return "infantry";
  if (base === 7) return "sentry";
  return "other";
}
