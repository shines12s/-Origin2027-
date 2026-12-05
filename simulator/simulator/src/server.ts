// 模拟器服务端：MQTT Broker + 世界模型 + Web 控制台 + 客户端数据桥。
//
// 端口分配与参考项目一致：
//   9130  Web 控制台与 HTTP API
//   3333  MQTT Broker（官方地址 192.168.12.1:3333 的本机替代）
//   3334  UDP 图传（由 video.ts 负责，默认关闭）
//
// 数据流：
//   World → Publisher → Broker ─┬→ 真实 MQTT 客户端（Tauri/Node 版客户端）
//                               └→ 观察者 → WebSocket → 浏览器客户端
//   浏览器客户端 → WebSocket → Broker → 本文件的上行处理 → 回包

import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import mqtt from "mqtt";
import { WebSocket, WebSocketServer } from "ws";

import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";
import { INFANTRY_XP, damageXp, dartXp, killXp, splitXp, kindOf, type DartTarget } from "../../packages/core/src/rules/experience.ts";
import { profileFor } from "../../packages/core/src/rules/performance.ts";
import { fromBase64, toBase64 } from "../../packages/core/src/transport/base64.ts";
import {
  PROTOCOL_VERSION,
  WS_PATH,
  type ClientToServer,
  type ServerToClient,
} from "../../packages/core/src/transport/wsProtocol.ts";
import { startBroker, type BrokerHandle } from "./broker.ts";
import { VideoSender, type VideoSource, type VideoSourceKind } from "./video.ts";
import { loadConfig, type SimulatorConfig } from "./config.ts";
import { Publisher } from "./publisher.ts";
import { World, type ControlState, type RobotModules, type SiteId } from "./world.ts";
import { Metrics, videoResolutionFor } from "./metrics.ts";
import { metaOf } from "../../packages/core/src/protocol/topics.ts";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..", "..");
const publicDir = resolve(here, "..", "public");
const clientDist = resolve(projectRoot, "..", "origin-2027", "dist");
const mediaDir = resolve(projectRoot, "simulator", "media");

const config: SimulatorConfig = loadConfig();
const codec = createNodeCodec();

const world = new World();
const metrics = new Metrics();
const videoSender = new VideoSender({ host: "127.0.0.1", port: 3334 });

/** 客户端连上/重连时：按 clientId（= Origin 当前机器人 ID）自动切换绑定机器人。 */
function onBrokerClient(clientId: string): void {
  if (clientId === "rm2027-simulator-observer") return;
  const numericId = Number(clientId);
  if (Number.isFinite(numericId) && numericId > 0 && world.robots.has(numericId) && numericId !== boundRobotId) {
    boundRobotId = numericId;
    publisher.setBoundRobotId(numericId);
    log("Origin 当前机器人 → " + numericId + "，绑定机器人切换为 " + numericId);
    publisher.robotStaticStatus();
    publisher.robotDynamicStatus();
    publisher.globalUnitStatus();
  }
  publisher.sendBoundStatic();
  setTimeout(() => publisher.sendBoundStatic(), 150);
  setTimeout(() => publisher.sendBoundStatic(), 400);
}
const VIDEO_SOURCE_FILE = resolve(mediaDir, ".video-source.json");

/** 记住上次选的图传来源，重启后自动恢复。 */
function restoreVideoSource(): void {
  try {
    if (!existsSync(VIDEO_SOURCE_FILE)) return;
    const saved = JSON.parse(readFileSync(VIDEO_SOURCE_FILE, "utf8")) as { kind?: string; value?: string; fps?: number; bitrateKbps?: number };
    if (!saved.kind || !["test", "file", "screen"].includes(saved.kind)) return;
    const applied = videoSender.setSource({ kind: saved.kind as "test" | "file" | "screen", value: saved.value });
    if (applied.ok) {
      if (saved.fps) videoSender.setFps(saved.fps);
      if (saved.bitrateKbps) videoSender.setBitrate(saved.bitrateKbps);
      log(`图传来源已恢复：${videoSender.describeSource()}`);
    }
  } catch {
    /* 忽略损坏的缓存 */
  }
}

function saveVideoSource(): void {
  try {
    const source = videoSender.currentSource();
    writeFileSync(VIDEO_SOURCE_FILE, JSON.stringify({ kind: source.kind, value: source.value, fps: 30, bitrateKbps: 4000 }), "utf8");
  } catch {
    /* 忽略写失败 */
  }
}
let allyTeam: 1 | 2 = config.protocol.allyTeam;
const originPerf: {
  latest: Record<string, unknown>;
  history: number[];
} = { latest: {}, history: [] };

let boundRobotId = config.protocol.boundRobotId;

const logs: string[] = [];
const sseClients = new Set<ServerResponse>();

function log(line: string): void {
  const stamped = `[${new Date().toISOString().slice(11, 19)}] ${line}`;
  logs.push(stamped);
  if (logs.length > 300) logs.shift();
  console.log(stamped);
  for (const res of sseClients) {
    res.write(`data: ${JSON.stringify(stamped)}\n\n`);
  }
}

let broker: BrokerHandle;
let publisher: Publisher;

function makePublisher(): Publisher {
  return new Publisher(world, (topic, payload) => {
    metrics.recordDownlink(topic, payload.length);
    broker.publish(topic, payload);
  }, {
    allyTeam,
    boundRobotId,
  });
}

// ---------------------------------------------------------------------------
// 消息目录（消息编辑器）与循环发送
// ---------------------------------------------------------------------------
interface FieldDesc {
  id: number;
  type: string;
  rule?: string;
  typeName?: string;
}

const protoJson = JSON.parse(
  readFileSync(resolve(projectRoot, "packages/core/generated/mqtt-proto.json"), "utf8"),
) as { nested: Record<string, { nested?: Record<string, { fields?: Record<string, FieldDesc> }> }> };

export interface CatalogField {
  name: string;
  id: number;
  type: string;
  repeated: boolean;
  typeName: string | null;
}

export interface CatalogMessage {
  name: string;
  direction: string;
  hz: number;
  triggered: boolean;
  fields: CatalogField[];
}

/** 己方基地掉血 → λ = 1 − Δ/20000 → 图传按 λ² 缩放。 */
function lambdaForVideo(): number {
  const allySide = allyTeam === 1 ? "red" : "blue";
  const damage = Math.max(0, 10000 - world.baseHealth[allySide]);
  return Math.max(0.15, 1 - damage / 20000);
}

function syncVideoProfile(force = false): void {
  const target = videoResolutionFor(lambdaForVideo());
  metrics.video.lambda = target.lambda;
  metrics.video.targetWidth = target.width;
  metrics.video.targetHeight = target.height;
  metrics.video.running = videoSender.running();
  metrics.video.source = videoSender.describeSource();
  metrics.video.fps = 30;

  metrics.video.sentFrames = videoSender.stats.frames;
  metrics.video.sentPackets = videoSender.stats.packets;
  metrics.video.sentBytes = videoSender.stats.bytes;
  const current = videoSender.currentSize();
  metrics.video.actualWidth = current.width;
  metrics.video.actualHeight = current.height;
  if (!metrics.video.running) return;

  const changed = Math.abs(current.width - target.width) / target.width > 0.08;
  if (!force && !changed) return;

  const result = videoSender.restart(target.width, target.height);
  metrics.video.restarts += 1;
  metrics.video.lastError = result.ok ? "" : (result.error ?? "未知错误");
  if (result.ok) {
    metrics.video.actualWidth = target.width;
    metrics.video.actualHeight = target.height;
    log(`图传按 λ² 缩放为 ${target.width}×${target.height}（λ=${target.lambda.toFixed(3)}）`);
  } else {
    log(`图传缩放失败: ${metrics.video.lastError}`);
  }
}

function protocolCatalog(): CatalogMessage[] {
  const messages: CatalogMessage[] = [];
  for (const [pkgName, pkg] of Object.entries(protoJson.nested)) {
    for (const [name, def] of Object.entries(pkg.nested ?? {})) {
      const meta = metaOf(name);
      const fields = Object.entries(def.fields ?? {})
        .map(([fieldName, desc]) => ({
          name: fieldName,
          id: desc.id,
          type: desc.type,
          repeated: desc.rule === "repeated",
          typeName: desc.typeName ? (desc.typeName.split(".").pop() ?? null) : null,
        }))
        .sort((a, b) => a.id - b.id);
      messages.push({
        name,
        direction: meta?.direction ?? (pkgName.includes("up") ? "up" : "down"),
        hz: meta?.hz ?? 0,
        triggered: meta?.triggered ?? false,
        fields,
      });
    }
  }
  messages.sort((a, b) => a.name.localeCompare(b.name));
  return messages;
}

interface ScheduleJob {
  topic: string;
  payload: Record<string, unknown>;
  intervalMs: number;
  sent: number;
  timer: NodeJS.Timeout;
}

const schedules = new Map<string, ScheduleJob>();

/** 每个机器人一条等级序列定时器。 */
const levelSequences = new Map<number, NodeJS.Timeout>();

function scheduleList(): Array<{ topic: string; intervalMs: number; sent: number }> {
  return [...schedules.values()].map(({ topic, intervalMs, sent }) => ({ topic, intervalMs, sent }));
}

function stopSchedule(topic: string): boolean {
  const job = schedules.get(topic);
  if (!job) return false;
  clearInterval(job.timer);
  schedules.delete(topic);
  return true;
}

function stopAllSchedules(): number {
  const count = schedules.size;
  for (const topic of [...schedules.keys()]) stopSchedule(topic);
  return count;
}

// ---------------------------------------------------------------------------
// WebSocket 桥：把 broker 上的报文原样转给浏览器，把浏览器的上行原样转给 broker
// ---------------------------------------------------------------------------
const sockets = new Set<WebSocket>();

function broadcast(message: ServerToClient): void {
  const text = JSON.stringify(message);
  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) ws.send(text);
  }
}

// ---------------------------------------------------------------------------
// 上行指令处理：把客户端的控制指令落到世界模型，并按协议回包
// ---------------------------------------------------------------------------
function handleUplink(topic: string, payload: Uint8Array): void {
  metrics.recordUplink(topic, payload.length);

  let decoded: Record<string, unknown>;
  try {
    decoded = codec.decode(topic, payload);
  } catch (err) {
    log(`上行 ${topic} 解码失败: ${(err as Error).message}`);
    return;
  }

  switch (topic) {
    case "SentryCtrlCommand": {
      const commandId = Number(decoded["command_id"] ?? 0);
      const postureByCommand: Record<number, number> = {
        7: 1,
        8: 2,
        9: 3,
        10: 4,
        11: 5,
        12: 6,
      };
      const posture = postureByCommand[commandId];
      if (posture !== undefined) world.sentryPosture = posture;
      if (commandId === 5) {
        const sentry = world.robots.get(allyTeam === 1 ? 7 : 107);
        if (sentry) {
          sentry.health = sentry.maxHealth;
          sentry.respawnProgress = 0;
        }
      }
      publish("SentryCtrlResult", { command_id: commandId, result_code: 0 });
      log(`哨兵指令 ${commandId} 已执行`);
      break;
    }
    case "DartCommand": {
      const targetId = Number(decoded["target_id"] ?? 0);
      const open = decoded["open"] === true;
      publish("DartSelectTargetStatusSync", { target_id: targetId, open: open ? 2 : 0 });
      if (open && decoded["launch_confirm"] === true) {
        const sites: Record<number, "red" | "blue"> = { 1: "red", 2: "blue", 3: "blue", 4: "blue", 5: "blue", 6: "red" };
        const site = sites[targetId] ?? (allyTeam === 1 ? "blue" : "red");
        if (targetId === 1 || targetId === 6) world.destroyOutpost(site);
        else world.damageBase(site, 200);
        world.pushEvent(9, `${allyTeam},${targetId}`);
        log(`飞镖发射 target=${targetId}`);
      }
      break;
    }
    case "CommonCommand": {
      const cmdType = Number(decoded["cmd_type"] ?? 0);
      const param = Number(decoded["param"] ?? 0);
      if (cmdType === 1 || cmdType === 2) {
        const cost = cmdType === 1 ? param / 10 : param;
        world.economy.remaining = Math.max(0, world.economy.remaining - cost);
        const robot = world.robots.get(boundRobotId);
        if (robot) robot.remainingAmmo += param;
        log(`兑换发弹量 type=${cmdType} 数量=${param} 花费=${cost}`);
      } else if (cmdType === 3 || cmdType === 4) {
        const robot = world.robots.get(boundRobotId);
        if (robot) {
          robot.health = robot.maxHealth;
          robot.respawnProgress = 0;
        }
        log(`复活指令 type=${cmdType}`);
      } else {
        log(`通用指令 type=${cmdType} param=${param}`);
      }
      break;
    }
    case "AssemblyCommand": {
      const operation = Number(decoded["operation"] ?? 0);
      if (operation === 1) {
        world.economy.techLevel = Math.min(4, world.economy.techLevel + 1);
        world.pushEvent(15, "0");
      }
      log(`装配指令 operation=${operation} difficulty=${decoded["difficulty"]}`);
      break;
    }
    case "RobotPerformanceSelectionCommand": {
      world.performance = {
        shooter: Number(decoded["shooter"] ?? 1),
        chassis: Number(decoded["chassis"] ?? 1),
        sentryControl: Number(decoded["sentry_control"] ?? 0),
      };
      log(`性能体系选择 ${JSON.stringify(world.performance)}`);
      break;
    }
    case "RuneActivateCommand": {
      if (Number(decoded["activate"] ?? 0) === 1) {
        const result = world.activateRune();
        if (result.ok) {
          log(`能量机关启动：${result.kind === "small" ? "小" : "大"}能量，进入 20 秒窗口`);
        } else {
          log(`能量机关启动被拒绝：${result.reason ?? "未知"}（${result.kind}）`);
        }
        publisher.runeStatus();
      }
      break;
    }
    case "MapClickCmd": {
      publish("MapClickInfo", decoded);
      break;
    }
    case "KeyboardMouseControl": {
      handleKeyboardMouse(decoded);
      break;
    }
    case "CustomControl": {
      const raw = (decoded["data"] as Uint8Array | number[] | undefined) ?? new Uint8Array(0);
      customEchoData = Uint8Array.from(raw as Uint8Array);
      customEchoUntil = Date.now() + 3000;
      break;
    }
    default:
      log(`未处理的上行 ${topic}`);
  }
}

/**
 * 键鼠闭环：把客户端下发的 75Hz 输入落到绑定机器人上。
 * 只有 W/S/A/D 参与平移，鼠标横向控制朝向，左键开火消耗弹量与热量。
 */
function handleKeyboardMouse(input: Record<string, unknown>): void {
  const robot = world.robots.get(boundRobotId);
  if (!robot || robot.health === 0) return;

  const keyboard = Number(input["keyboard_value"] ?? 0) >>> 0;
  const mouseX = Number(input["mouse_x"] ?? 0);
  const mouseY = Number(input["mouse_y"] ?? 0);
  const buttons =
    (input["left_button_down"] === true ? 1 : 0) |
    (input["right_button_down"] === true ? 2 : 0) |
    (input["mid_button_down"] === true ? 4 : 0);

  const fast = (keyboard & (1 << 4)) !== 0;
  const speed = (fast ? 12 : 6) * 0.0133;
  const yaw = (robot.yaw * Math.PI) / 180;
  let fx = 0;
  let fy = 0;
  if (keyboard & 1) { fx += Math.cos(yaw); fy += Math.sin(yaw); }
  if (keyboard & 2) { fx -= Math.cos(yaw); fy -= Math.sin(yaw); }
  if (keyboard & 4) { fx += Math.sin(yaw); fy -= Math.cos(yaw); }
  if (keyboard & 8) { fx -= Math.sin(yaw); fy += Math.cos(yaw); }

  const length = Math.hypot(fx, fy);
  if (length > 0) {
    robot.x = Math.max(0, Math.min(28, robot.x + (fx / length) * speed));
    robot.y = Math.max(0, Math.min(15, robot.y + (fy / length) * speed));
  }
  robot.yaw = (((robot.yaw + mouseX * 0.05) % 360) + 360) % 360;

  if (buttons & 1 && robot.remainingAmmo > 0 && robot.heat < robot.maxHeat) {
    robot.remainingAmmo -= 1;
    robot.heat = Math.min(robot.maxHeat, robot.heat + 10);
    robot.totalFired += 1;
    robot.outOfCombat = false;
  }

  robot.bufferEnergy = Math.max(0, Math.round(60 - robot.totalFired * 0.05));
  world.lastInput = { keyboard, mouseX, mouseY, buttons, at: Date.now() };
}

function publish(topic: string, payload: Record<string, unknown>): void {
  broker.publish(topic, codec.encode(topic, payload));
}

// ---------------------------------------------------------------------------
// HTTP：静态页面 + 控制 API
// ---------------------------------------------------------------------------
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".proto": "text/plain; charset=utf-8",
};

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...CORS_HEADERS });
  res.end(text);
}

function serveFile(res: ServerResponse, path: string): void {
  if (!existsSync(path) || !statSync(path).isFile()) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("404");
    return;
  }
  res.writeHead(200, { "content-type": MIME[extname(path)] ?? "application/octet-stream" });
  createReadStream(path).pipe(res);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function worldSnapshot(): Record<string, unknown> {
  return {
    stage: world.stage,
    countdownSec: world.countdownSec,
    elapsedSec: world.elapsedSec,
    baseHealth: world.baseHealth,
    outposts: {
      red: world.outposts.red,
      blue: world.outposts.blue,
    },
    zones: Object.fromEntries(
      Object.entries(world.zones).map(([key, value]) => [
        key,
        {
          controller: value.controller,
          control: value.control,
          progress: value.progress ?? 0,
          progressTeam: value.progressTeam ?? 0,
        },
      ])
    ),
    baseDefense: { red: world.baseDefenseFor(1), blue: world.baseDefenseFor(2) },
    logistics: { red: world.logisticsFor(1), blue: world.logisticsFor(2) },
    control: world.control,
    economy: world.economy,
    sentryPosture: world.sentryPosture,
    rune: { status: world.runeStatus, arms: world.runeArms, rings: world.runeRings },
    performance: world.performance,
    penalty: world.penalty,
    robots: [...world.robots.values()].map((r) => ({
      robotId: r.robotId,
      team: r.team,
      role: r.role,
      level: r.level,
      experience: r.experience,
      chassisType: r.chassisType,
      shooterType: r.shooterType,
      assemblyStage: r.assemblyStage,
      modular42: r.modular42,
      hero42: kindOf(r.robotId) === "hero" ? world.hero42Status(r.robotId) : undefined,
      performanceKey: profileFor(r.robotId, { level: r.level, chassis: r.chassisType, shooter: r.shooterType, assemblyStage: r.assemblyStage }).key,
      health: r.health,
      maxHealth: r.maxHealth,
      maxHeat: r.maxHeat,
      heatCooldownRate: r.heatCooldownRate,
      maxPower: r.maxPower,
      ammo: r.remainingAmmo,
      x: r.x,
      y: r.y,
      yaw: r.yaw,
      online: r.online,
      marked: r.marked,
    })),
    view: { allyTeam, boundRobotId },
    lastInput: world.lastInput,
    video: { running: videoSender.running() },
  };
}

async function handleApi(pathname: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }
  if (pathname === "/api/state") {
    sendJson(res, 200, worldSnapshot());
    return;
  }
  if (pathname === "/api/logs") {
    sendJson(res, 200, logs.slice(-120));
    return;
  }
  if (pathname === "/api/logs/clear" && req.method === "POST") {
    logs.length = 0;
    sendJson(res, 200, { ok: true });
    return;
  }
  if (pathname === "/api/clients") {
    sendJson(res, 200, { websocket: sockets.size, mqtt: broker.clients() });
    return;
  }
  if (pathname === "/api/origin/perf") {
    if (req.method === "POST") {
      const body = await readBody(req);
      const score = Math.max(0, Math.min(100, Number(body["score"] ?? 0)));
      const fps = Math.max(0, Number(body["fps"] ?? 0));
      const lagMs = Math.max(0, Number(body["lagMs"] ?? 0));
      const level = Math.max(0, Math.min(3, Number(body["level"] ?? 0)));
      originPerf.latest = {
        at: Date.now(),
        fps: Math.round(fps * 10) / 10,
        lagMs: Math.round(lagMs),
        longTasks: Math.max(0, Number(body["longTasks"] ?? 0)),
        score,
        level,
        statusText: String(body["statusText"] ?? ""),
        lastAction: String(body["lastAction"] ?? ""),
        autoRepair: Boolean(body["autoRepair"] ?? true),
        videoStride: Math.max(1, Number(body["videoStride"] ?? 1)),
        mqttBudget: Math.max(1, Number(body["mqttBudget"] ?? 32)),
      };
      originPerf.history.push(score);
      if (originPerf.history.length > 120) originPerf.history.shift();
      sendJson(res, 200, { ok: true });
      return;
    }
    sendJson(res, 200, { ok: true, latest: originPerf.latest, history: originPerf.history });
    return;
  }

  if (pathname === "/api/metrics") {
    metrics.setBrokerClients(broker.clients().length);
    syncVideoProfile();
    sendJson(res, 200, metrics.snapshot());
    return;
  }
  if (pathname === "/api/metrics/reset" && req.method === "POST") {
    metrics.reset();
    log("量化指标已清零");
    sendJson(res, 200, { ok: true });
    return;
  }
  if (pathname === "/api/diagnose") {
    metrics.setBrokerClients(broker.clients().length);
    syncVideoProfile();
    sendJson(res, 200, { checks: metrics.diagnose() });
    return;
  }
  if (pathname === "/api/protocol") {
    sendJson(res, 200, { protocol: PROTOCOL_VERSION, messages: protocolCatalog() });
    return;
  }
  if (pathname === "/api/config") {
    sendJson(res, 200, {
      mqtt: config.mqtt,
      web: config.web,
      protocol: config.protocol,
      udpPort: 3334,
      configPath: process.env.SIMULATOR_CONFIG ?? "config.yaml",
      schedules: scheduleList(),
      video: videoSender.running(),
    });
    return;
  }
  if (pathname === "/api/broker/clients") {
    sendJson(res, 200, { clients: broker.clients() });
    return;
  }
  if (pathname === "/api/broker/restart" && req.method === "POST") {
    await broker.close();
    broker = await startBroker(config.mqtt.host, config.mqtt.port, onBrokerClient);
    publisher = makePublisher();
    publisher.snapshotAll();
    log("Broker 已重启");
    sendJson(res, 200, { ok: true, clients: broker.clients() });
    return;
  }
  if (pathname === "/api/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify("[SSE] 日志流已连接")}\n\n`);
    sseClients.add(res);
    req.on("close", () => {
      sseClients.delete(res);
    });
    return;
  }
  if (pathname === "/api/mqtt/publish" && req.method === "POST") {
    const body = await readBody(req);
    const topic = String(body["topic"] ?? "");
    const payload = (body["payload"] ?? {}) as Record<string, unknown>;
    try {
      publisher.raw(topic, payload);
      log(`注入 ${topic}`);
      sendJson(res, 200, { ok: true, topic, bytes: publisher.encode(topic, payload).length });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: (err as Error).message });
    }
    return;
  }
  if (pathname === "/api/mqtt/schedule/start" && req.method === "POST") {
    const body = await readBody(req);
    const topic = String(body["topic"] ?? "");
    const payload = (body["payload"] ?? {}) as Record<string, unknown>;
    const intervalMs = Math.max(20, Math.min(5000, Number(body["intervalMs"] ?? 200)));
    try {
      publisher.encode(topic, payload);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: (err as Error).message });
      return;
    }
    stopSchedule(topic);
    const timer = setInterval(() => {
      const job = schedules.get(topic);
      if (!job) return;
      try {
        publisher.raw(topic, payload);
        job.sent += 1;
      } catch (err) {
        stopSchedule(topic);
        log(`循环发送 ${topic} 失败: ${(err as Error).message}`);
      }
    }, intervalMs);
    schedules.set(topic, { topic, payload, intervalMs, sent: 0, timer });
    log(`循环发送 ${topic} @ ${Math.round(1000 / intervalMs)}Hz`);
    sendJson(res, 200, { ok: true, topic, intervalMs });
    return;
  }
  if (pathname === "/api/mqtt/schedule/stop" && req.method === "POST") {
    const body = await readBody(req);
    const topic = String(body["topic"] ?? "");
    const stopped = stopSchedule(topic);
    sendJson(res, 200, { ok: stopped, topic });
    return;
  }
  if (pathname === "/api/mqtt/schedule/stop-all" && req.method === "POST") {
    const count = stopAllSchedules();
    log(`停止全部循环发送（${count} 条）`);
    sendJson(res, 200, { ok: true, stopped: count });
    return;
  }
  if (pathname === "/api/video/sources") {
    const files = existsSync(mediaDir)
      ? readdirSync(mediaDir)
          .filter((name) => /\.(mp4|mkv|mov|avi|ts|h265|hevc|jpg|jpeg|png|bmp)$/i.test(name))
          .sort()
      : [];
    sendJson(res, 200, {
      mediaDir,
      files,
      kinds: ["test", "file", "screen"],
      current: videoSender.currentSource(),
      running: videoSender.running(),
    });
    return;
  }
  if (pathname === "/api/video/source" && req.method === "POST") {
    const body = await readBody(req);
    const kind = String(body["kind"] ?? "test") as VideoSourceKind;
    if (!["test", "file", "screen"].includes(kind)) {
      sendJson(res, 400, { ok: false, error: `不支持的来源: ${kind}` });
      return;
    }
    const value = body["value"] === undefined ? undefined : String(body["value"]);
    const source: VideoSource = { kind, value: kind === "test" ? undefined : value };
    const result = videoSender.setSource(source);
    if (result.ok) {
      metrics.video.source = videoSender.describeSource();
      log(`图传来源切换为 ${videoSender.describeSource()}`);
    } else {
      log(`图传来源切换失败: ${result.error ?? "未知"}`);
    }
    sendJson(res, result.ok ? 200 : 400, { ...result, source: videoSender.currentSource() });
    return;
  }
  if (pathname === "/api/video/start" && req.method === "POST") {
    const body = await readBody(req);
    const kind = body["kind"] ? (String(body["kind"]) as VideoSourceKind) : undefined;
    if (kind && ["test", "file", "screen"].includes(kind)) {
      const value = body["value"] === undefined ? undefined : String(body["value"]);
      const applied = videoSender.setSource({ kind, value: kind === "test" ? undefined : value });
      if (!applied.ok) {
        sendJson(res, 400, applied);
        return;
      }
    }
    if (body["fps"]) videoSender.setFps(Number(body["fps"]));
    if (body["bitrateKbps"]) videoSender.setBitrate(Number(body["bitrateKbps"]));
    const result = videoSender.start();
    if (result.ok) saveVideoSource();
    metrics.video.source = videoSender.describeSource();
    // 不要在这里强制重启：start() 已经拉起 ffmpeg，force 会立刻杀掉它
    syncVideoProfile(false);
    sendJson(res, 200, { ...result, source: videoSender.currentSource() });
    return;
  }
  if (pathname === "/api/video/stop" && req.method === "POST") {
    videoSender.stop();
    sendJson(res, 200, { ok: true });
    return;
  }
  if (!pathname.startsWith("/api/demo/")) {
    sendJson(res, 404, { error: "unknown api" });
    return;
  }

  const body = await readBody(req);
  switch (pathname) {
    case "/api/demo/reset":
      world.reset();
      publisher.snapshotAll();
      log("比赛重置");
      break;
    case "/api/demo/start":
      world.start();
      publisher.snapshotAll();
      if (videoSender.currentSource().kind !== "test") {
        videoSender.start();
        log("进入比赛中（图传沿用当前来源）");
      } else {
        log("进入比赛中（图传来源为测试图案，未自动推送）");
      }
      break;
    case "/api/demo/pause":
      world.paused = Boolean(body["paused"] ?? !world.paused);
      publisher.gameStatus();
      break;
    case "/api/demo/zone": {
      const site = String(body["site"] ?? "red_outpost") as "red_outpost" | "blue_outpost" | "red_base" | "blue_base";
      const team = (Number(body["team"] ?? 1) === 2 ? 2 : 1) as 1 | 2;
      const seconds = Math.max(0.1, Number(body["seconds"] ?? 5));
      const result = world.activateZoneBuff(site, team, seconds);
      if (!result.ok) {
        sendJson(res, 400, { ok: false, error: result.error });
        return;
      }
      const zone = world.zones[site];
      log(
        `阵地 ${site}：${team === 1 ? "红方" : "蓝方"}激活 ${seconds}s → ` +
          `controller=${zone.controller} state=${zone.control} progress=${(zone.progress ?? 0).toFixed(1)}` +
          (result.rebuilt ? "，前哨站重建 500 血" : "")
      );
      publisher.globalUnitStatus();
      publisher.event();
      break;
    }
    case "/api/demo/base": {
      const side = (body["side"] === "blue" ? "blue" : "red") as "red" | "blue";
      const value = Number(body["value"] ?? 0);
      if (body["action"] === "set") world.baseHealth[side] = Math.max(0, Math.min(10000, value));
      else world.damageBase(side, value);
      publisher.globalUnitStatus();
      publisher.event();
      break;
    }
    case "/api/demo/outpost": {
      const site = (body["site"] === "blue" ? "blue" : "red") as "red" | "blue";
      const owner = (Number(body["owner"] ?? 1) === 2 ? 2 : 1) as 1 | 2;
      if (body["action"] === "destroy") {
        const destroyer = Number(body["destroyer"] ?? 0);
        const result = world.destroyOutpost(site, destroyer === 1 || destroyer === 2 ? destroyer : undefined);
        log(
          `${site === "red" ? "红方" : "蓝方"}前哨站被击毁（破坏方 ${destroyer === 2 ? "蓝方" : "红方"}）：` +
            `阵地 controller=${world.zones[world.outposts[site].siteId].controller} ` +
            `state=${world.zones[world.outposts[site].siteId].control}，` +
            (result.rebuilt ? `重建为 ${result.owner === 1 ? "红方" : "蓝方"} 所有，500 血` : "未重建")
        );
      }
      else if (body["action"] === "rebuild") {
        // 5.6.1：只有当前哨阵地由另一方完全控制时，才重建为该方所有（500 血）
        const outpost = world.outposts[site];
        const zone = world.zones[outpost.siteId];
        if (zone.control === "full" && zone.controller !== outpost.owner && zone.controller !== 0) {
          world.rebuildOutpost(site);
          log(`${site === "red" ? "红方" : "蓝方"}前哨重建为 ${world.outposts[site].owner === 1 ? "红方" : "蓝方"} 所有，500 血`);
        } else {
          sendJson(res, 400, { ok: false, error: "需先由另一方完全控制该前哨阵地" });
          return;
        }
      }
      else if (body["action"] === "health") {
        world.outposts[site].health = Math.max(0, Math.min(1000, Number(body["value"] ?? 0)));
      }
      publisher.globalUnitStatus();
      publisher.event();
      break;
    }
    case "/api/demo/robot": {
      const robotId = Number(body["robotId"] ?? boundRobotId);
      const value = Number(body["value"] ?? 0);
      const action = String(body["action"] ?? "damage");
      if (action === "fire") {
        const robot = world.robots.get(robotId);
        if (robot) {
          const shots = Math.max(1, Math.round(value || 1));
          robot.remainingAmmo = Math.max(0, robot.remainingAmmo - shots);
          world.awardExperience(robotId, shots * INFANTRY_XP.perShot, "fire");
        }
      } else if (action === "damage") world.damageRobot(robotId, value);
      else if (action === "heal") world.healRobot(robotId, value);
      else if (action === "online") {
        const robot = world.robots.get(robotId);
        if (robot) robot.online = Boolean(body["online"] ?? true);
      } else if (action === "level") {
        world.setRobotLevel(robotId, value);
      } else if (action === "assembly") {
        world.setAssemblyStage(robotId, value);
      } else if (action === "ammo") {
        const robot = world.robots.get(robotId);
        if (robot) robot.remainingAmmo = Math.max(0, value);
      } else if (action === "heat") {
        const robot = world.robots.get(robotId);
        if (robot) robot.heat = Math.max(0, value);
      } else if (action === "module") {
        const key = String(body["key"] ?? "armor") as keyof RobotModules;
        world.setModule(robotId, key, value);
      }
      publisher.globalUnitStatus();
      publisher.robotStaticStatus();
      publisher.event();
      break;
    }
    case "/api/demo/position": {
      const robotId = Number(body["robotId"] ?? boundRobotId);
      world.setPosition(robotId, Number(body["x"] ?? 0), Number(body["y"] ?? 0), Number(body["yaw"] ?? 0));
      publisher.robotStaticStatus();
      publisher.radar();
      break;
    }
    case "/api/demo/respawn": {
      const all = body["all"] === true;
      if (all) {
        world.healAllRobots();
        log("全员复活：按各自当前等级回满血");
      } else {
        const robotId = Number(body["robotId"] ?? boundRobotId);
        const result = world.respawnRobot(robotId);
        if (!result.ok) {
          sendJson(res, 400, { ok: false, error: result.error });
          return;
        }
        log(`机器人 ${robotId} 复活：等级 ${result.robot?.level}，上限 ${result.robot?.maxHealth}，回满 ${result.robot?.health}`);
      }
      publisher.robotStaticStatus();
      publisher.robotDynamicStatus();
      publisher.globalUnitStatus();
      break;
    }
    case "/api/demo/heal-all": {
      world.healAllRobots();
      log("全员恢复到上限血量");
      publisher.robotStaticStatus();
      publisher.robotDynamicStatus();
      publisher.globalUnitStatus();
      break;
    }
    case "/api/demo/42mm": {
      const robotId = Number(body["robotId"] ?? boundRobotId);
      const action = String(body["action"] ?? "status");
      if (action === "status") {
        sendJson(res, 200, { ok: true, status: world.hero42Status(robotId) });
        return;
      }
      const result = world.hero42(robotId, action);
      if (!result.ok) {
        sendJson(res, 400, { ok: false, error: result.error, status: result.status });
        return;
      }
      log("重装 42mm：" + action + " → " + JSON.stringify(result.status));
      if (action === "fire") {
        publisher.raw("Event", { event_id: 0, param: "42mm:installed:" + robotId });
      }
      publisher.robotStaticStatus();
      publisher.robotDynamicStatus();
      publisher.globalUnitStatus();
      publisher.hero42Event();
      break;
    }
    case "/api/demo/xp": {
      const robotId = Number(body["robotId"] ?? boundRobotId);
      const action = String(body["action"] ?? "shot");
      const amount = Number(body["amount"] ?? 0);
      let xp = 0;
      let reason = action;
      if (action === "shot") xp = amount * INFANTRY_XP.perShot;
      else if (action === "damageRobot") xp = damageXp("robot", amount);
      else if (action === "damageOutpost") xp = damageXp("outpost", amount);
      else if (action === "damageBase") xp = damageXp("base", amount);
      else if (action === "kill") xp = killXp(Number(body["killerLevel"] ?? 1), Number(body["victimLevel"] ?? 1));
      else if (action === "terrain") xp = INFANTRY_XP.terrainFirst;
      else if (action === "runeLarge") xp = splitXp(INFANTRY_XP.runeLargeSplit, Math.max(1, Number(body["aliveInfantry"] ?? 2)));
      else if (action === "dart") xp = dartXp(String(body["target"] ?? "baseFixed") as DartTarget, Math.max(1, Number(body["aliveInfantry"] ?? 2)));
      else if (action === "raw") xp = amount;
      const result = world.awardExperience(robotId, xp, reason);
      if (!result.ok) {
        sendJson(res, 400, { ok: false, error: result.error });
        return;
      }
      log("经验 +" + xp + "（" + reason + "）→ 机器人 " + robotId + "：等级 " + result.levelBefore + "→" + result.levelAfter + "，经验 " + result.exp + "，补血 +" + result.healed);
      publisher.robotStaticStatus();
      publisher.robotDynamicStatus();
      publisher.globalUnitStatus();
      break;
    }
    case "/api/demo/performance": {
      const robotId = Number(body["robotId"] ?? boundRobotId);
      const chassis = body["chassis"] === "power" ? "power" : "health";
      const shooter = body["shooter"] === "burst" ? "burst" : "cooldown";
      const result = world.applyPerformance(robotId, chassis, shooter);
      if (!result.ok) {
        sendJson(res, 400, { ok: false, error: result.error });
        return;
      }
      const profile = profileFor(robotId, { level: world.robots.get(robotId)?.level, chassis, shooter });
      log("性能体系 → " + profile.label + "：血量上限 " + profile.maxHealth + "，功率 " + profile.maxPower + "，热量 " + profile.maxHeat + "，冷却 " + profile.heatCooldownRate + "/s");
      publisher.robotStaticStatus();
      publisher.globalUnitStatus();
      break;
    }
    case "/api/demo/assembly": {
      const action = String(body["action"] ?? "success");
      if (action === "fail") {
        const difficulty = Number(body["difficulty"] ?? 1);
        const robotId = Number(body["robotId"] ?? boundRobotId);
        log("重装装配失败：机器人 " + robotId + " 难度 " + difficulty);
        publisher.raw("Event", { event_id: 0, param: "assembly:fail:" + difficulty + ":" + robotId });
        break;
      }

      const robotId = Number(body["robotId"] ?? boundRobotId);
      const difficulty = Number(body["difficulty"] ?? 1);
      const firstTime = body["firstTime"] !== false;
      const result = world.completeAssembly(robotId, difficulty, firstTime);
      if (!result.ok) {
        sendJson(res, 400, { ok: false, error: result.error });
        return;
      }
      const reward = result.reward!;
      log("重装装配难度 " + difficulty + "（" + (firstTime ? "首次" : "非首次") + "）：等级 → " + world.robots.get(robotId)?.level + "，金币 +" + (firstTime ? reward.firstGoldPer10s : reward.repeatGoldPer10s) + "/10s" + (reward.defensePercent ? "，防御 +" + reward.defensePercent + "%" : "") + (reward.unlock42mm ? "，解锁 42mm" : ""));
      publisher.raw("Event", { event_id: 0, param: "assembly:ok:" + difficulty + ":" + robotId });
      publisher.robotStaticStatus();
      publisher.globalLogisticsStatus();
      publisher.globalUnitStatus();
      break;
    }
    case "/api/demo/level": {
      const robotId = Number(body["robotId"] ?? boundRobotId);
      const level = Number(body["level"] ?? 1);
      const chassis = body["chassis"] === "power" ? "power" : "health";
      const shooter = body["shooter"] === "burst" ? "burst" : "cooldown";
      const before = world.robots.get(robotId);
      const beforeLevel = before?.level ?? 0;
      const beforeMax = before?.maxHealth ?? 0;
      const beforeHealth = before?.health ?? 0;
      const result = world.setRobotLevel(robotId, level, chassis, shooter);
      if (result.ok && before) {
        const afterMax = before.maxHealth;
        const gained = Math.round(before.health - beforeHealth);
        log(`等级变化 ${beforeLevel}→${before.level} 级：上限 ${beforeMax}→${afterMax}，补血 +${gained}，当前 ${before.health}/${afterMax}`);
      }
      if (!result.ok) {
        sendJson(res, 400, { ok: false, error: result.error });
        return;
      }
      publisher.robotStaticStatus();
      log(`机器人 ${robotId} 等级设为 ${result.robot?.level}（${chassis}/${shooter}）`);
      break;
    }
    case "/api/demo/level-sequence": {
      const robotId = Number(body["robotId"] ?? boundRobotId);
      const from = Math.max(1, Math.min(10, Number(body["from"] ?? 1)));
      const to = Math.max(1, Math.min(10, Number(body["to"] ?? 10)));
      const stepMs = Math.max(100, Math.min(5000, Number(body["stepMs"] ?? 800)));
      const chassis = body["chassis"] === "power" ? "power" : "health";
      const shooter = body["shooter"] === "burst" ? "burst" : "cooldown";
      const action = String(body["action"] ?? "start");

      if (action === "stop") {
        const timer = levelSequences.get(robotId);
        if (timer) clearInterval(timer);
        levelSequences.delete(robotId);
        log(`机器人 ${robotId} 等级序列已停止`);
        break;
      }

      const existing = levelSequences.get(robotId);
      if (existing) clearInterval(existing);

      const direction = to >= from ? 1 : -1;
      let current = from;
      world.setRobotLevel(robotId, current, chassis, shooter);
      publisher.robotStaticStatus();
      log(`机器人 ${robotId} 等级序列 ${from} → ${to}，每 ${stepMs}ms 一级`);

      const timer = setInterval(() => {
        if (current === to) {
          clearInterval(timer);
          levelSequences.delete(robotId);
          log(`机器人 ${robotId} 等级序列结束于 ${current} 级`);
          return;
        }
        current += direction;
        world.setRobotLevel(robotId, current, chassis, shooter);
        publisher.robotStaticStatus();
      }, stepMs);
      levelSequences.set(robotId, timer);
      break;
    }
    case "/api/demo/control": {
      const zones = (body["zones"] ?? {}) as Record<string, { controller?: number; control?: string }>;
      for (const [site, value] of Object.entries(zones)) {
        if (!["red_outpost", "blue_outpost", "red_base", "blue_base"].includes(site)) continue;
        world.setZoneControl(
          site as SiteId,
          (Number(value.controller ?? 0) === 2 ? 2 : 1) as 1 | 2,
          (value.control === "temp" ? "temp" : "full") as ControlState,
        );
      }
      if (body["reset"] === true) world.control = { red: 0, blue: 0 };
      if (body["controlRed"] !== undefined || body["controlBlue"] !== undefined) {
        world.setControlPoints(
          Number(body["controlRed"] ?? world.control.red),
          Number(body["controlBlue"] ?? world.control.blue),
        );
        log(`控制度设为 红 ${world.control.red} / 蓝 ${world.control.blue}`);
      }
      publisher.globalUnitStatus();
      break;
    }
    case "/api/demo/economy": {
      world.setEconomy({
        remaining: Number(body["remaining"] ?? world.economy.remaining),
        total: Number(body["total"] ?? world.economy.total),
        techLevel: Number(body["techLevel"] ?? world.economy.techLevel),
        encryptionLevel: Number(body["encryptionLevel"] ?? world.economy.encryptionLevel),
      });
      publisher.globalLogisticsStatus();
      break;
    }
    case "/api/demo/sentry": {
      world.sentryPosture = Number(body["posture"] ?? 3);
      publisher.globalLogisticsStatus();
      break;
    }
    case "/api/demo/rune": {
      const action = String(body["action"] ?? "activate");
      if (action === "activate") {
        const result = world.activateRune();
        if (!result.ok) {
          sendJson(res, 400, { ok: false, error: result.reason, state: worldSnapshot() });
          return;
        }
        log(`能量机关启动（控制台）：${result.kind}`);
      } else if (action === "hit") {
        const hit = world.runeHit(Number(body["arms"] ?? 10), Number(body["rings"] ?? 9));
        if (!hit.ok) {
          sendJson(res, 400, { ok: false, error: hit.reason, state: worldSnapshot() });
          return;
        }
        log("能量机关命中：已激活");
      } else if (action === "reset") {
        world.resetRune();
        log("能量机关已重置");
      }
      publisher.runeStatus();
      break;
    }
    case "/api/demo/elapsed": {
      world.elapsedSec = Math.max(0, Math.min(420, Number(body["seconds"] ?? world.elapsedSec)));
      world.countdownSec = Math.max(0, 420 - world.elapsedSec);
      log(`比赛时间跳到 ${world.elapsedSec}s`);
      publisher.gameStatus();
      publisher.runeStatus();
      break;
    }
    case "/api/demo/video": {
      const action = String(body["action"] ?? "start");
      if (action === "start") {
        const result = videoSender.start();
        log(result.ok ? "图传启动" : `图传启动失败: ${result.error}`);
        if (!result.ok) {
          sendJson(res, 200, { ok: false, error: result.error, state: worldSnapshot() });
          return;
        }
      } else {
        videoSender.stop();
        log("图传停止");
      }
      break;
    }
    case "/api/demo/buff": {
      const robotId = Number(body["robotId"] ?? boundRobotId);
      if (body["action"] === "clear") {
        world.buffs = world.buffs.filter((buff) => buff.robotId !== robotId);
        log(`清除机器人 ${robotId} 的增益`);
      } else {
        world.addBuff(robotId, Number(body["type"] ?? 1), Number(body["level"] ?? 50), Number(body["maxTime"] ?? 30));
        log(`机器人 ${robotId} 获得增益 type=${body["type"] ?? 1} level=${body["level"] ?? 50}`);
      }
      publisher.buffStatus();
      publisher.globalLogisticsStatus();
      break;
    }
    case "/api/demo/penalty": {
      world.setPenalty(Number(body["type"] ?? 1), Number(body["seconds"] ?? 5), Number(body["count"] ?? 1));
      publisher.robotDynamicStatus();
      break;
    }
    case "/api/demo/mark": {
      world.setMarked(Number(body["robotId"] ?? 0), Boolean(body["marked"] ?? true));
      publisher.radar();
      break;
    }
    case "/api/demo/event": {
      world.pushEvent(Number(body["id"] ?? 11), String(body["param"] ?? ""));
      publisher.event();
      break;
    }
    case "/api/demo/view": {
      const team = Number(body["allyTeam"] ?? allyTeam);
      if (team === 1 || team === 2) allyTeam = team;
      const robotId = Number(body["boundRobotId"] ?? boundRobotId);
      if (robotId > 0) boundRobotId = robotId;
      publisher = new Publisher(world, (topic, payload) => broker.publish(topic, payload), {
        allyTeam,
        boundRobotId,
      });
      publisher.snapshotAll();
      broadcast({ type: "hello", allyTeam, boundRobotId, protocolVersion: PROTOCOL_VERSION });
      log(`切换视角 ally=${allyTeam} robot=${boundRobotId}`);
      break;
    }
    default:
      sendJson(res, 404, { error: "unknown demo api" });
      return;
  }
  sendJson(res, 200, { ok: true, state: worldSnapshot() });
}

const httpServer = createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "127.0.0.1"}`);
  const pathname = url.pathname;

  if (pathname.startsWith("/api/")) {
    void handleApi(pathname, req, res).catch((err: unknown) => {
      log(`API ${pathname} 失败: ${(err as Error).message}`);
      sendJson(res, 500, { error: (err as Error).message });
    });
    return;
  }

  if (pathname === "/" || pathname === "/index.html") {
    serveFile(res, join(publicDir, "index.html"));
    return;
  }
  if (pathname === "/client" || pathname === "/client/") {
    serveFile(res, join(clientDist, "index.html"));
    return;
  }
  if (pathname.startsWith("/client/")) {
    const rel = normalize(pathname.slice("/client/".length)).replace(/^(\.\.[/\\])+/, "");
    serveFile(res, join(clientDist, rel));
    return;
  }
  const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  serveFile(res, join(publicDir, safe));
});

const wss = new WebSocketServer({ server: httpServer, path: WS_PATH });

wss.on("connection", (socket) => {
  sockets.add(socket);
  const hello: ServerToClient = {
    type: "hello",
    allyTeam,
    boundRobotId,
    protocolVersion: PROTOCOL_VERSION,
  };
  socket.send(JSON.stringify(hello));
  log(`浏览器客户端接入，当前 ${sockets.size} 个`);

  socket.on("message", (data) => {
    let message: ClientToServer;
    try {
      message = JSON.parse(String(data)) as ClientToServer;
    } catch {
      return;
    }
    if (message.type === "pub") {
      if (!codec.has(message.topic)) {
        socket.send(JSON.stringify({ type: "error", message: `未知 topic ${message.topic}` }));
        return;
      }
      broker.publish(message.topic, fromBase64(message.payload));
      log(`上行 ${message.topic} 来自浏览器`);
    }
  });

  socket.on("close", () => {
    sockets.delete(socket);
    log(`浏览器客户端断开，当前 ${sockets.size} 个`);
  });
});

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------
broker = await startBroker(config.mqtt.host, config.mqtt.port, onBrokerClient);
publisher = makePublisher();
log(`MQTT Broker 监听 ${config.mqtt.host}:${config.mqtt.port}`);

const observer = mqtt.connect(`mqtt://${config.mqtt.host}:${config.mqtt.port}`, {
  clientId: "rm2027-simulator-observer",
  reconnectPeriod: 1000,
});

observer.on("connect", () => {
  observer.subscribe("#", { qos: 1 }, (err) => {
    if (err) log(`观察者订阅失败: ${err.message}`);
    else log("观察者已订阅全部 topic");
  });
});

observer.on("message", (topic, payload) => {
  broadcast({ type: "msg", topic, payload: toBase64(new Uint8Array(payload)) });
  const uplinkTopics = new Set([
    "KeyboardMouseControl",
    "CustomControl",
    "MapClickCmd",
    "AssemblyCommand",
    "RobotPerformanceSelectionCommand",
    "CommonCommand",
    "RuneActivateCommand",
    "DartCommand",
    "SentryCtrlCommand",
  ]);
  if (uplinkTopics.has(topic)) handleUplink(topic, new Uint8Array(payload));
});

let customEchoUntil = 0;
let customEchoData = new Uint8Array(0);

const timers: NodeJS.Timeout[] = [
  setInterval(() => {
    if (Date.now() < customEchoUntil) publisher.customByteBlock(customEchoData);
  }, 20),
  setInterval(() => publisher.gameStatus(), 200),
  setInterval(() => publisher.robotDynamicStatus(), 100),
  setInterval(() => {
    publisher.globalUnitStatus();
    publisher.globalLogisticsStatus();
    publisher.robotStaticStatus();
    publisher.slowStatus();
    publisher.radar();
    publisher.injury();
    publisher.idleTopics();
    publisher.battleControlEvent();
    publisher.selfRobotEvent();
    publisher.hero42Event();
    publisher.event();
  }, 1000),
  setInterval(() => world.tick(1), 1000),
];

restoreVideoSource();

if (config.demo.autoStart) {
  world.start();
  publisher.snapshotAll();
  log("demo.auto_start 已开启，直接进入比赛中");
}

httpServer.listen(config.web.port, config.web.host, () => {
  log(`控制台 http://${config.web.host}:${config.web.port}/`);
  log(`客户端（需先构建） http://${config.web.host}:${config.web.port}/client/`);
});

function shutdown(): void {
  for (const timer of timers) clearInterval(timer);
  observer.end(true);
  void broker.close();
  httpServer.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
