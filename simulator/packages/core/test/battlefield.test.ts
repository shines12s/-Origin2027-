// 战场机制规则测试（§5.6.1 / §5.6.2 / 表 5-19 / 表 5-21）。

import assert from "node:assert/strict";
import test from "node:test";

import {
  CAPTURE_SECONDS,
  activateZone,
  baseDefenseActive,
  canActivateOutpostBuff,
  decayZone,
  destroyOutpostTransition,
  initialZones,
  logisticsEffect,
  logisticsLambda,
  type ZoneControl,
} from "../src/rules/battlefield.ts";

function zone(controller: 0 | 1 | 2, state: "full" | "temp" | "none"): ZoneControl {
  return { controller, state, progress: 0, progressTeam: 0 };
}

test("初始：双方完全控制己方两个阵地", () => {
  const zones = initialZones();
  assert.equal(zones.red_outpost.controller, 1);
  assert.equal(zones.red_outpost.state, "full");
  assert.equal(zones.blue_outpost.controller, 2);
  assert.equal(zones.red_base.controller, 1);
  assert.equal(zones.blue_base.controller, 2);
});

test("基地 100% 防御：己方前哨阵地被己方完全控制", () => {
  assert.equal(baseDefenseActive(1, zone(1, "full")), true);
  assert.equal(baseDefenseActive(1, zone(1, "temp")), false);
  assert.equal(baseDefenseActive(1, zone(2, "full")), false);
  assert.equal(baseDefenseActive(2, zone(2, "full")), true);
});

test("转化 1：对方完全控制 → 己方临时控制（激活 5s）", () => {
  const z = zone(2, "full");
  assert.equal(activateZone(z, 1, 4).changed, false);
  assert.equal(z.progress, 4);
  const result = activateZone(z, 1, 1);
  assert.equal(result.changed, true);
  assert.equal(result.converted, "temp");
  assert.equal(z.controller, 1);
  assert.equal(z.state, "temp");
  assert.equal(z.progress, 0);
});

test("转化 2：对方临时控制 → 己方完全控制（激活 5s）", () => {
  const z = zone(2, "temp");
  const result = activateZone(z, 1, CAPTURE_SECONDS);
  assert.equal(result.changed, true);
  assert.equal(result.converted, "full");
  assert.equal(z.controller, 1);
  assert.equal(z.state, "full");
});

test("己方临时控制 → 己方完全控制（继续激活 5s）", () => {
  const z = zone(1, "temp");
  const result = activateZone(z, 1, CAPTURE_SECONDS);
  assert.equal(result.changed, true);
  assert.equal(z.state, "full");
});

test("已完全控制时激活不改变状态", () => {
  const z = zone(1, "full");
  const result = activateZone(z, 1, 10);
  assert.equal(result.changed, false);
  assert.equal(z.state, "full");
});

test("停止激活后进度均匀倒退", () => {
  const z = zone(2, "full");
  activateZone(z, 1, 3);
  decayZone(z, 1);
  assert.equal(z.progress, 2);
  decayZone(z, 3);
  assert.equal(z.progress, 0);
  assert.equal(z.progressTeam, 0);
});

test("转化 3：对方完全控制的前哨阵地 → 对方临时控制（击毁前哨站）", () => {
  const z = zone(1, "full");
  const result = destroyOutpostTransition(z, 2, 1);
  assert.equal(result.rebuilt, false);
  assert.equal(z.controller, 1);
  assert.equal(z.state, "temp");
});

test("转化 4：己方临时控制的前哨阵地 → 己方完全控制（击毁前哨站）", () => {
  const z = zone(1, "temp");
  const result = destroyOutpostTransition(z, 1, 1);
  assert.equal(result.rebuilt, false);
  assert.equal(z.state, "full");
});

test("前哨站重建：由另一方完全控制时归其所有（500 血由 world 处理）", () => {
  // 拥有者仅临时控制时被对方击毁 → 击毁者完全控制，需要重建
  const z = zone(1, "temp");
  const result = destroyOutpostTransition(z, 2, 1);
  assert.equal(result.rebuilt, true);
  assert.equal(result.newOwner, 2);
  assert.equal(z.controller, 2);
  assert.equal(z.state, "full");

  // 对方已经完全控制时再击毁不会翻转
  const again = destroyOutpostTransition(zone(2, "full"), 1, 2);
  assert.equal(again.rebuilt, false);
});

test("飞镖/前哨增益点：只有完全控制方可以激活", () => {
  assert.equal(canActivateOutpostBuff(1, zone(1, "full")), true);
  assert.equal(canActivateOutpostBuff(1, zone(1, "temp")), false);
  assert.equal(canActivateOutpostBuff(1, zone(2, "full")), false);
});

test("后勤系数 λ 与参数（表 5-19）", () => {
  assert.equal(logisticsLambda(0), 1);
  assert.equal(logisticsLambda(5000), 0.75);
  assert.equal(logisticsLambda(10000), 0.5);
  assert.equal(logisticsLambda(20000), 0.5);
  assert.equal(logisticsLambda(-100), 1);

  const effect = logisticsEffect(0.75);
  assert.equal(effect.supplyHealRate, 0.75);
  assert.equal(effect.remoteHealRatio, 0.75);
  assert.equal(effect.interactionBandwidth, 0.75);
  assert.equal(effect.videoResolution, 0.5625);
});
