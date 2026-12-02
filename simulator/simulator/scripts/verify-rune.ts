// 能量机关端到端：启动指令 → 正在激活 → 命中 → 已激活 → 增益结束 → 可再次启动。
//
// 用法：node simulator/scripts/verify-rune.ts [httpPort] [mqttPort]

import mqtt from "mqtt";

import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";
import { RUNE_STATUS } from "../../packages/core/src/rules/rune.ts";

const httpPort = Number(process.argv[2] ?? 9130);
const mqttPort = Number(process.argv[3] ?? 3333);
const base = `http://127.0.0.1:${httpPort}`;
const codec = createNodeCodec();

const client = mqtt.connect(`mqtt://127.0.0.1:${mqttPort}`, { clientId: "rune-verify", reconnectPeriod: 0 });
await new Promise<void>((resolve, reject) => {
  client.once("connect", () => resolve());
  client.once("error", reject);
});
await new Promise<void>((resolve) => client.subscribe("RuneStatusSync", { qos: 1 }, () => resolve()));

const status = { value: 0, arms: 0, rings: 0 };
client.on("message", (topic, payload) => {
  if (topic !== "RuneStatusSync") return;
  const decoded = codec.decode(topic, payload) as Record<string, unknown>;
  status.value = Number(decoded.rune_status ?? 0);
  status.arms = Number(decoded.activated_arms ?? 0);
  status.rings = Number(decoded.average_rings ?? 0);
});

async function post(path: string, body: unknown): Promise<Response> {
  return await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function waitStatus(predicate: (value: number) => boolean, timeoutMs = 3000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate(status.value)) return status.value;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return status.value;
}

function sendActivate(): void {
  client.publish("RuneActivateCommand", Buffer.from(codec.encode("RuneActivateCommand", { activate: 1 })), { qos: 1 });
}

const results: Array<{ name: string; ok: boolean; actual: unknown; expected: unknown }> = [];
function check(name: string, actual: unknown, expected: unknown) {
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
}

// 归零：时间 0、能量机关重置
await post("/api/demo/reset", {});
await post("/api/demo/start", {});
await post("/api/demo/elapsed", { seconds: 0 });
await post("/api/demo/rune", { action: "reset" });
await new Promise((resolve) => setTimeout(resolve, 400));

// 1) 小能量：启动 → 状态 2
sendActivate();
check("启动后状态", await waitStatus((value) => value === RUNE_STATUS.ACTIVATING), RUNE_STATUS.ACTIVATING);

// 2) 窗口内重复启动被拒绝（状态保持 2）
sendActivate();
await new Promise((resolve) => setTimeout(resolve, 400));
check("重复启动仍为正在激活", status.value, RUNE_STATUS.ACTIVATING);

// 3) 命中 → 状态 3，灯臂/环数落到报文
const hit = await post("/api/demo/rune", { action: "hit", arms: 10, rings: 9 });
check("命中接口成功", hit.status, 200);
check("命中后状态", await waitStatus((value) => value === RUNE_STATUS.ACTIVATED), RUNE_STATUS.ACTIVATED);
await new Promise((resolve) => setTimeout(resolve, 300));
check("灯臂数", status.arms, 10);

// 4) 时间推进到 100 秒：小能量增益（45s）已结束 → 回到未激活；90 秒的第二次机会可用
await post("/api/demo/elapsed", { seconds: 100 });
check("增益结束后回到未激活", await waitStatus((value) => value === RUNE_STATUS.IDLE), RUNE_STATUS.IDLE);
sendActivate();
check("第二次机会可启动", await waitStatus((value) => value === RUNE_STATUS.ACTIVATING), RUNE_STATUS.ACTIVATING);
await post("/api/demo/rune", { action: "hit", arms: 10, rings: 9 });
await waitStatus((value) => value === RUNE_STATUS.ACTIVATED);

// 5) 大能量阶段（180 秒）：启动与命中
await post("/api/demo/elapsed", { seconds: 180 });
await post("/api/demo/rune", { action: "reset" });
await new Promise((resolve) => setTimeout(resolve, 300));
sendActivate();
check("大能量启动", await waitStatus((value) => value === RUNE_STATUS.ACTIVATING), RUNE_STATUS.ACTIVATING);
await post("/api/demo/rune", { action: "hit", arms: 8, rings: 6 });
check("大能量命中", await waitStatus((value) => value === RUNE_STATUS.ACTIVATED), RUNE_STATUS.ACTIVATED);

// 收尾
await post("/api/demo/elapsed", { seconds: 0 });
await post("/api/demo/rune", { action: "reset" });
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
