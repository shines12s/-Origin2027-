// 验证：开赛满血、复活满血、升级补差、全员满血。
//
// 用法：node simulator/scripts/verify-heal.ts [httpPort] [mqttPort]

import mqtt from "mqtt";

import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";

const httpPort = Number(process.argv[2] ?? 9130);
const mqttPort = Number(process.argv[3] ?? 3333);
const base = `http://127.0.0.1:${httpPort}`;
const codec = createNodeCodec();

const client = mqtt.connect(`mqtt://127.0.0.1:${mqttPort}`, { clientId: "heal-verify", reconnectPeriod: 0 });
await new Promise<void>((resolve, reject) => {
  client.once("connect", () => resolve());
  client.once("error", reject);
});
await new Promise<void>((resolve) => {
  client.subscribe("RobotDynamicStatus", { qos: 1 }, () => resolve());
});

// RobotDynamicStatus 没有 robot_id：它描述的就是当前绑定的机器人（默认 3 号）。
let lastHealth = Number.NaN;
client.on("message", (_topic, payload) => {
  const decoded = codec.decode("RobotDynamicStatus", payload) as Record<string, unknown>;
  lastHealth = Number(decoded.current_health);
});

async function post(path: string, body: unknown): Promise<void> {
  await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function waitHealth(_robotId: number, predicate: (value: number) => boolean, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (Number.isFinite(lastHealth) && predicate(lastHealth)) return lastHealth;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return lastHealth;
}

const results: Array<{ name: string; ok: boolean; actual: unknown; expected: unknown }> = [];
function check(name: string, actual: unknown, expected: unknown) {
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
}

// 准备：3 号步兵 1 级、血量优先（上限 200）
await post("/api/demo/level", { robotId: 3, level: 1, chassis: "health", shooter: "cooldown" });
await post("/api/demo/heal-all", {});
await new Promise((resolve) => setTimeout(resolve, 300));

// 1) 掉血后开赛 → 满血
await post("/api/demo/robot", { robotId: 3, action: "damage", value: 150 });
await waitHealth(3, (value) => value === 50);
const hurt = lastHealth;
check("掉血后血量", hurt, 50);
await post("/api/demo/start", {});
const afterStart = await waitHealth(3, (value) => value === 200);
check("开赛后满血", afterStart, 200);

// 2) 阵亡后复活 → 满血
await post("/api/demo/robot", { robotId: 3, action: "damage", value: 1000 });
await waitHealth(3, (value) => value === 0);
check("阵亡血量", lastHealth, 0);
await post("/api/demo/respawn", { robotId: 3 });
const afterRespawn = await waitHealth(3, (value) => value === 200);
check("复活后满血", afterRespawn, 200);

// 3) 升级补差：100 血 + (400 − 200) = 300
await post("/api/demo/robot", { robotId: 3, action: "damage", value: 100 });
await waitHealth(3, (value) => value === 100);
check("升级前血量", lastHealth, 100);
await post("/api/demo/level", { robotId: 3, level: 10, chassis: "health", shooter: "cooldown" });
const afterLevel = await waitHealth(3, (value) => value === 300);
check("升级后补差血量", afterLevel, 300);

// 4) 全员满血
await post("/api/demo/robot", { robotId: 3, action: "damage", value: 100 });
await waitHealth(3, (value) => value === 200);
await post("/api/demo/heal-all", {});
const afterHealAll = await waitHealth(3, (value) => value === 400);
check("全员满血", afterHealAll, 400);

// 收尾
await post("/api/demo/level", { robotId: 3, level: 1, chassis: "health", shooter: "cooldown" });
await post("/api/demo/heal-all", {});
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
