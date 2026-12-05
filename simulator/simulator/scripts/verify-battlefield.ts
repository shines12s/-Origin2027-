export {};

// 战场机制端到端验证（§5.6.1 / §5.6.2）。
//
// 用法：node simulator/scripts/verify-battlefield.ts [httpPort]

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

interface ZoneState {
  controller: number;
  control: "full" | "temp" | "none";
  progress: number;
  progressTeam: number;
}

interface State {
  baseHealth: { red: number; blue: number };
  outposts: { red: { owner: number; health: number; state: string }; blue: { owner: number; health: number; state: string } };
  zones: Record<string, ZoneState>;
  baseDefense: { red: boolean; blue: boolean };
  logistics: { red: { lambda: number; supplyHealRate: number; videoResolution: number }; blue: { lambda: number } };
}

async function state(): Promise<State> {
  return (await (await fetch(`${base}/api/state`)).json()) as State;
}

const results: Array<{ name: string; ok: boolean; actual: unknown; expected: unknown }> = [];
function check(name: string, actual: unknown, expected: unknown): void {
  results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
}

// 1) 初始状态
await post("/api/demo/reset", {});
await post("/api/demo/start", {});
const initial = await state();
check("红方基地血量", initial.baseHealth.red, 10000);
check("蓝方基地血量", initial.baseHealth.blue, 10000);
check("红方前哨血量", initial.outposts.red.health, 1000);
check("初始红方前哨阵地", `${initial.zones["red_outpost"]!.controller}/${initial.zones["red_outpost"]!.control}`, "1/full");
check("初始蓝方前哨阵地", `${initial.zones["blue_outpost"]!.controller}/${initial.zones["blue_outpost"]!.control}`, "2/full");
check("初始红方基地防御", initial.baseDefense.red, true);
check("初始蓝方基地防御", initial.baseDefense.blue, true);

// 2) 基地 100% 防御：完全控制时打不掉血
await post("/api/demo/base", { side: "red", value: 500 });
check("防御下红方基地不掉血", (await state()).baseHealth.red, 10000);

// 3) 蓝方连续激活红方前哨阵地 5s → 转为蓝方临时控制，红方失去基地防御
await post("/api/demo/zone", { site: "red_outpost", team: 2, seconds: 5 });
const temp = await state();
check("红方前哨阵地转为蓝方临时控制", `${temp.zones["red_outpost"]!.controller}/${temp.zones["red_outpost"]!.control}`, "2/temp");
check("红方基地防御消失", temp.baseDefense.red, false);
check("蓝方基地防御不受影响", temp.baseDefense.blue, true);

// 4) 失去防御后可被伤害
await post("/api/demo/base", { side: "red", value: 500 });
check("红方基地掉血 500", (await state()).baseHealth.red, 9500);

// 5) 红方重新连续激活 5s → 红方完全控制，防御恢复
await post("/api/demo/zone", { site: "red_outpost", team: 1, seconds: 5 });
const full = await state();
check("红方前哨阵地恢复完全控制", `${full.zones["red_outpost"]!.controller}/${full.zones["red_outpost"]!.control}`, "1/full");
check("红方基地防御恢复", full.baseDefense.red, true);
await post("/api/demo/base", { side: "red", value: 500 });
check("防御恢复后再次免伤", (await state()).baseHealth.red, 9500);

// 6) 击毁前哨站：完全控制方变为临时控制
await post("/api/demo/outpost", { site: "red", action: "destroy", destroyer: 2 });
const destroyedState = await state();
check("前哨站被击毁", destroyedState.outposts.red.state, "destroyed");
check("拥有者降为临时控制", `${destroyedState.zones["red_outpost"]!.controller}/${destroyedState.zones["red_outpost"]!.control}`, "1/temp");
check("击毁后基地防御消失", destroyedState.baseDefense.red, false);

// 7) 蓝方连续激活 5s → 蓝方完全控制，前哨站重建为蓝方 500 血
await post("/api/demo/zone", { site: "red_outpost", team: 2, seconds: 5 });
const rebuilt = await state();
check("蓝方完全控制红方前哨阵地", `${rebuilt.zones["red_outpost"]!.controller}/${rebuilt.zones["red_outpost"]!.control}`, "2/full");
check("前哨站重建归属蓝方", rebuilt.outposts.red.owner, 2);
check("前哨站重建血量 500", rebuilt.outposts.red.health, 500);
check("前哨站恢复存活", rebuilt.outposts.red.state, "alive");

// 8) 后勤 λ：红方基地已损失 500 → λ=0.975；再扣 4500 → λ=0.75
const before = await state();
check("λ（损失 500）", Number(before.logistics.red.lambda.toFixed(3)), 0.975);
await post("/api/demo/base", { side: "red", value: 4500 });
const after = await state();
check("λ（损失 5000）", Number(after.logistics.red.lambda.toFixed(3)), 0.75);
check("补给回血 ×λ", Number(after.logistics.red.supplyHealRate.toFixed(3)), 0.75);
check("图传清晰度 ×λ²", Number(after.logistics.red.videoResolution.toFixed(4)), 0.5625);
check("蓝方 λ 不受影响", Number(after.logistics.blue.lambda.toFixed(3)), 1);

// 9) 基地阵地只有初始拥有方能完全控制（蓝方无法取得红方基地阵地）
await post("/api/demo/zone", { site: "red_base", team: 2, seconds: 5 });
const denied = await state();
check("红方基地阵地仍归红方", `${denied.zones["red_base"]!.controller}/${denied.zones["red_base"]!.control}`, "1/full");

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
