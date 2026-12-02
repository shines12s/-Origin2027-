// 规则计算：把规则手册里会显示在界面上的公式集中到一处。
//
// 全部公式的出处写在函数注释里，测试逐条对照原文数值。

import { BASE_MAX_HEALTH, OUTPOST_MAX_HEALTH, OUTPOST_REBUILD_HEALTH } from "../model/types.ts";

/** 后勤系数 λ = 1 − Δ / 20000，Δ 为己方基地已损失血量（规则 §5.6.1）。 */
export function lambda(baseHealth: number): number {
  const delta = Math.max(0, BASE_MAX_HEALTH - baseHealth);
  return 1 - delta / 20000;
}

/** 复活读条 = 10 + (420 − 剩余秒数) / 10 + 20 × 累计立即复活次数（§5.3.2，四舍五入取整）。 */
export function reviveReadTime(remainingSec: number, paidReviveCount: number): number {
  const base = 10 + (420 - remainingSec) / 10 + 20 * paidReviveCount;
  return Math.round(base);
}

/** 复活读条在补给区或基地血量低于 4000 时每秒 +4，否则每秒 +1（§5.3.2）。 */
export function reviveProgressPerSecond(inSupplyZone: boolean, allyBaseHealth: number): number {
  return inSupplyZone || allyBaseHealth < 4000 ? 4 : 1;
}

/** 远程兑换血量所需金币 = 50 + ROUNDUP((420 − 剩余秒数) / 60 × 20)（表 5-7）。 */
export function remoteHealCost(remainingSec: number): number {
  return 50 + Math.ceil(((420 - remainingSec) / 60) * 20);
}

/** 立即复活所需金币 = ROUNDUP((420 − 剩余秒数) / 60) × 80 + 等级 × 20（表 5-7）。 */
export function instantReviveCost(remainingSec: number, level: number): number {
  return Math.ceil((420 - remainingSec) / 60) * 80 + level * 20;
}

/** 控制度增速：控制全部两个前哨阵地每秒 +1，控制全部两个基地阵地每秒 +3（§5.6.2）。 */
export function controlDegreeRate(allyOutposts: number, allyBases: number): number {
  const outpostPart = allyOutposts === 2 ? 1 : 0;
  const basePart = allyBases === 2 ? 3 : 0;
  return outpostPart + basePart;
}

/** 自适应装甲伤害倍率（表 5-5）：未加固 ×1.5、已加固 ×0.5、默认 ×1。 */
export function armorDamageMultiplier(zone: "unfortified" | "fortified" | "default"): number {
  if (zone === "unfortified") return 1.5;
  if (zone === "fortified") return 0.5;
  return 1;
}

/** 前哨站重建后的血量（§5.6.1）：重建为 500，上限仍按 1000 记。 */
export function rebuiltOutpostHealth(): { health: number; maxHealth: number } {
  return { health: OUTPOST_REBUILD_HEALTH, maxHealth: OUTPOST_MAX_HEALTH };
}

/** 堡垒储备允许发弹量上限 N = 100 + Δ/15（向下取整），至多 500；消耗时 42mm 每发扣 10（§5.6.4.9）。 */
export function fortressReserve(baseLowestHealth: number): number {
  const delta = Math.max(0, BASE_MAX_HEALTH - baseLowestHealth);
  return Math.min(500, 100 + Math.floor(delta / 15));
}

/** 堡垒提供的射击热量冷却增益 w = Δ/80（向下取整），上限 75（§5.6.4.9）。 */
export function fortressCoolingBuff(baseLowestHealth: number): number {
  const delta = Math.max(0, BASE_MAX_HEALTH - baseLowestHealth);
  return Math.min(75, Math.floor(delta / 80));
}

/** 消耗储备允许发弹量：17mm 每发 1，42mm 每发 10（§5.6.4.9）。 */
export function reserveAmmoCost(bulletType: 17 | 42): number {
  return bulletType === 17 ? 1 : 10;
}
