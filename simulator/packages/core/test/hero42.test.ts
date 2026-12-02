// 重装特殊机制测试（§5.7.1）：50% 防御、42mm 解锁时间公式、工作台判定。

import assert from "node:assert/strict";
import test from "node:test";

import {
  HERO_DEFENSE_BUFF_SEC,
  canConfirmInstall,
  hero42Status,
  heroDefenseBuff,
  heroUnlockSeconds,
} from "../src/rules/hero42.ts";

test("前 3 分钟且未安装：50% 防御增益", () => {
  assert.equal(heroDefenseBuff(0, false), true);
  assert.equal(heroDefenseBuff(179, false), true);
  assert.equal(heroDefenseBuff(180, false), false);
  assert.equal(heroDefenseBuff(10, true), false);
  assert.equal(HERO_DEFENSE_BUFF_SEC, 180);
});

test("解锁时间公式：300 − M/50 − 2N/3，下限 0", () => {
  assert.equal(heroUnlockSeconds(0, 0), 300);
  assert.equal(heroUnlockSeconds(5000, 0), 200);
  assert.equal(heroUnlockSeconds(0, 150), 200);
  assert.equal(heroUnlockSeconds(5000, 150), 100); // 300-100-100
  assert.equal(heroUnlockSeconds(99999, 99999), 0);
  // 负差值不加速
  assert.equal(heroUnlockSeconds(-500, -30), 300);
});

test("解锁状态：时间 / 装配 / 两者", () => {
  const byTime = hero42Status({
    elapsedSec: 100,
    installed: false,
    assemblyStage3: false,
    atWorkbench: false,
    maxBaseDiff: 5000,
    maxCpDiff: 150,
  });
  assert.equal(byTime.unlocked, true);
  assert.equal(byTime.unlockedBy, "time");
  assert.equal(byTime.remainSec, 0);

  const none = hero42Status({
    elapsedSec: 50,
    installed: false,
    assemblyStage3: false,
    atWorkbench: false,
    maxBaseDiff: 0,
    maxCpDiff: 0,
  });
  assert.equal(none.unlocked, false);
  assert.equal(none.remainSec, 250);

  const byAssembly = hero42Status({
    elapsedSec: 10,
    installed: false,
    assemblyStage3: true,
    atWorkbench: true,
    maxBaseDiff: 0,
    maxCpDiff: 0,
  });
  assert.equal(byAssembly.unlocked, true);
  assert.equal(byAssembly.unlockedBy, "assembly");

  const both = hero42Status({
    elapsedSec: 400,
    installed: false,
    assemblyStage3: true,
    atWorkbench: false,
    maxBaseDiff: 0,
    maxCpDiff: 0,
  });
  assert.equal(both.unlockedBy, "both");
});

test("工作台与安装前置条件", () => {
  const unlockedNotAtBench = hero42Status({
    elapsedSec: 400,
    installed: false,
    assemblyStage3: false,
    atWorkbench: false,
    maxBaseDiff: 0,
    maxCpDiff: 0,
  });
  assert.equal(canConfirmInstall(unlockedNotAtBench), false);

  const ready = hero42Status({
    elapsedSec: 400,
    installed: false,
    assemblyStage3: false,
    atWorkbench: true,
    maxBaseDiff: 0,
    maxCpDiff: 0,
  });
  assert.equal(canConfirmInstall(ready), true);

  const installed = { ...ready, installed: true };
  assert.equal(canConfirmInstall(installed), false);
});
