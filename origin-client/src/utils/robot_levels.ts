/**
 * RM2027 等级与性能体系数值（规则手册 V1.0.0 §5.5）。
 *
 * 与模拟器共用同一套口径，数值来源：
 *   表 5-15 步兵等级经验
 *   表 5-16 重装机器人整机属性
 *   表 5-17 步兵机器人底盘属性
 *   表 5-18 步兵机器人 17mm 发射机构属性
 *
 * 约定：
 *   - 只有步兵适用底盘/发射机构类型，默认「血量优先 + 冷却优先」；
 *   - 重装用装配阶段（0–3），没有等级；
 *   - 允许发弹量由经济体系决定，不随等级变化。
 */

export type ChassisType = 'power' | 'health'
export type ShooterType = 'burst' | 'cooldown'

export interface InfantryStat {
  maxHealth: number
  maxPower: number
  maxHeat: number
  heatCooldownRate: number
}

export const INFANTRY_CHASSIS: Record<ChassisType, Array<{ maxHealth: number; maxPower: number }>> = {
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
    { maxHealth: 400, maxPower: 100 }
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
    { maxHealth: 400, maxPower: 100 }
  ]
}

export const INFANTRY_SHOOTER: Record<ShooterType, Array<{ maxHeat: number; heatCooldownRate: number }>> = {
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
    { maxHeat: 260, heatCooldownRate: 20 }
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
    { maxHeat: 120, heatCooldownRate: 30 }
  ]
}

export const HERO_ASSEMBLY = [
  { maxHealth: 400, maxPower: 50, maxHeat: 0, heatCooldownRate: 0, label: '开局默认' },
  { maxHealth: 450, maxPower: 50, maxHeat: 0, heatCooldownRate: 0, label: '完成一级装配' },
  { maxHealth: 500, maxPower: 50, maxHeat: 0, heatCooldownRate: 0, label: '完成二级装配' },
  { maxHealth: 600, maxPower: 100, maxHeat: 300, heatCooldownRate: 16.5, label: '完成三级装配或 42mm 模块' }
] as const

export const INFANTRY_EXP = [0, 550, 1100, 1650, 2200, 2750, 3300, 3850, 4400, 5000]
export const INFANTRY_MAX_LEVEL = 10

export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 1
  return Math.max(1, Math.min(INFANTRY_MAX_LEVEL, Math.round(level)))
}

/** 协议里的 performance_system_*：1 = 默认档（血量优先/冷却优先），2 = 另一档。 */
export function chassisFromProtocol(value: number): ChassisType {
  return value === 2 ? 'power' : 'health'
}

export function shooterFromProtocol(value: number): ShooterType {
  return value === 2 ? 'burst' : 'cooldown'
}

export function infantryStat(level: number, chassis: ChassisType, shooter: ShooterType): InfantryStat {
  const index = clampLevel(level) - 1
  const body = INFANTRY_CHASSIS[chassis][index]!
  const gun = INFANTRY_SHOOTER[shooter][index]!
  return {
    maxHealth: body.maxHealth,
    maxPower: body.maxPower,
    maxHeat: gun.maxHeat,
    heatCooldownRate: gun.heatCooldownRate
  }
}

export function heroStat(stage: number) {
  const index = Math.max(0, Math.min(HERO_ASSEMBLY.length - 1, Math.round(stage)))
  return HERO_ASSEMBLY[index]
}

export function levelFromExp(exp: number): number {
  let level = 1
  for (let index = 0; index < INFANTRY_EXP.length; index += 1) {
    if (exp >= (INFANTRY_EXP[index] ?? 0)) level = index + 1
  }
  return level
}

export type RobotKind = 'hero' | 'infantry' | 'sentry' | 'other'

/** 哨兵没有等级表，按固定整机属性（2027 规则里不适用性能体系）。 */
export const SENTRY_STATS = { maxHealth: 400, maxPower: 100, maxHeat: 260, heatCooldownRate: 30 }

export function robotKindOf(robotId: number): RobotKind {
  const base = robotId % 100
  if (base === 1) return 'hero'
  if (base === 3 || base === 4) return 'infantry'
  if (base === 7) return 'sentry'
  return 'other'
}

/**
 * 按机器人当前状态推算上限值；用于「服务器还没下发静态状态」时的兜底，
 * 一旦收到 RobotStaticStatus 就以服务器数值为准。
 */
export function expectedStats(options: {
  robotId: number
  level: number
  chassis: ChassisType
  shooter: ShooterType
  assemblyStage?: number
}): { maxHealth: number; maxPower: number; maxHeat: number; heatCooldownRate: number } | undefined {
  const kind = robotKindOf(options.robotId)
  if (kind === 'hero') return heroStat(options.assemblyStage ?? 0)
  if (kind === 'infantry') return infantryStat(options.level, options.chassis, options.shooter)
  if (kind === 'sentry') return SENTRY_STATS
  return undefined
}

/**
 * 由上限血量反查等级（表 5-17 的每个等级上限唯一，400 取最高级）。
 * 用于服务器 level 字段缺失/异常时的兜底显示。
 */
export function levelFromMaxHealth(robotId: number, maxHealth: number, chassis: ChassisType): number | undefined {
  if (robotKindOf(robotId) !== 'infantry') return undefined
  const table = INFANTRY_CHASSIS[chassis]
  for (let level = INFANTRY_MAX_LEVEL; level >= 1; level -= 1) {
    if (table[level - 1]?.maxHealth === maxHealth) return level
  }
  return undefined
}
