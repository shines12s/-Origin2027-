// 2027 等级/性能体系数值测试（表 5-15 / 5-16 / 5-17 / 5-18）。

import assert from "node:assert/strict";
import test from "node:test";

import {
  expToNextLevel,
  heroStats,
  infantryStats,
  INFANTRY_CHASSIS,
  INFANTRY_SHOOTER,
  levelFromExp,
  robotKindOf,
} from "../src/rules/levels.ts";

test("步兵底盘：血量优先 / 功率优先 的 1、5、10 级", () => {
  assert.deepEqual(infantryStats(1, "health", "cooldown"), {
    level: 1,
    chassis: "health",
    shooter: "cooldown",
    maxHealth: 200,
    maxPower: 45,
    maxHeat: 40,
    heatCooldownRate: 12,
  });

  const level5Health = infantryStats(5, "health", "cooldown");
  assert.equal(level5Health.maxHealth, 300);
  assert.equal(level5Health.maxPower, 65);

  const level10Power = infantryStats(10, "power", "cooldown");
  assert.equal(level10Power.maxHealth, 400);
  assert.equal(level10Power.maxPower, 100);

  assert.equal(INFANTRY_CHASSIS.health.length, 10);
  assert.equal(INFANTRY_CHASSIS.power.length, 10);
});

test("步兵 17mm 发射机构：爆发优先 / 冷却优先", () => {
  const burst1 = infantryStats(1, "health", "burst");
  assert.equal(burst1.maxHeat, 170);
  assert.equal(burst1.heatCooldownRate, 5);

  const cooldown10 = infantryStats(10, "health", "cooldown");
  assert.equal(cooldown10.maxHeat, 120);
  assert.equal(cooldown10.heatCooldownRate, 30);

  const burst10 = infantryStats(10, "health", "burst");
  assert.equal(burst10.maxHeat, 260);
  assert.equal(burst10.heatCooldownRate, 20);

  assert.equal(INFANTRY_SHOOTER.burst.length, 10);
  assert.equal(INFANTRY_SHOOTER.cooldown.length, 10);
});

test("等级越界会夹到 1–10", () => {
  assert.equal(infantryStats(0, "health", "cooldown").level, 1);
  assert.equal(infantryStats(99, "health", "cooldown").level, 10);
});

test("重装装配阶段：400 → 450 → 500 → 600，42mm 才有热量", () => {
  assert.equal(heroStats(0).maxHealth, 400);
  assert.equal(heroStats(1).maxHealth, 450);
  assert.equal(heroStats(2).maxHealth, 500);
  const full = heroStats(3);
  assert.equal(full.maxHealth, 600);
  assert.equal(full.maxHeat, 300);
  assert.equal(full.heatCooldownRate, 16.5);
  assert.equal(full.maxPower, 100);
});

test("经验与等级换算（表 5-15）", () => {
  assert.equal(levelFromExp(0), 1);
  assert.equal(levelFromExp(549), 1);
  assert.equal(levelFromExp(550), 2);
  assert.equal(levelFromExp(4999), 9);
  assert.equal(levelFromExp(5000), 10);
  assert.equal(expToNextLevel(0), 550);
  assert.equal(expToNextLevel(5000), 0);
});

test("机器人编号 → 体系", () => {
  assert.equal(robotKindOf(1), "hero");
  assert.equal(robotKindOf(3), "infantry");
  assert.equal(robotKindOf(4), "infantry");
  assert.equal(robotKindOf(103), "infantry");
  assert.equal(robotKindOf(7), "sentry");
  assert.equal(robotKindOf(101), "hero");
});
