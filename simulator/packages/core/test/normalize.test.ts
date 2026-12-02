// 归一化测试：2027 语义的关键判断都在这里，任何一条错了界面就会显示假数据。
import { test } from "node:test";
import assert from "node:assert/strict";

import { createNodeCodec } from "../src/protocol/codec-node.ts";
import { TerminalStore } from "../src/state/store.ts";
import { controlPanel, buildingRows } from "../src/selectors.ts";
import { END_REASON_TEXT } from "../src/model/types.ts";

function makeStore(): { store: TerminalStore; advance: (ms: number) => void } {
  let now = 1000;
  const store = new TerminalStore({ allyTeam: 1, boundRobotId: 3, codec: createNodeCodec(), now: () => now });
  return { store, advance: (ms: number) => (now += ms) };
}

test("GameStatus：比赛中不结算，结算阶段才带结果", () => {
  const { store } = makeStore();
  store.apply("GameStatus", {
    current_round: 1,
    current_stage: 4,
    stage_countdown_sec: 300,
    game_result: 1,
    end_reason: 1,
  });
  assert.equal(store.state.match.phase, "running");
  assert.equal(store.state.match.result, 255, "比赛中 game_result 必须屏蔽为 255");
  assert.equal(store.state.match.endReason, 255);

  store.apply("GameStatus", {
    current_round: 1,
    current_stage: 5,
    stage_countdown_sec: 0,
    game_result: 1,
    end_reason: 2,
  });
  assert.equal(store.state.match.phase, "settled");
  assert.equal(store.state.match.result, 1);
  assert.equal(store.state.match.endReason, 2);
  assert.equal(END_REASON_TEXT[2], "控制度");
});

test("GlobalUnitStatus：机器人血量按己方 1/3/4/7 与对方 1/3/4/7 落到具体 ID", () => {
  const { store } = makeStore();
  store.apply("GlobalUnitStatus", {
    base_health: 9000,
    enemy_base_health: 9500,
    robot_health: [500, 300, 250, 400, 450, 320, 280, 390],
  });
  assert.equal(store.state.robots.get(1)?.health, 500);
  assert.equal(store.state.robots.get(3)?.health, 300);
  assert.equal(store.state.robots.get(4)?.health, 250);
  assert.equal(store.state.robots.get(7)?.health, 400);
  assert.equal(store.state.robots.get(101)?.health, 450);
  assert.equal(store.state.robots.get(107)?.health, 390);
  assert.equal(store.state.baseHealthByTeam.red, 9000);
  assert.equal(store.state.baseHealthByTeam.blue, 9500);
});

test("GlobalUnitStatus：R/B 前哨按场地位置固定，与己方阵营无关", () => {
  const { store } = makeStore();
  // 红方终端看到 R 前哨阵地被对方完全控制（4），说明红方前哨已归属蓝方。
  store.apply("GlobalUnitStatus", {
    outpost_R_health: 500,
    outpost_R_status: 4,
    outpost_B_health: 1000,
    outpost_B_status: 1,
  });
  assert.equal(store.state.outpostRed.siteId, "red_outpost");
  assert.equal(store.state.outpostRed.ownerTeam, 2);
  assert.equal(store.state.outpostRed.health, 500);
  assert.equal(store.state.outpostBlue.ownerTeam, 1);
});

test("GlobalUnitStatus：base_shield 是阵地控制状态，不是护盾值；两个基地字段口径相反", () => {
  const { store } = makeStore();
  // 己方基地字段：1 = 己方完全控制；2 = 被对方临时控制。
  // 对方基地字段：1 = 被对方完全控制；2 = 被己方临时控制。
  store.apply("GlobalUnitStatus", { base_health: 10000, base_shield: 2, enemy_base_shield: 1 });
  assert.equal(store.state.base.control, "enemy_temp", "己方基地字段 2 表示被对方临时控制");
  assert.equal(store.state.enemyBase.control, "enemy_full", "对方基地字段 1 表示被对方完全控制");

  store.apply("GlobalUnitStatus", { base_shield: 1, enemy_base_shield: 2 });
  assert.equal(store.state.base.control, "ally_full");
  assert.equal(store.state.enemyBase.control, "ally_temp", "对方基地字段 2 表示被己方临时控制");
});

test("控制度：双前哨归属己方后 +1/秒，双基地也归属己方后 +3/秒", () => {
  const { store } = makeStore();
  store.apply("GlobalUnitStatus", {
    outpost_R_status: 1,
    outpost_B_status: 1,
    base_shield: 1,
    enemy_base_shield: 2,
  });
  const control = controlPanel(store.state);
  assert.equal(control.allyOutposts, 2);
  assert.equal(control.allyBases, 2, "己方满控己方基地 + 己方临时控制对方基地 = 两个基地");
  assert.equal(control.rate, 4);
});

test("Event：事件带文案并按时间倒序", () => {
  const { store } = makeStore();
  store.apply("Event", { event_id: 11, param: "" });
  store.apply("Event", { event_id: 9, param: "1,3" });
  assert.equal(store.state.events.length, 2);
  assert.equal(store.state.events[0]?.text, "飞镖命中");
  assert.equal(store.state.events[1]?.text, "基地遭受攻击");
});

test("前哨重建：官方报文字段体现为归属切换与 500 血", () => {
  const { store } = makeStore();
  store.apply("GlobalUnitStatus", {
    outpost_R_health: 500,
    outpost_R_status: 4,
    outpost_B_health: 1000,
    outpost_B_status: 1,
  });
  const rows = buildingRows(store.state);
  const redOutpost = rows.find((r) => r.siteId === "red_outpost");
  assert.equal(redOutpost?.owner, "蓝方");
  assert.equal(redOutpost?.health, 500);
  assert.equal(redOutpost?.percent, 0.5);
  assert.equal(redOutpost?.state, "alive");
  assert.equal(redOutpost?.control, "对方完全控制");
});

test("建筑行只从官方字段推导，基地血量取绝对值", () => {
  const { store } = makeStore();
  store.apply("GlobalUnitStatus", { base_health: 7000, enemy_base_health: 9500, base_status: 2 });
  const rows = buildingRows(store.state);
  const redBase = rows.find((r) => r.siteId === "red_base");
  const blueBase = rows.find((r) => r.siteId === "blue_base");
  assert.equal(redBase?.health, 7000);
  assert.equal(blueBase?.health, 9500);
  assert.equal(redBase?.control, "护甲已展开");
});

test("过期遮蔽：超过 TTL 的 topic 判定为不新鲜，未收到过的不算过期", () => {
  const { store, advance } = makeStore();
  assert.equal(store.fresh("GameStatus"), false);
  store.apply("GameStatus", { current_stage: 4 });
  assert.equal(store.fresh("GameStatus"), true);
  advance(2000);
  assert.equal(store.fresh("GameStatus"), false, "GameStatus 的 TTL 是 1500ms");
  assert.deepEqual(store.staleTopics(), ["GameStatus"], "只有收到过又过期的 topic 才出现在过期列表");

  store.setConnected(false);
  assert.equal(store.state.link.connected, false);
});

test("未注册 topic 直接抛错", () => {
  const { store } = makeStore();
  assert.throws(() => store.apply("NoSuchTopic", {}), /未注册的 topic/);
});
