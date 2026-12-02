// 命令行终端：把协议契约层接到真实 MQTT 上，用文本界面显示操作手需要的状态。
//
// 它证明的是「数据链路能跑通」：模拟器发 → broker → 本进程解码 → 归一化 → 渲染。
// 浏览器界面（React/QML）以后只替换渲染这一段，协议与状态层不动。
//
// 用法：
//   node apps/demo/src/main.ts --port 3333            持续渲染
//   node apps/demo/src/main.ts --port 3333 --once 8   跑 8 秒后打印一次快照并退出

import mqtt from "mqtt";

import { DOWNLINK_TOPICS } from "../../packages/core/src/protocol/topics.ts";
import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";
import { TerminalStore } from "../../packages/core/src/state/store.ts";
import {
  buildingRows,
  controlPanel,
  matchClock,
  recentEvents,
  robotRows,
  statusBar,
} from "../../packages/core/src/selectors.ts";

function argOf(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  if (index === -1) return fallback;
  return process.argv[index + 1] ?? fallback;
}

const port = Number(argOf("--port", "3333"));
const onceSeconds = Number(argOf("--once", "0"));

const store = new TerminalStore({ allyTeam: 1, boundRobotId: 3, codec: createNodeCodec() });

function bar(percent: number, width = 20): string {
  const filled = Math.round(percent * width);
  return "#".repeat(filled) + "-".repeat(width - filled);
}

function render(): void {
  const state = store.state;
  const head = statusBar(state);
  const lines: string[] = [];

  lines.push(`阶段 ${head.phase}  ${matchClock(state.match.countdownSec)}  局 ${head.round}  比分 ${head.scoreRed}:${head.scoreBlue}  结果 ${head.result}`);
  const sinceLast = state.link.lastMessageAt === 0 ? -1 : Date.now() - state.link.lastMessageAt;
  const linkText = state.link.connected ? "在线" : sinceLast >= 0 && sinceLast < 3000 ? "收包中" : "离线";
  lines.push(`链路 ${linkText}  末条 ${state.link.lastTopic || "-"}  过期 ${store.staleTopics().join(",") || "无"}`);
  lines.push("");
  lines.push("建筑");
  for (const row of buildingRows(state)) {
    lines.push(`  ${row.label.padEnd(6)} 归属 ${row.owner}  ${String(row.health).padStart(5)}/${String(row.maxHealth).padStart(5)} ${bar(row.percent)} ${row.control} ${row.state}`);
  }
  lines.push("");
  lines.push("阵容");
  for (const row of robotRows(state, Date.now())) {
    const tag = row.hasTelemetry ? (row.stale ? "过期" : row.online ? "在线" : "离线") : "无遥测";
    lines.push(`  ${row.label.padEnd(8)} L${row.level} ${String(row.health).padStart(4)}/${String(row.maxHealth).padStart(4)} ${bar(row.percent, 12)} 弹 ${String(row.ammo).padStart(3)} ${tag}`);
  }
  const control = controlPanel(state);
  lines.push("");
  lines.push(`控制度 己方 ${control.allyCP} 对方 ${control.enemyCP} 差 ${control.diff} 增速 ${control.rate}/秒 前哨 ${control.allyOutposts}/2 基地 ${control.allyBases}/2 λ ${control.lambda.toFixed(3)}`);
  lines.push("");
  lines.push("事件");
  for (const event of recentEvents(state, 5)) {
    lines.push(`  [${event.id}] ${event.text} ${event.param}`);
  }
  lines.push("");
  lines.push(`经济 ${state.economy.remaining}  科技等级 ${state.economy.techLevel}  加密等级 ${state.economy.encryptionLevel}`);
  console.log(lines.join("\n"));
  console.log("-".repeat(72));
}

const client = mqtt.connect(`mqtt://127.0.0.1:${port}`, {
  clientId: "3",
  reconnectPeriod: 1000,
  connectTimeout: 5000,
});

const topics = [...DOWNLINK_TOPICS];

client.on("connect", () => {
  store.setConnected(true);
  client.subscribe(topics, { qos: 1 }, (err) => {
    if (err) throw err;
    console.log(`[demo] 已订阅 ${topics.length} 条 topic`);
  });
});

client.on("close", () => store.setConnected(false));
client.on("error", (err) => {
  console.log(`[demo] 连接错误: ${err.message}`);
});

client.on("message", (topic, payload) => {
  try {
    store.applyBytes(topic, new Uint8Array(payload));
  } catch (err) {
    console.log(`[demo] ${topic} 处理失败: ${(err as Error).message}`);
  }
});

if (onceSeconds > 0) {
  setTimeout(() => {
    console.log("[demo] 最终快照");
    render();
    client.end(true);
    process.exit(0);
  }, onceSeconds * 1000);
} else {
  setInterval(render, 1000);
  process.on("SIGINT", () => {
    client.end(true);
    process.exit(0);
  });
}
