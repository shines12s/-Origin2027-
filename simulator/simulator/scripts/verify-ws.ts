// WebSocket 链路验证：模拟浏览器客户端走一遍完整路径。
//
// 与浏览器里的客户端用同一套 core：解码 → 归一化 → 派生视图。

import { WebSocket } from "ws";

import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";
import { fromBase64 } from "../../packages/core/src/transport/base64.ts";
import { TerminalStore } from "../../packages/core/src/state/store.ts";
import { buildingRows, controlPanel, statusBar } from "../../packages/core/src/selectors.ts";

const port = Number(process.argv[2] ?? 9130);
const seconds = Number(process.argv[3] ?? 6);

const codec = createNodeCodec();
const store = new TerminalStore({ allyTeam: 1, boundRobotId: 3, codec });
const counts = new Map<string, number>();

const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);

socket.on("open", () => {
  console.log("[verify] WebSocket 已连接");
  store.setConnected(true);
});

socket.on("message", (data) => {
  const message = JSON.parse(String(data)) as { type: string; topic?: string; payload?: string };
  if (message.type === "msg" && message.topic && message.payload) {
    const bytes = fromBase64(message.payload);
    const decoded = codec.decode(message.topic, bytes);
    store.apply(message.topic, decoded);
    counts.set(message.topic, (counts.get(message.topic) ?? 0) + 1);
  }
});

socket.on("error", (err) => console.log("[verify] 连接错误", err.message));

setTimeout(() => {
  const state = store.state;
  console.log("[verify] 收到的 topic 与次数");
  for (const [topic, count] of [...counts.entries()].sort()) {
    console.log(`  ${topic.padEnd(28)} ${count}`);
  }
  console.log("[verify] 状态条:", JSON.stringify(statusBar(state)));
  console.log("[verify] 建筑:", JSON.stringify(buildingRows(state)));
  const control = controlPanel(state);
  console.log(
    "[verify] 控制度:",
    JSON.stringify({ allyCP: control.allyCP, enemyCP: control.enemyCP, rate: control.rate, lambda: Number(control.lambda.toFixed(3)) }),
  );
  socket.close();
  process.exit(counts.size >= 10 ? 0 : 1);
}, seconds * 1000);
