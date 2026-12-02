// 等级体系端到端验证：通过 API 改等级，再从 MQTT 抓 RobotStaticStatus 核对上限值。
//
// 用法：node simulator/scripts/verify-levels.ts [httpPort] [mqttPort]

import mqtt from "mqtt";

import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";

const httpPort = Number(process.argv[2] ?? 9130);
const mqttPort = Number(process.argv[3] ?? 3333);
const base = `http://127.0.0.1:${httpPort}`;
const codec = createNodeCodec();

const client = mqtt.connect(`mqtt://127.0.0.1:${mqttPort}`, { clientId: "level-verify", reconnectPeriod: 0 });
await new Promise<void>((resolve, reject) => {
  client.once("connect", () => resolve());
  client.once("error", reject);
});

const latest = new Map<number, Record<string, unknown>>();
await new Promise<void>((resolve) => {
  client.subscribe("RobotStaticStatus", { qos: 1 }, () => resolve());
});
client.on("message", (topic, payload) => {
  if (topic !== "RobotStaticStatus") return;
  const decoded = codec.decode(topic, payload) as Record<string, unknown>;
  latest.set(Number(decoded.robot_id), decoded);
});

async function post(path: string, body: unknown): Promise<Response> {
  return await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function waitFor(robotId: number, predicate: (data: Record<string, unknown>) => boolean, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const data = latest.get(robotId);
    if (data && predicate(data)) return data;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return latest.get(robotId);
}

const results: Array<{ name: string; ok: boolean; actual: unknown; expected: unknown }> = [];
function check(name: string, actual: unknown, expected: unknown) {
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
}

// 1) 步兵 3 号：血量优先 + 冷却优先，1 级
await post("/api/demo/level", { robotId: 3, level: 1, chassis: "health", shooter: "cooldown" });
let data = await waitFor(3, (item) => item.level === 1 && item.max_health === 200);
check("L1 血量", data?.max_health, 200);
check("L1 功率", data?.max_power, 45);
check("L1 热量上限", data?.max_heat, 40);
check("L1 冷却速率", data?.heat_cooldown_rate, 12);

// 2) 10 级
await post("/api/demo/level", { robotId: 3, level: 10, chassis: "health", shooter: "cooldown" });
data = await waitFor(3, (item) => item.max_health === 400);
check("L10 血量", data?.max_health, 400);
check("L10 功率", data?.max_power, 100);
check("L10 热量上限", data?.max_heat, 120);
check("L10 冷却速率", data?.heat_cooldown_rate, 30);

// 3) 功率优先 + 爆发优先，5 级
await post("/api/demo/level", { robotId: 3, level: 5, chassis: "power", shooter: "burst" });
data = await waitFor(3, (item) => item.max_health === 250);
check("L5 功率优先血量", data?.max_health, 250);
check("L5 功率优先功率", data?.max_power, 80);
check("L5 爆发优先热量", data?.max_heat, 210);
check("L5 爆发优先冷却", data?.heat_cooldown_rate, 12);

// 4) 重装 1 号：装配阶段 3
await post("/api/demo/robot", { robotId: 1, action: "assembly", value: 3 });
data = await waitFor(1, (item) => item.max_health === 600);
check("重装三阶段血量", data?.max_health, 600);
check("重装三阶段热量", data?.max_heat, 300);
check("重装三阶段冷却", data?.heat_cooldown_rate, 16.5);

// 5) 等级序列 3 → 5：观察等级是否逐级经过
const seen = new Set<number>();
const onMessage = (topic: string, payload: Buffer) => {
  if (topic !== "RobotStaticStatus") return;
  const decoded = codec.decode(topic, payload) as Record<string, unknown>;
  if (Number(decoded.robot_id) === 3) seen.add(Number(decoded.level));
};
client.on("message", onMessage);
await post("/api/demo/level-sequence", { robotId: 3, from: 3, to: 5, stepMs: 200 });
await new Promise((resolve) => setTimeout(resolve, 1200));
client.off("message", onMessage);
check("等级序列经过 3/4/5", [...seen].sort((a, b) => a - b), [3, 4, 5]);

// 收尾
await post("/api/demo/level-sequence", { robotId: 3, action: "stop" });
await post("/api/demo/level", { robotId: 3, level: 1, chassis: "health", shooter: "cooldown" });
client.end(true);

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
