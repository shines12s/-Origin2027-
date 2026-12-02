// 量化自检的验证脚本：制造超速、超长与基地掉血，检查指标是否如实反映。
//
// 用法：node simulator/scripts/verify-metrics.ts [httpPort] [mqttPort]

import mqtt from "mqtt";

import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";
import { videoResolutionFor } from "../src/metrics.ts";

const httpPort = Number(process.argv[2] ?? 9130);
const mqttPort = Number(process.argv[3] ?? 3333);
const base = `http://127.0.0.1:${httpPort}`;
const codec = createNodeCodec();

async function metrics(): Promise<any> {
  const response = await fetch(`${base}/api/metrics`);
  return await response.json();
}

async function post(path: string, body: unknown): Promise<Response> {
  return await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const results: Array<{ name: string; ok: boolean; actual: unknown; expected: unknown }> = [];
function check(name: string, actual: unknown, ok: boolean, expected: unknown) {
  results.push({ name, ok, actual, expected });
}

const before = await metrics();
console.log("起始 uptime:", before.uptimeSec, "s");

// 1) 超速：0.5 秒内发 120 帧键鼠（约 240Hz，远超 75Hz）
const client = mqtt.connect(`mqtt://127.0.0.1:${mqttPort}`, { clientId: "metrics-test", reconnectPeriod: 0 });
await new Promise<void>((resolve, reject) => {
  client.once("connect", () => resolve());
  client.once("error", reject);
});

const payload = codec.encode("KeyboardMouseControl", {
  mouse_x: 1,
  mouse_y: 0,
  mouse_z: 0,
  left_button_down: false,
  right_button_down: false,
  mid_button_down: false,
  keyboard_value: 0,
});
// 连续发 150 帧而不等待：Windows 定时器精度约 15ms，逐帧等待会拉低到 60Hz 左右
for (let i = 0; i < 150; i += 1) {
  client.publish("KeyboardMouseControl", Buffer.from(payload), { qos: 0 });
}
await new Promise((resolve) => setTimeout(resolve, 400));

// 2) 超长：CustomControl 100 字节（上限 60）
const oversized = codec.encode("CustomControl", { data: new Uint8Array(100) });
client.publish("CustomControl", Buffer.from(oversized), { qos: 0 });

await new Promise((resolve) => setTimeout(resolve, 800));
client.end(true);

const afterFlood = await metrics();
const keyboard = (afterFlood.uplink as any[]).find((item) => item.topic === "KeyboardMouseControl");
const custom = (afterFlood.uplink as any[]).find((item) => item.topic === "CustomControl");

check("键鼠峰值 Hz", keyboard?.peakHz ?? 0, (keyboard?.peakHz ?? 0) > 75, "> 75");
check("键鼠超速计数", keyboard?.overRate ?? 0, (keyboard?.overRate ?? 0) > 0, "> 0");
check("自定义数据超长计数", custom?.overSize ?? 0, (custom?.overSize ?? 0) > 0, "> 0");
check(
  "自检判定为 fail",
  (afterFlood.checks as any[]).find((item) => item.id === "uplink_control_rate")?.status,
  (afterFlood.checks as any[]).find((item) => item.id === "uplink_control_rate")?.status === "fail",
  "fail",
);

// 3) 基地掉血 8000 → λ = 0.6 → 图传 691×389
await post("/api/demo/base", { side: "red", action: "set", value: 2000 });
await new Promise((resolve) => setTimeout(resolve, 300));
const afterDamage = await metrics();
const expected = videoResolutionFor(0.6);
check("λ", Number((afterDamage.video.lambda as number).toFixed(3)), Math.abs(afterDamage.video.lambda - 0.6) < 0.01, 0.6);
check("图传目标宽度", afterDamage.video.targetWidth, afterDamage.video.targetWidth === expected.width, expected.width);
check("图传目标高度", afterDamage.video.targetHeight, afterDamage.video.targetHeight === expected.height, expected.height);

// 恢复基地与指标
await post("/api/demo/base", { side: "red", action: "set", value: 10000 });
await post("/api/metrics/reset", {});

let passed = 0;
for (const item of results) {
  if (item.ok) {
    passed += 1;
  } else {
    console.log(`FAIL ${item.name}: 实际=${JSON.stringify(item.actual)} 期望=${JSON.stringify(item.expected)}`);
  }
}
console.log(`\n${passed}/${results.length} 项通过`);
process.exit(passed === results.length ? 0 : 1);
