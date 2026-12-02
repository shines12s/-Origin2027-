// 报文生成测试：23 条下行都能被官方 proto 解码，主要字段口径正确。
import { test } from "node:test";
import assert from "node:assert/strict";

import type { Codec } from "../../packages/core/src/protocol/codec.ts";
import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";
import { DOWNLINK_TOPICS } from "../../packages/core/src/protocol/topics.ts";
import { Publisher } from "../src/publisher.ts";
import { World } from "../src/world.ts";

const codec: Codec = createNodeCodec();

function capture(allyTeam: 1 | 2, boundRobotId = 3) {
  const world = new World();
  const frames: { topic: string; payload: Uint8Array }[] = [];
  const publisher = new Publisher(world, (topic, payload) => frames.push({ topic, payload }), {
    allyTeam,
    boundRobotId,
  });
  return { world, publisher, frames };
}

function decodeAll(frames: { topic: string; payload: Uint8Array }[]): Map<string, Record<string, unknown>> {
  const out = new Map<string, Record<string, unknown>>();
  for (const frame of frames) out.set(frame.topic, codec.decode(frame.topic, frame.payload));
  return out;
}

test("快照里的下行全部可解码，且覆盖主要状态", () => {
  const world = new World();
  world.start();
  world.addBuff(3, 1, 50, 30);
  world.damageRobot(3, 20);
  world.pushEvent(11, "1");
  world.setPenalty(1, 5, 1);
  const frames: { topic: string; payload: Uint8Array }[] = [];
  const publisher = new Publisher(world, (topic, payload) => frames.push({ topic, payload }), {
    allyTeam: 1,
    boundRobotId: 3,
  });
  publisher.snapshotAll();

  const topics = new Set(frames.map((frame) => frame.topic));
  const core = [
    "GameStatus",
    "GlobalUnitStatus",
    "GlobalLogisticsStatus",
    "RobotStaticStatus",
    "RobotDynamicStatus",
    "RobotModuleStatus",
    "RobotRespawnStatus",
    "RobotPosition",
    "PenaltyInfo",
    "Buff",
    "RobotInjuryStat",
    "RadarInfoToClient",
    "Event",
  ];
  for (const topic of core) {
    assert.ok(topics.has(topic), `缺少下行 ${topic}`);
  }
  for (const frame of frames) {
    assert.ok(DOWNLINK_TOPICS.includes(frame.topic), `${frame.topic} 不属于官方下行`);
    assert.doesNotThrow(() => codec.decode(frame.topic, frame.payload), `${frame.topic} 解码失败`);
  }
});

test("红方视角：血量顺序为己方 1/3/4/7 后对方 1/3/4/7", () => {
  const { world, publisher, frames } = capture(1);
  world.start();
  world.robots.get(1)!.health = 111;
  world.robots.get(3)!.health = 222;
  world.robots.get(101)!.health = 333;
  publisher.globalUnitStatus();
  const decoded = decodeAll(frames).get("GlobalUnitStatus");
  assert.deepEqual(decoded?.["robot_health"], [111, 222, 200, 400, 333, 200, 200, 400]);
  assert.equal(decoded?.["base_health"], 10000, "己方为红方");
});

test("蓝方视角：己方血量取自 101/103/104/107，基地字段互换", () => {
  const { world, publisher, frames } = capture(2);
  world.start();
  world.baseHealth.blue = 8000;
  world.damageBase("blue", 0);
  publisher.globalUnitStatus();
  const decoded = decodeAll(frames).get("GlobalUnitStatus");
  assert.equal(decoded?.["base_health"], 8000, "蓝方终端的己方基地是蓝方基地");
  assert.equal(decoded?.["enemy_base_health"], 10000);
});

test("基地阵地两个字段口径相反", () => {
  const { world, publisher, frames } = capture(1);
  world.start();
  // 红方丢掉了己方基地阵地控制，蓝方基地仍由蓝方完全控制
  world.setZoneControl("red_base", 2, "temp");
  publisher.globalUnitStatus();
  const decoded = decodeAll(frames).get("GlobalUnitStatus");
  assert.equal(decoded?.["base_shield"], 2, "己方基地字段 2 = 被对方临时控制");
  assert.equal(decoded?.["enemy_base_shield"], 1, "对方基地字段 1 = 被对方完全控制");
});

test("前哨按场地位置固定：R 前哨归属蓝方后，红方终端读到 4", () => {
  const { world, publisher, frames } = capture(1);
  world.start();
  world.rebuildOutpost("red", 2);
  publisher.globalUnitStatus();
  const decoded = decodeAll(frames).get("GlobalUnitStatus");
  assert.equal(decoded?.["outpost_R_health"], 500);
  assert.equal(decoded?.["outpost_R_status"], 4, "己方视角下对方完全控制");
});

test("雷达 8 个目标，顺序为对方 1/3/4/7 后己方 1/3/4/7，坐标单位 cm", () => {
  const { world, publisher, frames } = capture(1);
  world.start();
  world.setPosition(101, 26, 7.5);
  world.setMarked(101, true);
  publisher.radar();
  const decoded = decodeAll(frames).get("RadarInfoToClient");
  const list = decoded?.["radar_single_robot_info"] as Array<Record<string, number>>;
  assert.equal(list.length, 8);
  assert.equal(list[0]?.["target_pos_x"], 2600);
  assert.equal(list[0]?.["is_high_light"], 1);
  assert.equal(list[4]?.["target_pos_x"], 200, "第 5 个是己方 1 号");
});
