// 重装 42mm 端到端：防御减伤 → 装配解锁 → 工作台 → 安装 → 发射成功；以及时间解锁公式。
//
// 用法：node simulator/scripts/verify-hero42.ts [httpPort]

export {};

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

interface HeroState {
  robotId: number;
  health: number;
  maxHealth: number;
  modular42: { mounted: boolean; success: boolean; atWorkbench: boolean; unlockedByAssembly: boolean };
  hero42: { unlocked: boolean; unlockedBy: string; remainSec: number; defenseBuff: boolean; atWorkbench: boolean; maxBaseDiff: number; maxCpDiff: number };
}

async function hero(id = 1): Promise<HeroState> {
  const state = (await (await fetch(`${base}/api/state`)).json()) as { robots: HeroState[] };
  const found = state.robots.find((item) => item.robotId === id);
  if (!found) throw new Error("hero not found");
  return found;
}

const results: Array<{ name: string; ok: boolean; actual: unknown; expected: unknown }> = [];
function check(name: string, actual: unknown, expected: unknown): void {
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
}

// 1) 开局：50% 防御 → 100 点伤害只掉 50
await post("/api/demo/reset", {});
await post("/api/demo/start", {});
const before = await hero();
await post("/api/demo/robot", { robotId: 1, action: "damage", value: 100 });
const after = await hero();
check("开局防御增益", before.hero42.defenseBuff, true);
check("50% 防御减伤", before.health - after.health, 50);

// 2) 未解锁 + 不在工作台：安装被拒绝
const denied = await post("/api/demo/42mm", { robotId: 1, action: "install" });
check("未解锁安装被拒", denied.ok, false);

// 3) 三级装配解锁 → 工作台 → 安装 → 发射
await post("/api/demo/42mm", { robotId: 1, action: "assembly3" });
check("三级装配解锁", (await hero()).hero42.unlockedBy, "assembly");
await post("/api/demo/42mm", { robotId: 1, action: "workbench" });
check("进入工作台", (await hero()).hero42.atWorkbench, true);
await post("/api/demo/42mm", { robotId: 1, action: "install" });
check("安装到车", (await hero()).modular42.mounted, true);
check("发射前未算成功", (await hero()).modular42.success, false);
await post("/api/demo/42mm", { robotId: 1, action: "fire" });
const done = await hero();
check("发射 42mm 判定成功", done.modular42.success, true);
check("安装成功后防御失效", done.hero42.defenseBuff, false);

// 4) 时间解锁公式：红方基地被打掉 5000（M=5000），蓝方控制度 150（N=150）
await post("/api/demo/reset", {});
await post("/api/demo/start", {});
await post("/api/demo/base", { side: "red", action: "damage", value: 5000 });
await post("/api/demo/control", { controlRed: 0, controlBlue: 150 });
// 等两个 tick 让 M/N 采样
await new Promise((resolve) => setTimeout(resolve, 2200));
const snapshot = (await (await fetch(`${base}/api/state`)).json()) as { elapsedSec: number };
const tracked = await hero();
check("M 采样", tracked.hero42.maxBaseDiff, 5000);
check("N 采样", tracked.hero42.maxCpDiff, 150);
// 300 − 5000/50 − 2*150/3 = 100 秒，扣掉已进行的秒数
check("解锁所需秒数", tracked.hero42.remainSec, Math.max(0, 100 - snapshot.elapsedSec));
await post("/api/demo/elapsed", { seconds: 100 });
const timeUnlocked = await hero();
check("时间解锁", timeUnlocked.hero42.unlocked, true);
check("时间解锁方式", timeUnlocked.hero42.unlockedBy, "time");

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
