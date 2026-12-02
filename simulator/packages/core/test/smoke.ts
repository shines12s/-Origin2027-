// 编解码冒烟测试：先确认 proto 加载与字段名都对得上。
import { createNodeCodec } from "../src/protocol/codec-node.ts";
import { MESSAGES } from "../src/protocol/topics.ts";

const codec = createNodeCodec();
console.log("已加载消息类型:", codec.names().length);
console.log("协议表条数:", MESSAGES.length);

const bytes = codec.encode("GameStatus", {
  current_round: 1,
  total_rounds: 3,
  red_score: 0,
  blue_score: 0,
  current_stage: 4,
  stage_countdown_sec: 418,
  stage_elapsed_sec: 2,
  is_paused: false,
  game_result: 255,
  end_reason: 255,
});
console.log("GameStatus 编码字节数:", bytes.length);
console.log("解码:", JSON.stringify(codec.decode("GameStatus", bytes)));
