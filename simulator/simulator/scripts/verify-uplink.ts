// 上行验证：客户端发指令，模拟器执行并回包。
//
// 走与浏览器相同的 WebSocket 路径：{type:"pub", topic, payload} → broker → 模拟器处理。

import { WebSocket } from "ws";

import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";
import { toBase64 } from "../../packages/core/src/transport/base64.ts";

const port = Number(process.argv[2] ?? 9130);
const codec = createNodeCodec();
const received: string[] = [];

const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);

function publish(topic: string, payload: Record<string, unknown>): void {
  const bytes = codec.encode(topic, payload);
  socket.send(JSON.stringify({ type: "pub", topic, payload: toBase64(bytes) }));
}

socket.on("open", () => {
  console.log("[uplink] 已连接，2 秒后发指令");
  setTimeout(() => {
    publish("SentryCtrlCommand", { command_id: 7 });
    publish("DartCommand", { target_id: 1, open: true, launch_confirm: true });
    publish("CommonCommand", { cmd_type: 1, param: 100 });
    publish("AssemblyCommand", { operation: 1, difficulty: 2 });
  }, 2000);
});

socket.on("message", (data) => {
  const message = JSON.parse(String(data)) as { type: string; topic?: string; payload?: string };
  if (message.type !== "msg" || !message.topic || !message.payload) return;
  if (!["SentryCtrlResult", "DartSelectTargetStatusSync", "Event", "GlobalLogisticsStatus"].includes(message.topic)) return;
  const decoded = codec.decode(message.topic, Uint8Array.from(Buffer.from(message.payload, "base64")));
  const line = `${message.topic} ${JSON.stringify(decoded)}`;
  if (!received.includes(line)) {
    received.push(line);
    console.log("[uplink] 回包", line);
  }
});

setTimeout(() => {
  socket.close();
  const ok =
    received.some((line) => line.startsWith("SentryCtrlResult")) &&
    received.some((line) => line.startsWith("DartSelectTargetStatusSync")) &&
    received.some((line) => line.startsWith("Event"));
  console.log(`[uplink] ${ok ? "通过" : "失败"}，回包 ${received.length} 条`);
  process.exit(ok ? 0 : 1);
}, 6000);
