// RM2027 等级与性能体系数值（规则手册 V1.0.0 §5.5）。
//
// 数据来源：表 5-15 步兵等级经验、表 5-16 重装整机属性、
//           表 5-17 步兵底盘属性、表 5-18 步兵 17mm 发射机构属性。
//
// 口径说明：
//   - 只有步兵适用「性能体系」（底盘/发射机构类型），默认底盘=血量优先、发射机构=冷却优先；
//   - 重装没有等级，改用装配阶段（0–3 / 42mm 模块）；
//   - 允许发弹量由经济体系决定，不随等级变化，这里不虚构。

export type ChassisType = "power" | "health";
export type ShooterType = "burst" | "cooldown";

export interface InfantryChassisStat {
  maxHealth: number;
  maxPower: number;
}

export interface InfantryShooterStat {
  maxHeat: number;
  heatCooldownRate: number;
}

/** 表 5-17：步兵底盘属性，下标 0 对应 1 级。 */
export const INFANTRY_CHASSIS: Record<ChassisType, InfantryChassisStat[]> = {
  power: [
    { maxHealth: 150, maxPower: 60 },
    { maxHealth: 175, maxPower: 65 },
    { maxHealth: 200, maxPower: 70 },
    { maxHealth: 225, maxPower: 75 },
    { maxHealth: 250, maxPower: 80 },
    { maxHealth: 275, maxPower: 85 },
    { maxHealth: 300, maxPower: 90 },
    { maxHealth: 325, maxPower: 95 },
    { maxHealth: 350, maxPower: 100 },
    { maxHealth: 400, maxPower: 100 },
  ],
  health: [
    { maxHealth: 200, maxPower: 45 },
    { maxHealth: 225, maxPower: 50 },
    { maxHealth: 250, maxPower: 55 },
    { maxHealth: 275, maxPower: 60 },
    { maxHealth: 300, maxPower: 65 },
    { maxHealth: 325, maxPower: 70 },
    { maxHealth: 350, maxPower: 75 },
    { maxHealth: 375, maxPower: 80 },
    { maxHealth: 400, maxPower: 90 },
    { maxHealth: 400, maxPower: 100 },
  ],
};

/** 表 5-18：步兵 17mm 发射机构属性，下标 0 对应 1 级。 */
export const INFANTRY_SHOOTER: Record<ShooterType, InfantryShooterStat[]> = {
  burst: [
    { maxHeat: 170, heatCooldownRate: 5 },
    { maxHeat: 180, heatCooldownRate: 7 },
    { maxHeat: 190, heatCooldownRate: 9 },
    { maxHeat: 200, heatCooldownRate: 11 },
    { maxHeat: 210, heatCooldownRate: 12 },
    { maxHeat: 220, heatCooldownRate: 13 },
    { maxHeat: 230, heatCooldownRate: 14 },
    { maxHeat: 240, heatCooldownRate: 16 },
    { maxHeat: 250, heatCooldownRate: 18 },
    { maxHeat: 260, heatCooldownRate: 20 },
  ],
  cooldown: [
    { maxHeat: 40, heatCooldownRate: 12 },
    { maxHeat: 48, heatCooldownRate: 14 },
    { maxHeat: 56, heatCooldownRate: 16 },
    { maxHeat: 64, heatCooldownRate: 18 },
    { maxHeat: 72, heatCooldownRate: 20 },
    { maxHeat: 80, heatCooldownRate: 22 },
    { maxHeat: 88, heatCooldownRate: 24 },
    { maxHeat: 96, heatCooldownRate: 26 },
    { maxHeat: 104, heatCooldownRate: 28 },
    { maxHeat: 120, heatCooldownRate: 30 },
  ],
};

/** 表 5-16：重装整机属性，按装配阶段。 */
export interface HeroStat {
  maxHealth: number;
  maxPower: number;
  maxHeat: number;
  heatCooldownRate: number;
  label: string;
}

export const HERO_ASSEMBLY: HeroStat[] = [
  { maxHealth: 400, maxPower: 50, maxHeat: 0, heatCooldownRate: 0, label: "开局默认" },
  { maxHealth: 450, maxPower: 50, maxHeat: 0, heatCooldownRate: 0, label: "完成一级装配" },
  { maxHealth: 500, maxPower: 50, maxHeat: 0, heatCooldownRate: 0, label: "完成二级装配" },
  { maxHealth: 600, maxPower: 100, maxHeat: 300, heatCooldownRate: 16.5, label: "完成三级装配或 42mm 模块" },
];

/** 表 5-15：步兵等级所需累计经验。 */
export const INFANTRY_EXP: number[] = [0, 550, 1100, 1650, 2200, 2750, 3300, 3850, 4400, 5000];

export const INFANTRY_MAX_LEVEL = 10;

export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 1;
  return Math.max(1, Math.min(INFANTRY_MAX_LEVEL, Math.round(level)));
}

/** 步兵：按等级 + 底盘/发射机构类型取上限血量、功率、热量与冷却。 */
export function infantryStats(level: number, chassis: ChassisType, shooter: ShooterType) {
  const index = clampLevel(level) - 1;
  const chassisStat = INFANTRY_CHASSIS[chassis][index]!;
  const shooterStat = INFANTRY_SHOOTER[shooter][index]!;
  return {
    level: index + 1,
    chassis,
    shooter,
    maxHealth: chassisStat.maxHealth,
    maxPower: chassisStat.maxPower,
    maxHeat: shooterStat.maxHeat,
    heatCooldownRate: shooterStat.heatCooldownRate,
  };
}

/** 重装：按装配阶段取属性（0–3）。 */
export function heroStats(stage: number): HeroStat {
  const index = Math.max(0, Math.min(HERO_ASSEMBLY.length - 1, Math.round(stage)));
  return HERO_ASSEMBLY[index]!;
}

/** 经验 → 等级。 */
export function levelFromExp(exp: number): number {
  let level = 1;
  for (let index = 0; index < INFANTRY_EXP.length; index += 1) {
    if (exp >= (INFANTRY_EXP[index] ?? 0)) level = index + 1;
  }
  return level;
}

/** 升到下一级还需要的经验；满级返回 0。 */
export function expToNextLevel(exp: number): number {
  const level = levelFromExp(exp);
  if (level >= INFANTRY_MAX_LEVEL) return 0;
  return Math.max(0, (INFANTRY_EXP[level] ?? 0) - exp);
}

/** 机器人种类：决定用哪张表。 */
export type RobotKind = "hero" | "infantry" | "sentry" | "other";

export function robotKindOf(robotId: number): RobotKind {
  const base = robotId % 100;
  if (base === 1) return "hero";
  if (base === 3 || base === 4) return "infantry";
  if (base === 7) return "sentry";
  return "other";
}
