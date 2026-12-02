// 以「客户端相同的方式」订阅并解码，用来判断是协议层还是界面层的问题。
// 用法: node _sources/probe-decode.ts [port] [seconds]

import mqtt from "mqtt";
import { readFileSync } from "node:fs";

import { createCodecFromJson } from "../../packages/core/src/protocol/codec.ts";
import { DOWNLINK_TOPICS } from "../../packages/core/src/protocol/topics.ts";

const port = Number(process.argv[2] ?? 3333);
const seconds = Number(process.argv[3] ?? 3);

const descriptor = JSON.parse(readFileSync("../origin-2027/public/mqtt-proto.json", "utf8"));
const codec = createCodecFromJson(descriptor);

const counts = new Map<string, number>();
const errors = new Map<string, string>();
const samples = new Map<string, string>();

const client = mqtt.connect(`mqtt://127.0.0.1:${port}`, { clientId: "probe-client", reconnectPeriod: 0 });

client.on("connect", () => {
  console.log(`已连接 ${port}，订阅 ${DOWNLINK_TOPICS.length} 个 topic`);
  client.subscribe([...DOWNLINK_TOPICS], { qos: 1 }, (err) => {
    if (err) console.log("订阅失败:", err.message);
  });
});

client.on("message", (topic, payload) => {
  counts.set(topic, (counts.get(topic) ?? 0) + 1);
  try {
    const decoded = codec.decode(topic, payload) as Record<string, unknown>;
    if (!samples.has(topic)) {
      samples.set(topic, JSON.stringify(decoded).slice(0, 200));
    }
  } catch (err) {
    if (!errors.has(topic)) errors.set(topic, (err as Error).message);
  }
});

client.on("error", (err) => console.log("MQTT 错误:", err.message));

setTimeout(() => {
  client.end(true);
  console.log(`\n收到消息的 topic: ${counts.size}/${DOWNLINK_TOPICS.length}`);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  for (const [topic, count] of sorted) {
    console.log(`  ${topic.padEnd(34)} ${String(count).padStart(4)}  ${samples.get(topic) ?? ""}`);
  }
  if (errors.size > 0) {
    console.log("\n解码失败:");
    for (const [topic, message] of errors) console.log(`  ${topic}: ${message}`);
  } else {
    console.log("\n全部 topic 解码成功");
  }
}, seconds * 1000);
