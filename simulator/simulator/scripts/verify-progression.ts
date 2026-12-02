export {}

// 量化验证：开局 1 级上限 → 比赛扣血 → 升级补差 → 复活满血（保留等级上限）。
//
// 用法：node simulator/scripts/verify-progression.ts [httpPort]

const httpPort = Number(process.argv[2] ?? 9130);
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
  health: number;
  maxHealth: number;
  maxHeat: number;
  heatCooldownRate: number;
  maxPower: number;
}

async function robots(): Promise<RobotState[]> {
  const state = (await (await fetch(`${base}/api/state`)).json()) as { robots: RobotState[] };
  return state.robots;
}

async function robot(id: number): Promise<RobotState> {
  const list = await robots();
  const found = list.find((item) => item.robotId === id);
  if (!found) throw new Error(`robot ${id} not found`);
  return found;
}

const results: Array<{ name: string; ok: boolean; actual: unknown; expected: unknown }> = [];
function check(name: string, actual: unknown, expected: unknown): void {
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
}

// 1) 开局：全员 1 级满血（按等级表上限）
await post("/api/demo/reset", {});
await post("/api/demo/heal-all", {});
const atStart = await robots();
const infantry3 = atStart.find((r) => r.robotId === 3)!;
const hero1 = atStart.find((r) => r.robotId === 1)!;
check("开局步兵 3 等级", infantry3.level, 1);
check("开局步兵 3 上限", infantry3.maxHealth, 200);
check("开局步兵 3 满血", infantry3.health, 200);
check("开局重装 1 上限", hero1.maxHealth, 400);
check("开局重装 1 满血", hero1.health, 400);
check("开局全员满血", atStart.filter((r) => r.health > 0).every((r) => r.health === r.maxHealth), true);

// 2) 比赛中扣血
await post("/api/demo/robot", { robotId: 3, action: "damage", value: 120 });
const damaged = await robot(3);
check("扣血后当前血量", damaged.health, 80);
check("扣血后等级不变", damaged.level, 1);

// 3) 升级即时生效 + 补差值（1 → 4 级，血量优先：200 → 275，差 75）
await post("/api/demo/level", { robotId: 3, level: 4, chassis: "health", shooter: "cooldown" });
const leveled = await robot(3);
check("升级后等级", leveled.level, 4);
check("升级后上限", leveled.maxHealth, 275);
check("升级补差值后血量", leveled.health, 155); // 80 + (275 - 200)
check("升级后热量上限", leveled.maxHeat, 64);
check("升级后冷却速率", leveled.heatCooldownRate, 18);
check("升级后功率", leveled.maxPower, 60);

// 4) 战斗中再掉血 → 复活：满血，上限保持升级后的等级
await post("/api/demo/robot", { robotId: 3, action: "damage", value: 9999 });
const dead = await robot(3);
check("阵亡血量", dead.health, 0);
check("阵亡后等级仍为 4", dead.level, 4);
await post("/api/demo/respawn", { robotId: 3 });
const revived = await robot(3);
check("复活满血", revived.health, 275);
check("复活后上限（死亡前等级）", revived.maxHealth, 275);
check("复活后等级", revived.level, 4);

// 5) 重新开局：回到 1 级上限满血
await post("/api/demo/start", {});
const restarted = await robot(3);
check("重新开局等级回到 1", restarted.level, 1);
check("重新开局上限回到 200", restarted.maxHealth, 200);
check("重新开局满血", restarted.health, 200);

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
