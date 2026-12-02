// 能量机关排期与冷却计算测试（规则手册 §5.6.3）。

import assert from "node:assert/strict";
import test from "node:test";

import {
  formatCooldown,
  LARGE_RUNE_TIMES,
  nextOpportunity,
  opportunitiesAt,
  runeCooldown,
  runeKindAt,
  RUNE_STATUS,
  SMALL_RUNE_TIMES,
} from "../src/rules/rune.ts";

test("阶段：前 3 分钟小能量，之后大能量", () => {
  assert.equal(runeKindAt(0), "small");
  assert.equal(runeKindAt(179), "small");
  assert.equal(runeKindAt(180), "large");
  assert.equal(runeKindAt(400), "large");
});

test("机会时间点：小 0/90，大 180/255/330", () => {
  assert.deepEqual(SMALL_RUNE_TIMES, [0, 90]);
  assert.deepEqual(LARGE_RUNE_TIMES, [180, 255, 330]);
  assert.equal(opportunitiesAt("small", 0), 1);
  assert.equal(opportunitiesAt("small", 89), 1);
  assert.equal(opportunitiesAt("small", 90), 2);
  assert.equal(opportunitiesAt("large", 179), 0);
  assert.equal(opportunitiesAt("large", 180), 1);
  assert.equal(opportunitiesAt("large", 331), 3);
});

test("下一次机会", () => {
  assert.equal(nextOpportunity("small", 0, 1), 90);
  assert.equal(nextOpportunity("small", 95, 2), null);
  assert.equal(nextOpportunity("large", 180, 1), 255);
});

test("未激活且有未用机会 → 冷却 0、可启动", () => {
  const state = runeCooldown("small", 0, RUNE_STATUS.IDLE, 0);
  assert.equal(state.inPhase, true);
  assert.equal(state.cooldownSec, 0);
  assert.equal(state.ready, true);
});

test("机会用完 → 冷却到下一次机会", () => {
  const state = runeCooldown("small", 10, RUNE_STATUS.IDLE, 1);
  assert.equal(state.ready, false);
  assert.equal(state.cooldownSec, 80);
  assert.equal(state.nextAt, 90);
});

test("正在激活 → 20 秒窗口倒计时，不可再启动", () => {
  const state = runeCooldown("small", 5, RUNE_STATUS.ACTIVATING, 1, 3);
  assert.equal(state.windowActive, true);
  assert.equal(state.windowRemainingSec, 17);
  assert.equal(state.ready, false);
});

test("已激活（增益中）不可启动；不在本阶段也不可启动", () => {
  assert.equal(runeCooldown("small", 10, RUNE_STATUS.ACTIVATED, 1).ready, false);
  assert.equal(runeCooldown("large", 10, RUNE_STATUS.IDLE, 0).ready, false);
});

test("冷却格式化", () => {
  assert.equal(formatCooldown(0), "00:00");
  assert.equal(formatCooldown(75), "01:15");
  assert.equal(formatCooldown(7.2), "00:08");
});
