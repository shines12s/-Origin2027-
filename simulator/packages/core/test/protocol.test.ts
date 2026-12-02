// 协议契约测试：条数、字段、编码往返、未知字段拒绝。
import { test } from "node:test";
import assert from "node:assert/strict";

import { createNodeCodec } from "../src/protocol/codec-node.ts";
import { DOWNLINK_TOPICS, MESSAGES, UPLINK_TOPICS } from "../src/protocol/topics.ts";

const codec = createNodeCodec();

test("官方协议为 32 条：上行 9、下行 23", () => {
  assert.equal(MESSAGES.length, 32);
  assert.equal(UPLINK_TOPICS.length, 9);
  assert.equal(DOWNLINK_TOPICS.length, 23);
});

test("GameStatus 十个字段编码往返一致", () => {
  const payload = {
    current_round: 2,
    total_rounds: 3,
    red_score: 1,
    blue_score: 0,
    current_stage: 5,
    stage_countdown_sec: 0,
    stage_elapsed_sec: 420,
    is_paused: false,
    game_result: 1,
    end_reason: 1,
  };
  const decoded = codec.decode("GameStatus", codec.encode("GameStatus", payload));
  assert.deepEqual(decoded, payload);
});

test("GlobalUnitStatus 的 robot_health 保留 8 个元素", () => {
  const health = [500, 300, 250, 400, 450, 320, 280, 390];
  const decoded = codec.decode(
    "GlobalUnitStatus",
    codec.encode("GlobalUnitStatus", {
      base_health: 10000,
      outpost_R_health: 1000,
      outpost_B_health: 1000,
      robot_health: health,
      total_CP_ally: 12,
      total_CP_enemy: 7,
    }),
  );
  assert.deepEqual(decoded["robot_health"], health);
  assert.equal(decoded["total_CP_ally"], 12);
});

test("发送未知字段直接报错，不静默丢弃", () => {
  assert.throws(() => codec.encode("GameStatus", { current_stage: 4, no_such_field: 1 }), /未知字段/);
});

test("未知指令名直接报错", () => {
  assert.throws(() => codec.encode("NoSuchMessage", {}), /未知指令/);
});

test("未在协议表里的消息名一律拒绝", () => {
  // 曾经出现过的错误做法：把不存在于 §2.2 的指令名当接口启用。
  assert.throws(() => codec.encode("ProjectileExchangeCommand", {}), /未知指令/);
  assert.throws(() => codec.encode("Course/RosterStatus", {}), /未知指令/);
});
