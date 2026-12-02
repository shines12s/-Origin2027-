// RM2027 性能体系（规则手册 V1.0.0 §5.5.2，表 5-16 / 5-17 / 5-18）。
//
// 只有步兵适用「性能体系」，二选一各一项：
//   底盘：血量优先 / 功率优先
//   发射机构：冷却优先 / 爆发优先
// 组合键细化到 `机器人-底盘优先-发射机构优先`，例如 infantry-power-burst，
// 为后续「不同机器人不同优先级别」的系统预留。
//
// 重装使用装配阶段（0–3），哨兵使用固定整机属性，均不适用经验/性能二选一。

import {
  HERO_ASSEMBLY,
  INFANTRY_CHASSIS,
  INFANTRY_EXP,
  INFANTRY_MAX_LEVEL,
  INFANTRY_SHOOTER,
  clampLevel,
  type ChassisType,
  type ShooterType,
} from "./levels.ts";
import { kindOf, type RobotKind } from "./experience.ts";

export type PerformanceKey = string;

export interface PerformanceProfile {
  /** 细化键：infantry-<chassis>-<shooter> / hero-assembly-<stage> / sentry-fixed */
  key: PerformanceKey;
  kind: RobotKind;
  label: string;
  level: number;
  chassis?: ChassisType;
  shooter?: ShooterType;
  assemblyStage?: number;
  maxHealth: number;
  maxPower: number;
  maxHeat: number;
  heatCooldownRate: number;
  /** 备注：如重装 42mm 解锁、防御增益。 */
  note?: string;
}

const CHASSIS_LABEL: Record<ChassisType, string> = { health: "血量优先", power: "功率优先" };
const SHOOTER_LABEL: Record<ShooterType, string> = { cooldown: "冷却优先", burst: "爆发优先" };

export function infantryProfile(level: number, chassis: ChassisType, shooter: ShooterType): PerformanceProfile {
  const index = clampLevel(level) - 1;
  const body = INFANTRY_CHASSIS[chassis][index]!;
  const gun = INFANTRY_SHOOTER[shooter][index]!;
  return {
    key: `infantry-${chassis}-${shooter}`,
    kind: "infantry",
    label: `步兵-${CHASSIS_LABEL[chassis]}-${SHOOTER_LABEL[shooter]}`,
    level: index + 1,
    chassis,
    shooter,
    maxHealth: body.maxHealth,
    maxPower: body.maxPower,
    maxHeat: gun.maxHeat,
    heatCooldownRate: gun.heatCooldownRate,
  };
}

export function heroProfile(stage: number): PerformanceProfile {
  const index = Math.max(0, Math.min(HERO_ASSEMBLY.length - 1, Math.round(stage)));
  const stat = HERO_ASSEMBLY[index]!;
  return {
    key: `hero-assembly-${index}`,
    kind: "hero",
    label: `重装-${stat.label}`,
    level: 1,
    assemblyStage: index,
    maxHealth: stat.maxHealth,
    maxPower: stat.maxPower,
    maxHeat: stat.maxHeat,
    heatCooldownRate: stat.heatCooldownRate,
    note: index >= 3 ? "已解锁模块化 42mm" : undefined,
  };
}

export function sentryProfile(): PerformanceProfile {
  return {
    key: "sentry-fixed",
    kind: "sentry",
    label: "哨兵-固定属性",
    level: 1,
    maxHealth: 400,
    maxPower: 100,
    maxHeat: 260,
    heatCooldownRate: 30,
    note: "哨兵不适用经验/性能体系，结算视为 1 级",
  };
}

/** 某台机器人当前的性能档案（按 kind + 等级/装配/模式）。 */
export function profileFor(
  robotId: number,
  options: { level?: number; chassis?: ChassisType; shooter?: ShooterType; assemblyStage?: number } = {}
): PerformanceProfile {
  const kind = kindOf(robotId);
  if (kind === "other") {
    return { key: "n/a", kind: "other", label: "不适用（飞镖/雷达）", level: 1, maxHealth: 0, maxPower: 0, maxHeat: 0, heatCooldownRate: 0 };
  }
  if (kind === "hero") return heroProfile(options.assemblyStage ?? 0);
  if (kind === "sentry") return sentryProfile();
  return infantryProfile(options.level ?? 1, options.chassis ?? "health", options.shooter ?? "cooldown");
}

/** 步兵 4 种模式（供 UI 列全量）。 */
export function infantryProfiles(level: number): PerformanceProfile[] {
  const result: PerformanceProfile[] = [];
  for (const chassis of ["health", "power"] as ChassisType[]) {
    for (const shooter of ["cooldown", "burst"] as ShooterType[]) {
      result.push(infantryProfile(level, chassis, shooter));
    }
  }
  return result;
}

/** 全机器人可用的性能键（供“机器人-~~优先-~~优先”体系初始化）。 */
export function allPerformanceKeys(): PerformanceKey[] {
  const keys = [sentryProfile().key];
  for (let stage = 0; stage <= 3; stage += 1) keys.push(heroProfile(stage).key);
  for (const chassis of ["health", "power"] as ChassisType[]) {
    for (const shooter of ["cooldown", "burst"] as ShooterType[]) {
      keys.push(`infantry-${chassis}-${shooter}`);
    }
  }
  return keys;
}

/** 步兵升级所需经验（表 5-15）。 */
export function infantryExpTable(): number[] {
  return [...INFANTRY_EXP];
}

export { INFANTRY_MAX_LEVEL };
