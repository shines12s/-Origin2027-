// 世界模型测试：数值与规则手册对齐。
import { test } from "node:test";
import assert from "node:assert/strict";

import { World } from "../src/world.ts";

test("重置后基地 10000、前哨 1000、控制度 0、金币 800", () => {
  const world = new World();
  assert.deepEqual(world.baseHealth, { red: 10000, blue: 10000 });
  assert.equal(world.outposts.red.health, 1000);
  assert.equal(world.outposts.blue.health, 1000);
  assert.deepEqual(world.control, { red: 0, blue: 0 });
  assert.equal(world.economy.remaining, 800);
  assert.equal(world.stage, 0);
});

test("控制度增速：双前哨 +1/秒，再控双基地 +3/秒", () => {
  const world = new World();
  world.start();
  // 初始：各控己方前哨与基地，双方各 0
  assert.equal(world.rateFor(1), 0);
  world.setZoneControl("blue_outpost", 1, "full");
  assert.equal(world.rateFor(1), 1);
  world.setZoneControl("blue_base", 1, "temp");
  assert.equal(world.rateFor(1), 1, "基地临时控制不计入完全控制");
  world.setZoneControl("blue_base", 1, "full");
  assert.equal(world.rateFor(1), 4, "双前哨 +1 与双基地 +3 叠加");

  world.tick(10);
  assert.equal(world.control.red, 40);
});

test("前哨击毁与重建：按 5.6.2 转化，重建 500 血归另一方", () => {
  const world = new World();
  world.start();

  // 红方完全控制时被蓝方击毁 → 红方降为临时控制
  const destroyed = world.destroyOutpost("red", 2);
  assert.equal(destroyed.rebuilt, false);
  assert.equal(world.outposts.red.health, 0);
  assert.equal(world.outposts.red.state, "destroyed");
  assert.equal(world.zones.red_outpost.controller, 1);
  assert.equal(world.zones.red_outpost.control, "temp");

  // 蓝方连续激活 5s → 蓝方完全控制，前哨站重建为蓝方 500 血
  const captured = world.activateZoneBuff("red_outpost", 2, 5);
  assert.equal(captured.ok, true);
  assert.equal(captured.rebuilt, true);
  assert.equal(world.outposts.red.health, 500);
  assert.equal(world.outposts.red.owner, 2);
  assert.equal(world.outposts.red.state, "alive");
  assert.equal(world.zones.red_outpost.controller, 2);
  assert.equal(world.zones.red_outpost.control, "full");
});

test("基地归零触发结算，结束原因为基地被摧毁", () => {
  const world = new World();
  world.start();
  // 先失去前哨阵地 → 基地不再享有 100% 防御
  world.setZoneControl("red_outpost", 2, "temp");
  world.damageBase("red", 10000);
  assert.equal(world.baseHealth.red, 0);
  assert.equal(world.stage, 5);
  assert.equal(world.result, 2, "红方基地被摧毁，蓝方获胜");
  assert.equal(world.endReason, 1);
});

test("金币节奏：开局 800，整分 +100，最后一分钟 +300", () => {
  const world = new World();
  world.start();
  world.tick(60);
  assert.equal(world.economy.remaining, 900, "05:59 一次 +100");
  world.tick(300);
  // 已经走到 00:59：中途 04:59 / 03:59 / 02:59 / 01:59 各 +100，最后一分钟 +300。
  assert.equal(world.economy.remaining, 1600);
  world.tick(60);
  assert.equal(world.economy.remaining, 1600, "比赛结束后不再加金币");
});

test("机器人扣血到 0 进入复活流程", () => {
  const world = new World();
  world.start();
  world.damageRobot(3, 9999);
  const robot = world.robots.get(3);
  assert.ok(robot);
  assert.equal(robot.health, 0);
  assert.equal(robot.respawnTotal, 40);
  assert.equal(robot.respawnProgress, 0);
});
test("开赛时全员恢复到上限血量", () => {
  const world = new World();
  world.damageRobot(3, 150);
  assert.equal(world.robots.get(3)?.health, 50);
  world.start();
  const robot = world.robots.get(3);
  assert.ok(robot);
  assert.equal(robot.health, robot.maxHealth);
  assert.equal(robot.heat, 0);
});

test("复活恢复到满血并清空读条", () => {
  const world = new World();
  world.start();
  world.damageRobot(3, 9999);
  const dead = world.robots.get(3);
  assert.ok(dead);
  assert.equal(dead.health, 0);
  const result = world.respawnRobot(3);
  assert.equal(result.ok, true);
  assert.equal(dead.health, dead.maxHealth);
  assert.equal(dead.respawnProgress, 0);
  assert.equal(dead.respawnTotal, 0);
});

test("升级按上限差补血：100 血 + (400 − 200) = 300", () => {
  const world = new World();
  world.start();
  world.setRobotLevel(3, 1, "health", "cooldown");
  const robot = world.robots.get(3);
  assert.ok(robot);
  assert.equal(robot.maxHealth, 200);

  world.damageRobot(3, 100);
  assert.equal(robot.health, 100);

  world.setRobotLevel(3, 10, "health", "cooldown");
  assert.equal(robot.maxHealth, 400);
  assert.equal(robot.health, 300);
});

test("升级补血不会超过上限", () => {
  const world = new World();
  world.start();
  world.setRobotLevel(3, 1, "health", "cooldown");
  world.damageRobot(3, 10);
  world.setRobotLevel(3, 2, "health", "cooldown");
  const robot = world.robots.get(3);
  assert.ok(robot);
  assert.equal(robot.maxHealth, 225);
  // 190 血 + (225 − 200) = 215，不会直接顶满
  assert.equal(robot.health, 215);
});