// 经验体系 / 性能体系端到端验证（模拟器 + MQTT 自动绑定）。
//
// 用法：node simulator/scripts/verify-experience.ts [httpPort] [mqttPort]

import mqtt from "mqtt";

const httpPort = Number(process.argv[2] ?? 9130);
const mqttPort = Number(process.argv[3] ?? 3333);
const base = `http://127.0.0.1:${httpPort}`;

async function post(path: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await response.json()) as Record<string, unknown>;
}

interface RobotState {
  robotId: number;
  level: number;
  experience: number;
  health: number;
  maxHealth: number;
  maxPower: number;
  maxHeat: number;
  heatCooldownRate: number;
  chassisType: string;
  shooterType: string;
  performanceKey: string;
  assemblyStage: number;
}

async function state(): Promise<{ robots: RobotState[]; view: { boundRobotId: number } }> {
  return (await (await fetch(`${base}/api/state`)).json()) as { robots: RobotState[]; view: { boundRobotId: number } };
}

async function robot(id: number): Promise<RobotState> {
  const snapshot = await state();
  const found = snapshot.robots.find((item) => item.robotId === id);
  if (!found) throw new Error(`robot ${id} not found`);
  return found;
}

const results: Array<{ name: string; ok: boolean; actual: unknown; expected: unknown }> = [];
function check(name: string, actual: unknown, expected: unknown): void {
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
}

// 1) 步兵经验来源：发射 10 发 = +10
await post("/api/demo/reset", {});
await post("/api/demo/heal-all", {});
await post("/api/demo/xp", { robotId: 3, action: "shot", amount: 10 });
check("发射 10 发经验", (await robot(3)).experience, 10);

// 2) 伤害 30 点 = +120
await post("/api/demo/xp", { robotId: 3, action: "damageRobot", amount: 30 });
check("伤害 30 经验累计", (await robot(3)).experience, 130);

// 3) 1 级击毁 6 级 = +600，累计 730 → 2 级，上限 225
await post("/api/demo/xp", { robotId: 3, action: "kill", killerLevel: 1, victimLevel: 6 });
const level2 = await robot(3);
check("击毁后累计经验", level2.experience, 730);
check("击毁后等级", level2.level, 2);
check("升级后上限", level2.maxHealth, 225);
check("升级补差后血量", level2.health, 225);

// 4) 性能体系：功率优先 + 爆发优先（2 级）
await post("/api/demo/performance", { robotId: 3, chassis: "power", shooter: "burst" });
const powerBurst = await robot(3);
check("性能键", powerBurst.performanceKey, "infantry-power-burst");
check("性能切换后上限", powerBurst.maxHealth, 175);
check("性能切换后功率", powerBurst.maxPower, 65);
check("性能切换后热量", powerBurst.maxHeat, 180);
check("性能切换后冷却", powerBurst.heatCooldownRate, 7);

// 5) 再升到 3 级（累计 1130）：功率优先 3 级 = 200 血 / 70W
await post("/api/demo/xp", { robotId: 3, action: "raw", amount: 400 });
const level3 = await robot(3);
check("3 级上限", level3.maxHealth, 200);
check("3 级功率", level3.maxPower, 70);
check("3 级血量按差值补", level3.health, 200);

// 6) 重装装配：难度 1 首次 → 5 级、450 血、阶段 1
await post("/api/demo/assembly", { robotId: 1, difficulty: 1, firstTime: true });
const hero = await robot(1);
check("重装装配后等级", hero.level, 5);
check("重装装配后上限", hero.maxHealth, 450);
check("重装装配阶段", hero.assemblyStage, 1);
check("重装性能键", hero.performanceKey, "hero-assembly-1");

// 7) 哨兵不适用经验体系
const sentryResult = await post("/api/demo/xp", { robotId: 7, action: "shot", amount: 10 });
check("哨兵拒绝经验", sentryResult.ok ?? false, false);

// 8) Origin 切换机器人：clientId 变化 → 绑定机器人自动切换
const client = mqtt.connect(`mqtt://127.0.0.1:${mqttPort}`, { clientId: "4", reconnectPeriod: 0 });
await new Promise<void>((resolve, reject) => {
  client.once("connect", () => resolve());
  client.once("error", reject);
});
await new Promise((resolve) => setTimeout(resolve, 800));
check("自动绑定机器人", (await state()).view.boundRobotId, 4);
client.end(true);

let passed = 0;
for (const item of results) {
  if (item.ok) {
    passed += 1;
    console.log(`PASS ${item.name}: ${JSON.stringify(item.actual)}`);
  } else {
    console.log(`FAIL ${item.name}: 实际=${JSON.stringify(item.actual)} 期望=${JSON.stringify(item.expected)}`);
  }
}
console.log(`\n${passed}/${results.length} 项通过`);
process.exit(passed === results.length ? 0 : 1);
