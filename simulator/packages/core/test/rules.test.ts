// 规则公式测试：期望值直接取自规则手册的原文与示例。
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  lambda,
  reviveReadTime,
  reviveProgressPerSecond,
  remoteHealCost,
  instantReviveCost,
  controlDegreeRate,
  armorDamageMultiplier,
  rebuiltOutpostHealth,
  fortressReserve,
  fortressCoolingBuff,
  reserveAmmoCost,
} from "../src/rules/calc.ts";

test("后勤系数 λ = 1 − Δ/20000", () => {
  assert.equal(lambda(10000), 1);
  assert.equal(lambda(8000), 0.9);
  // 基地拿满 10000 点损失时 λ 到 0.5，这是规则给定的下限：Δ 最大等于上限血量。
  assert.equal(lambda(0), 0.5);
});

test("复活读条：规则 §5.3.2 的示例为 120 秒剩余、2 次立即复活 → 80", () => {
  assert.equal(reviveReadTime(120, 2), 80);
  assert.equal(reviveReadTime(420, 0), 10);
  assert.equal(reviveReadTime(0, 0), 52);
});

test("复活读条推进速度：补给区或基地低于 4000 时为每秒 4", () => {
  assert.equal(reviveProgressPerSecond(false, 10000), 1);
  assert.equal(reviveProgressPerSecond(true, 10000), 4);
  assert.equal(reviveProgressPerSecond(false, 3999), 4);
});

test("远程兑换血量：50 + ROUNDUP((420 − 剩余)/60 × 20)", () => {
  assert.equal(remoteHealCost(420), 50);
  assert.equal(remoteHealCost(0), 190);
});

test("立即复活：ROUNDUP((420 − 剩余)/60) × 80 + 等级 × 20", () => {
  // 刚开局时只有等级项：5 × 0 + 1 × 20 = 20。
  assert.equal(instantReviveCost(420, 1), 20);
  assert.equal(instantReviveCost(120, 5), 5 * 80 + 100);
});

test("控制度增速：双前哨 +1/秒，双基地 +3/秒", () => {
  assert.equal(controlDegreeRate(0, 0), 0);
  assert.equal(controlDegreeRate(2, 0), 1);
  assert.equal(controlDegreeRate(0, 2), 3);
  assert.equal(controlDegreeRate(2, 2), 4);
});

test("自适应装甲倍率：未加固 1.5 / 已加固 0.5 / 默认 1", () => {
  assert.equal(armorDamageMultiplier("unfortified"), 1.5);
  assert.equal(armorDamageMultiplier("fortified"), 0.5);
  assert.equal(armorDamageMultiplier("default"), 1);
});

test("前哨站重建后血量为 500，上限仍按 1000 记", () => {
  assert.deepEqual(rebuiltOutpostHealth(), { health: 500, maxHealth: 1000 });
});

test("堡垒储备发弹量与冷却增益", () => {
  assert.equal(fortressReserve(10000), 100);
  assert.equal(fortressReserve(8500), 200);
  assert.equal(fortressReserve(0), 500);
  assert.equal(fortressCoolingBuff(10000), 0);
  assert.equal(fortressCoolingBuff(2000), 75);
  assert.equal(reserveAmmoCost(17), 1);
  assert.equal(reserveAmmoCost(42), 10);
});
