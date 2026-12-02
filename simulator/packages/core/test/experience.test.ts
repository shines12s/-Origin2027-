// 经验体系 / 性能体系规则测试（规则手册 5.5、表 5-12 / 5-14 / 5-15）。

import assert from "node:assert/strict";
import test from "node:test";

import {
  INFANTRY_XP,
  dartXp,
  damageXp,
  expToNextLevel,
  heroAssemblyReward,
  heroLevelFromAssembly,
  infantryLevelFromExp,
  killXp,
  kindOf,
  splitXp,
  usesExperience,
} from "../src/rules/experience.ts";
import {
  allPerformanceKeys,
  heroProfile,
  infantryProfile,
  infantryProfiles,
  profileFor,
  sentryProfile,
} from "../src/rules/performance.ts";

test("步兵经验来源：发射 / 伤害 / 前哨 / 基地", () => {
  assert.equal(INFANTRY_XP.perShot, 1);
  assert.equal(damageXp("robot", 30), 120);
  assert.equal(damageXp("outpost", 50), 100);
  assert.equal(damageXp("base", 2), 1);
  assert.equal(damageXp("base", 3), 2); // 奇数向上取整
  assert.equal(damageXp("base", 50), 25);
});

test("击毁经验：等级差公式与示例", () => {
  // 示例一：2 级击毁 6 级 → 50*6*(1+0.2*4)=540
  assert.equal(killXp(2, 6), 540);
  // 高等级打低等级：等级差视为 0
  assert.equal(killXp(9, 5), 250);
  // 同等级
  assert.equal(killXp(4, 4), 200);
});

test("平均分配与飞镖收益", () => {
  assert.equal(splitXp(120, 2), 60);
  assert.equal(splitXp(120, 3), 40);
  assert.equal(splitXp(750, 2), 375);
  assert.equal(dartXp("outpost", 2), 100);
  assert.equal(dartXp("baseFixed", 2), 100);
  assert.equal(dartXp("baseRandomFixed", 2), 300);
  assert.equal(dartXp("baseMoving", 2), 1250);
});

test("等级与经验：表 5-15", () => {
  assert.equal(infantryLevelFromExp(0), 1);
  assert.equal(infantryLevelFromExp(549), 1);
  assert.equal(infantryLevelFromExp(550), 2);
  assert.equal(infantryLevelFromExp(5000), 10);
  assert.equal(expToNextLevel(0), 550);
  assert.equal(expToNextLevel(5000), 0);
});

test("重装装配收益（表 5-12）", () => {
  const first = heroAssemblyReward(1, true)!;
  assert.equal(first.level, 5);
  assert.equal(first.firstGoldPer10s, 40);
  const repeat = heroAssemblyReward(1, false)!;
  assert.equal(repeat.level, undefined);
  assert.equal(repeat.repeatGoldPer10s, 4);

  const third = heroAssemblyReward(3, true)!;
  assert.equal(third.level, 10);
  assert.equal(third.defensePercent, 25);
  assert.equal(third.unlock42mm, true);

  assert.equal(heroLevelFromAssembly([1]), 5);
  assert.equal(heroLevelFromAssembly([1, 2]), 7);
  assert.equal(heroLevelFromAssembly([1, 2, 3]), 10);
});

test("体系适用范围", () => {
  assert.equal(kindOf(1), "hero");
  assert.equal(kindOf(3), "infantry");
  assert.equal(kindOf(7), "sentry");
  assert.equal(kindOf(8), "other");
  assert.equal(usesExperience("infantry"), true);
  assert.equal(usesExperience("hero"), false);
  assert.equal(usesExperience("sentry"), false);
});

test("性能体系：步兵 4 种组合与细化键", () => {
  const healthCooldown = infantryProfile(1, "health", "cooldown");
  assert.equal(healthCooldown.key, "infantry-health-cooldown");
  assert.equal(healthCooldown.maxHealth, 200);
  assert.equal(healthCooldown.maxPower, 45);
  assert.equal(healthCooldown.maxHeat, 40);
  assert.equal(healthCooldown.heatCooldownRate, 12);

  const powerBurst = infantryProfile(5, "power", "burst");
  assert.equal(powerBurst.key, "infantry-power-burst");
  assert.equal(powerBurst.maxHealth, 250);
  assert.equal(powerBurst.maxPower, 80);
  assert.equal(powerBurst.maxHeat, 210);
  assert.equal(powerBurst.heatCooldownRate, 12);

  assert.equal(infantryProfiles(1).length, 4);
});

test("性能体系：重装 / 哨兵 / 不适用", () => {
  const hero = heroProfile(3);
  assert.equal(hero.key, "hero-assembly-3");
  assert.equal(hero.maxHealth, 600);
  assert.equal(hero.maxHeat, 300);
  assert.equal(hero.heatCooldownRate, 16.5);

  const sentry = sentryProfile();
  assert.equal(sentry.key, "sentry-fixed");
  assert.equal(sentry.maxHealth, 400);

  assert.equal(profileFor(8).key, "n/a");

  const keys = allPerformanceKeys();
  assert.ok(keys.includes("infantry-power-burst"));
  assert.ok(keys.includes("hero-assembly-2"));
  assert.ok(keys.includes("sentry-fixed"));
});
