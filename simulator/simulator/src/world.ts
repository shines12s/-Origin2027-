// 模拟器的世界模型：它自己持有一份权威状态，客户端只接收它发出的报文。
//
// 规则数值按 2027 规则手册：基地 10000、前哨 1000、重建 500；
// 控制度增速按 §5.6.2：控制全部两个前哨阵地每秒 +1，控制全部两个基地阵地每秒 +3；
// 金币节奏按表 5-6：开局 800，每整分 +100，最后一分钟 +300。

import {
  CAPTURE_SECONDS,
  activateZone,
  baseDefenseActive,
  canActivateOutpostBuff,
  decayZone,
  destroyOutpostTransition,
  initialZones,
  logisticsEffect,
  logisticsLambda,
  type Team,
  type ZoneControl,
  type ZoneId,
} from "../../packages/core/src/rules/battlefield.ts";
import { clampLevel, levelFromExp } from "../../packages/core/src/rules/levels.ts";
import { heroAssemblyReward, kindOf } from "../../packages/core/src/rules/experience.ts";
import { hero42Status, heroDefenseBuff, heroUnlockSeconds, canConfirmInstall } from "../../packages/core/src/rules/hero42.ts";
import {
  heroStats,
  infantryStats,
  INFANTRY_EXP,
  type ChassisType,
  type ShooterType,
} from "../../packages/core/src/rules/levels.ts";
import {
  RUNE_STATUS,
  RUNE_ACTIVATION_WINDOW_SEC,
  LARGE_RUNE_TIMES,
  SMALL_RUNE_TIMES,
  runeKindAt,
  type RuneKind,
} from "../../packages/core/src/rules/rune.ts";
import {
  BASE_MAX_HEALTH,
  OUTPOST_MAX_HEALTH,
  OUTPOST_REBUILD_HEALTH,
} from "../../packages/core/src/model/types.ts";

function makeInitialZones(): Record<SiteId, Zone> {
  const source = initialZones();
  const out = {} as Record<SiteId, Zone>;
  for (const key of Object.keys(source) as SiteId[]) {
    const zone = source[key];
    out[key] = { controller: zone.controller, control: zone.state, progress: zone.progress, progressTeam: zone.progressTeam };
  }
  return out;
}

function toCore(zone: Zone): ZoneControl {
  return {
    controller: zone.controller,
    state: zone.control,
    progress: zone.progress ?? 0,
    progressTeam: zone.progressTeam ?? 0,
  };
}

function fromCore(zone: Zone, core: ZoneControl): void {
  zone.controller = core.controller;
  zone.control = core.state;
  zone.progress = core.progress;
  zone.progressTeam = core.progressTeam;
}

export type SiteId = "red_outpost" | "blue_outpost" | "red_base" | "blue_base";
export type ControlState = "full" | "temp" | "none";
export type BuildingState = "alive" | "destroyed" | "rebuilding";

export interface Zone {
  controller: 0 | 1 | 2;
  control: ControlState;
  /** 争夺进度 0–5 秒 */
  progress?: number;
  progressTeam?: 0 | 1 | 2;
}

export interface Building {
  siteId: SiteId;
  kind: "base" | "outpost";
  owner: 0 | 1 | 2;
  health: number;
  maxHealth: number;
  state: BuildingState;
}

export interface RobotModules {
  power_manager: number;
  rfid: number;
  light_strip: number;
  small_shooter: number;
  big_shooter: number;
  uwb: number;
  armor: number;
  video_transmission: number;
  capacitor: number;
  main_controller: number;
  modular_42mm: number;
}

export interface Economy {
  remaining: number;
  total: number;
  techLevel: number;
  encryptionLevel: number;
}

export interface SimRobot {
  robotId: number;
  team: 1 | 2;
  role: "heavy" | "infantry" | "sentry" | "dart" | "radar";
  online: boolean;
  health: number;
  maxHealth: number;
  level: number;
  experience: number;
  /** 性能体系：底盘/发射机构类型（仅步兵适用） */
  chassisType: ChassisType;
  shooterType: ShooterType;
  /** 重装装配阶段 0–3 */
  assemblyStage: number;
  /** 模块化 42mm：是否在车上、是否成功（发射过检测到的 42mm）、是否在工作台 */
  modular42: { mounted: boolean; success: boolean; atWorkbench: boolean; unlockedByAssembly: boolean };
  heat: number;
  maxHeat: number;
  heatCooldownRate: number;
  maxPower: number;
  bufferEnergy: number;
  remainingAmmo: number;
  totalFired: number;
  lastFireRate: number;
  outOfCombat: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  marked: boolean;
  respawnTotal: number;
  respawnProgress: number;
  modules: RobotModules;
}

const DEFAULT_MODULES: RobotModules = {
  power_manager: 1,
  rfid: 1,
  light_strip: 1,
  small_shooter: 1,
  big_shooter: 1,
  uwb: 1,
  armor: 1,
  video_transmission: 1,
  capacitor: 1,
  main_controller: 1,
  modular_42mm: 0,
};

export class World {
  stage = 0;
  countdownSec = 420;
  elapsedSec = 0;
  round = 1;
  totalRounds = 3;
  redScore = 0;
  blueScore = 0;
  paused = false;
  result = 255;
  endReason = 255;

  baseHealth: { red: number; blue: number } = { red: BASE_MAX_HEALTH, blue: BASE_MAX_HEALTH };
  outposts: Record<"red" | "blue", Building> = {
    red: { siteId: "red_outpost", kind: "outpost", owner: 1, health: OUTPOST_MAX_HEALTH, maxHealth: OUTPOST_MAX_HEALTH, state: "alive" },
    blue: { siteId: "blue_outpost", kind: "outpost", owner: 2, health: OUTPOST_MAX_HEALTH, maxHealth: OUTPOST_MAX_HEALTH, state: "alive" },
  };
  zones: Record<SiteId, Zone> = makeInitialZones();
  robots = new Map<number, SimRobot>();
  economy: Economy = { remaining: 800, total: 800, techLevel: 0, encryptionLevel: 1 };
  control = { red: 0, blue: 0 };
  damage = { red: 0, blue: 0 };
  mechanisms: { id: number; seconds: number }[] = [];
  sentryPosture = 3;
  /** 能量机关：小/大各自独立 */
  rune = {
    small: { status: 1 as number, used: 0, windowStart: 0, arms: 0, rings: 0, buffUntil: 0 },
    large: { status: 1 as number, used: 0, windowStart: 0, arms: 0, rings: 0, buffUntil: 0 },
  };
  performance = { shooter: 1, chassis: 1, sentryControl: 0 };
  penalty = { type: 0, seconds: 0, count: 0 };
  events: { id: number; param: string }[] = [];
  lastInput: { keyboard: number; mouseX: number; mouseY: number; buttons: number; at: number } | null = null;
  buffs: { robotId: number; type: number; level: number; maxTime: number; leftTime: number }[] = [];
  injuries: { robotId: number; total: number; kind: "small" | "large" }[] = [];
  private lastGoldMinute = -1;

  constructor() {
    this.reset();
  }

  reset(): void {
    this.stage = 0;
    this.countdownSec = 420;
    this.elapsedSec = 0;
    this.round = 1;
    this.result = 255;
    this.endReason = 255;
    this.paused = false;
    this.baseHealth = { red: BASE_MAX_HEALTH, blue: BASE_MAX_HEALTH };
    this.outposts = {
      red: { siteId: "red_outpost", kind: "outpost", owner: 1, health: OUTPOST_MAX_HEALTH, maxHealth: OUTPOST_MAX_HEALTH, state: "alive" },
      blue: { siteId: "blue_outpost", kind: "outpost", owner: 2, health: OUTPOST_MAX_HEALTH, maxHealth: OUTPOST_MAX_HEALTH, state: "alive" },
    };
    this.zones = makeInitialZones();
    this.economy = { remaining: 800, total: 800, techLevel: 0, encryptionLevel: 1 };
    this.control = { red: 0, blue: 0 };
    this.damage = { red: 0, blue: 0 };
    this.mechanisms = [];
    this.sentryPosture = 3;
    this.rune = {
      small: { status: 1, used: 0, windowStart: 0, arms: 0, rings: 0, buffUntil: 0 },
      large: { status: 1, used: 0, windowStart: 0, arms: 0, rings: 0, buffUntil: 0 },
    };
    this.performance = { shooter: 1, chassis: 1, sentryControl: 0 };
    this.penalty = { type: 0, seconds: 0, count: 0 };
    this.events = [];
    this.lastInput = null;
    this.buffs = [];
    this.injuries = [];
    this.lastGoldMinute = -1;
    this.initRobots();
  }

  private initRobots(): void {
    this.robots.clear();
    const seed: Array<[number, 1 | 2, SimRobot["role"], number, number, number, number]> = [
      // id, team, role, maxHealth, maxHeat, cooldown, maxPower
      [1, 1, "heavy", 400, 300, 100, 50],
      [3, 1, "infantry", 200, 170, 5, 60],
      [4, 1, "infantry", 200, 170, 5, 60],
      [7, 1, "sentry", 400, 260, 30, 100],
      [8, 1, "dart", 0, 0, 0, 0],
      [9, 1, "radar", 0, 0, 0, 0],
      [101, 2, "heavy", 400, 300, 100, 50],
      [103, 2, "infantry", 200, 170, 5, 60],
      [104, 2, "infantry", 200, 170, 5, 60],
      [107, 2, "sentry", 400, 260, 30, 100],
      [108, 2, "dart", 0, 0, 0, 0],
      [109, 2, "radar", 0, 0, 0, 0],
    ];
    const positions: Record<number, [number, number, number]> = {
      1: [2, 7.5, 0],
      3: [4, 5, 45],
      4: [4, 10, 135],
      7: [7, 7.5, 90],
      101: [26, 7.5, 180],
      103: [24, 5, 225],
      104: [24, 10, 315],
      107: [21, 7.5, 270],
    };
    for (const [robotId, team, role, maxHealth, maxHeat, cooldown, maxPower] of seed) {
      const pos = positions[robotId] ?? [0, 0, 0];
      this.robots.set(robotId, {
        robotId,
        team,
        role,
        online: true,
        health: maxHealth,
        maxHealth,
        level: 1,
        experience: 0,
        chassisType: "health",
        shooterType: "cooldown",
        assemblyStage: 0,
        modular42: { mounted: false, success: false, atWorkbench: false, unlockedByAssembly: false },
        heat: 0,
        maxHeat,
        heatCooldownRate: cooldown,
        maxPower,
        bufferEnergy: 60,
        remainingAmmo: role === "infantry" ? 300 : role === "sentry" ? 300 : 0,
        totalFired: 0,
        lastFireRate: 0,
        outOfCombat: true,
        x: pos[0],
        y: pos[1],
        z: 0,
        yaw: pos[2],
        marked: false,
        respawnTotal: 0,
        respawnProgress: 0,
        modules: { ...DEFAULT_MODULES },
      });
      // 开局按 1 级性能体系取值（表 5-17 / 5-18），重装按装配阶段 0（表 5-16）
      this.applyLevelStats(this.robots.get(robotId)!);
    }
  }

  /** 重装装配阶段变化后重算属性。 */
  private applyLevelStats(robot: SimRobot): void {
    const base = robot.robotId % 100;
    if (base === 1) {
      const stat = heroStats(robot.assemblyStage);
      robot.maxHealth = stat.maxHealth;
      robot.maxPower = stat.maxPower;
      robot.maxHeat = stat.maxHeat;
      robot.heatCooldownRate = stat.heatCooldownRate;
      return;
    }
    if (base === 3 || base === 4) {
      const stat = infantryStats(robot.level, robot.chassisType, robot.shooterType);
      robot.maxHealth = stat.maxHealth;
      robot.maxPower = stat.maxPower;
      robot.maxHeat = stat.maxHeat;
      robot.heatCooldownRate = stat.heatCooldownRate;
    }
  }

  /**
   * 设置等级并重算属性（表 5-15/5-17/5-18）。
   * 规则：升级后上限提升的部分立即加到当前血量。
   */
  setRobotLevel(
    robotId: number,
    level: number,
    chassis: ChassisType = "health",
    shooter: ShooterType = "cooldown"
  ): { ok: boolean; error?: string; robot?: SimRobot } {
    const robot = this.robots.get(robotId);
    if (!robot) return { ok: false, error: `机器人 ${robotId} 不存在` };
    if (robot.role === "dart" || robot.role === "radar") {
      return { ok: false, error: `机器人 ${robotId} 不参与等级体系` };
    }

    const previousMax = robot.maxHealth;
    robot.chassisType = chassis;
    robot.shooterType = shooter;
    robot.level = Math.max(1, Math.min(10, Math.round(level)));
    robot.experience = INFANTRY_EXP[robot.level - 1] ?? 0;
    this.applyLevelStats(robot);

    const gained = robot.maxHealth - previousMax;
    if (gained > 0) robot.health = Math.min(robot.maxHealth, robot.health + gained);
    robot.health = Math.min(robot.health, robot.maxHealth);
    return { ok: true, robot };
  }

  /** 重装装配阶段 0–3：影响上限血量与 42mm 发射机构。 */
  setAssemblyStage(robotId: number, stage: number): { ok: boolean; error?: string; robot?: SimRobot } {
    const robot = this.robots.get(robotId);
    if (!robot) return { ok: false, error: `机器人 ${robotId} 不存在` };
    const previousMax = robot.maxHealth;
    robot.assemblyStage = Math.max(0, Math.min(3, Math.round(stage)));
    this.applyLevelStats(robot);
    const gained = robot.maxHealth - previousMax;
    if (gained > 0) robot.health = Math.min(robot.maxHealth, robot.health + gained);
    return { ok: true, robot };
  }

  /** 装配收益状态（重装科技核心）。 */
  assembly = { goldPer10s: 0, defensePercent: 0, unlock42mm: false, completed: [] as number[], goldTimer: 0 };

  /** 本局「对方基地血量 − 己方基地血量」「对方控制度 − 己方控制度」的最高值（按方）。 */
  diffStats: Record<1 | 2, { maxBaseDiff: number; maxCpDiff: number }> = {
    1: { maxBaseDiff: 0, maxCpDiff: 0 },
    2: { maxBaseDiff: 0, maxCpDiff: 0 },
  };

  /** 最后一次经验来源（用于控制台读数）。 */
  lastXpReason = "";

  /** 重装 42mm 相关操作：workbench/assembly3/install/uninstall/fire。 */
  hero42(robotId: number, action: string): { ok: boolean; error?: string; status?: ReturnType<typeof hero42Status> } {
    const robot = this.robots.get(robotId);
    if (!robot) return { ok: false, error: `机器人 ${robotId} 不存在` };
    if (kindOf(robotId) !== "hero") return { ok: false, error: `机器人 ${robotId} 不是重装` };
    const state = robot.modular42;
    if (action === "workbench") state.atWorkbench = true;
    else if (action === "leave") state.atWorkbench = false;
    else if (action === "assembly3") {
      state.unlockedByAssembly = true;
      this.completeAssembly(robotId, 3, true);
    } else if (action === "install") {
      const status = this.hero42Status(robotId);
      if (!canConfirmInstall(status)) return { ok: false, error: "未解锁或不在工作台", status };
      state.mounted = true;
    } else if (action === "uninstall") {
      state.mounted = false;
      state.success = false;
    } else if (action === "fire") {
      if (!state.mounted) return { ok: false, error: "未安装 42mm 发射机构", status: this.hero42Status(robotId) };
      // 成功发射一发被裁判系统检测到的 42mm 弹丸 → 视为成功安装
      state.success = true;
    }
    return { ok: true, status: this.hero42Status(robotId) };
  }

  /** 某台重装的 42mm 状态（按己方视角取 M/N）。 */
  hero42Status(robotId: number): ReturnType<typeof hero42Status> {
    const robot = this.robots.get(robotId);
    const team = (robot?.team ?? 1) as 1 | 2;
    const diff = this.diffStats[team];
    return hero42Status({
      elapsedSec: this.elapsedSec,
      installed: robot?.modular42.success ?? false,
      assemblyStage3: robot?.modular42.unlockedByAssembly ?? false,
      atWorkbench: robot?.modular42.atWorkbench ?? false,
      maxBaseDiff: diff.maxBaseDiff,
      maxCpDiff: diff.maxCpDiff,
    });
  }

  /** 增加经验（只有步兵适用）。达到阈值立即升级，并按“上限差值”补血。 */
  awardExperience(robotId: number, xp: number, reason = ""): { ok: boolean; error?: string; levelBefore?: number; levelAfter?: number; exp?: number; healed?: number } {
    const robot = this.robots.get(robotId);
    if (!robot) return { ok: false, error: `机器人 ${robotId} 不存在` };
    if (kindOf(robotId) !== "infantry") return { ok: false, error: `机器人 ${robotId} 不适用经验体系` };
    const beforeLevel = robot.level;
    const beforeMax = robot.maxHealth;
    robot.experience = Math.max(0, Math.round((robot.experience + xp) * 10) / 10);
    const nextLevel = clampLevel(levelFromExp(robot.experience));
    if (nextLevel !== robot.level) {
      robot.level = nextLevel;
      this.applyLevelStats(robot);
    }
    const healed = Math.max(0, robot.maxHealth - beforeMax);
    if (healed > 0) robot.health = Math.min(robot.maxHealth, robot.health + healed);
    robot.health = Math.min(robot.health, robot.maxHealth);
    if (reason) this.lastXpReason = `${robotId}:${reason}:${xp}`;
    return { ok: true, levelBefore: beforeLevel, levelAfter: robot.level, exp: robot.experience, healed };
  }

  /** 切换步兵性能体系（底盘/发射机构），上限变化但当前血量不变。 */
  applyPerformance(robotId: number, chassis: "health" | "power", shooter: "cooldown" | "burst"): { ok: boolean; error?: string } {
    const robot = this.robots.get(robotId);
    if (!robot) return { ok: false, error: `机器人 ${robotId} 不存在` };
    if (kindOf(robotId) !== "infantry") return { ok: false, error: `机器人 ${robotId} 不适用性能体系` };
    robot.chassisType = chassis;
    robot.shooterType = shooter;
    this.applyLevelStats(robot);
    robot.health = Math.min(robot.health, robot.maxHealth);
    return { ok: true };
  }

  /** 重装完成装配：首次按表 5-12 升级/解锁，非首次只加金币。 */
  completeAssembly(robotId: number, difficulty: number, firstTime: boolean): { ok: boolean; error?: string; reward?: ReturnType<typeof heroAssemblyReward> } {
    const robot = this.robots.get(robotId);
    if (!robot) return { ok: false, error: `机器人 ${robotId} 不存在` };
    if (kindOf(robotId) !== "hero") return { ok: false, error: `机器人 ${robotId} 不是重装` };
    const reward = heroAssemblyReward(difficulty, firstTime);
    if (!reward) return { ok: false, error: `装配难度 ${difficulty} 不存在` };
    this.assembly.completed.push(Math.round(difficulty));
    this.assembly.goldPer10s += firstTime ? reward.firstGoldPer10s : reward.repeatGoldPer10s;
    if (reward.defensePercent) this.assembly.defensePercent = Math.max(this.assembly.defensePercent, reward.defensePercent);
    if (reward.unlock42mm) this.assembly.unlock42mm = true;
    if (reward.level) {
      const beforeMax = robot.maxHealth;
      robot.level = Math.max(robot.level, reward.level);
      robot.assemblyStage = Math.max(robot.assemblyStage, Math.min(3, Math.round(difficulty)));
      this.applyLevelStats(robot);
      const healed = Math.max(0, robot.maxHealth - beforeMax);
      if (healed > 0) robot.health = Math.min(robot.maxHealth, robot.health + healed);
    }
    return { ok: true, reward };
  }

  /** 新一局：所有机器人回到 1 级（血量优先 + 冷却优先）+ 满血。 */
  resetProgressionToLevelOne(): void {
    this.assembly = { goldPer10s: 0, defensePercent: 0, unlock42mm: false, completed: [], goldTimer: 0 };
    this.diffStats = { 1: { maxBaseDiff: 0, maxCpDiff: 0 }, 2: { maxBaseDiff: 0, maxCpDiff: 0 } };
    for (const robot of this.robots.values()) {
      robot.modular42 = { mounted: false, success: false, atWorkbench: false, unlockedByAssembly: false };
    }
    for (const robot of this.robots.values()) {
      if (robot.role === "dart" || robot.role === "radar") continue;
      robot.level = 1;
      robot.experience = 0;
      robot.assemblyStage = 0;
      robot.chassisType = "health";
      robot.shooterType = "cooldown";
      this.applyLevelStats(robot);
      robot.heat = 0;
    }
    this.healAllRobots();
  }

  start(): void {
    this.stage = 4;
    this.countdownSec = 420;
    this.elapsedSec = 0;
    // 新一局从 1 级开始
    this.resetProgressionToLevelOne();
    // 开赛：所有机器人恢复到上限血量，清掉热量与复活进度
    this.healAllRobots();
    // 开局金币已经给过（表 5-6 的 800），第一个整分从第 1 分钟开始算。
    this.lastGoldMinute = 0;
  }

  /** 一秒一拍：倒计时、控制度、金币节奏、热量冷却。 */
  tick(seconds = 1): void {
    if (this.stage !== 4) return;
    this.countdownSec = Math.max(0, this.countdownSec - seconds);
    this.elapsedSec += seconds;

    // 本局差值最高值（用于 42mm 解锁时间）
    this.diffStats[1].maxBaseDiff = Math.max(this.diffStats[1].maxBaseDiff, this.baseHealth.blue - this.baseHealth.red);
    this.diffStats[1].maxCpDiff = Math.max(this.diffStats[1].maxCpDiff, this.control.blue - this.control.red);
    this.diffStats[2].maxBaseDiff = Math.max(this.diffStats[2].maxBaseDiff, this.baseHealth.red - this.baseHealth.blue);
    this.diffStats[2].maxCpDiff = Math.max(this.diffStats[2].maxCpDiff, this.control.red - this.control.blue);

    // 前哨阵地争夺进度：无人激活时按原速度均匀倒退（表 5-21）
    for (const site of ["red_outpost", "blue_outpost", "red_base", "blue_base"] as SiteId[]) {
      const zone = this.zones[site];
      const coreZone = toCore(zone);
      decayZone(coreZone, seconds);
      fromCore(zone, coreZone);
    }

    this.control.red = Math.round(this.control.red + this.rateFor(1) * seconds);
    this.control.blue = Math.round(this.control.blue + this.rateFor(2) * seconds);

    // 装配收益：每 10 秒按累计金币发放（表 5-12）
    if (this.assembly.goldPer10s > 0) {
      this.assembly.goldTimer += seconds;
      while (this.assembly.goldTimer >= 10) {
        this.assembly.goldTimer -= 10;
        this.economy.remaining += this.assembly.goldPer10s;
        this.economy.total += this.assembly.goldPer10s;
      }
    }

    // 表 5-6：05:59 起每整分 +100，00:59 一次 +300。按秒推进时也要逐笔补齐。
    const minute = Math.min(6, Math.floor(this.elapsedSec / 60));
    while (this.lastGoldMinute < minute) {
      this.lastGoldMinute += 1;
      const bonus = this.lastGoldMinute === 6 ? 300 : 100;
      this.economy.remaining += bonus;
      this.economy.total += bonus;
    }

    // 增益倒计时：到点自动移除
    for (const buff of this.buffs) buff.leftTime = Math.max(0, buff.leftTime - seconds);
    this.buffs = this.buffs.filter((buff) => buff.leftTime > 0);

    for (const robot of this.robots.values()) {
      if (robot.heat > 0) robot.heat = Math.max(0, robot.heat - robot.heatCooldownRate * seconds);
      if (robot.health === 0) {
        if (robot.respawnProgress < robot.respawnTotal) {
          robot.respawnProgress += 1;
        }
        // 读条走完：按约定恢复到满血
        if (robot.respawnTotal > 0 && robot.respawnProgress >= robot.respawnTotal) {
          this.respawnRobot(robot.robotId);
        }
      }
    }

    // 能量机关：20 秒窗口未命中则回到未激活；增益结束也回到未激活
    for (const kind of ['small', 'large'] as RuneKind[]) {
      const state = this.rune[kind];
      if (state.status === RUNE_STATUS.ACTIVATING && this.elapsedSec - state.windowStart >= RUNE_ACTIVATION_WINDOW_SEC) {
        state.status = RUNE_STATUS.IDLE;
      }
      if (state.status === RUNE_STATUS.ACTIVATED && this.elapsedSec >= state.buffUntil) {
        state.status = RUNE_STATUS.IDLE;
      }
    }

    if (this.countdownSec === 0) {
      this.stage = 5;
      this.result = this.control.red >= this.control.blue ? 1 : 2;
      this.endReason = 2;
    }
  }

  /** 某方当前的控制度增速。 */
  rateFor(team: 1 | 2): number {
    const outposts = (["red_outpost", "blue_outpost"] as SiteId[]).filter(
      (site) => this.zones[site].controller === team && this.zones[site].control === "full",
    ).length;
    const bases = (["red_base", "blue_base"] as SiteId[]).filter(
      (site) => this.zones[site].controller === team && this.zones[site].control === "full",
    ).length;
    return (outposts === 2 ? 1 : 0) + (bases === 2 ? 3 : 0);
  }

  /** 己方前哨阵地是否被己方完全控制（决定基地 100% 防御）。 */
  baseDefenseFor(team: 1 | 2): boolean {
    const site: SiteId = team === 1 ? "red_outpost" : "blue_outpost";
    return baseDefenseActive(team, toCore(this.zones[site]));
  }

  /** 5.6.1 后勤系数 λ = 1 − Δ/20000 与受影响参数。 */
  logisticsFor(team: 1 | 2): ReturnType<typeof logisticsEffect> {
    const lost = BASE_MAX_HEALTH - this.baseHealth[team === 1 ? "red" : "blue"];
    return logisticsEffect(logisticsLambda(lost));
  }

  damageBase(side: "red" | "blue", amount: number): void {
    const team: 1 | 2 = side === "red" ? 1 : 2;
    // 5.6.1：己方前哨阵地被己方完全控制时，基地拥有 100% 防御增益（免疫伤害）
    const defended = this.baseDefenseFor(team);
    const effective = defended ? 0 : Math.max(0, amount);
    if (defended) {
      this.pushEvent(12, side === "red" ? "1" : "2");
    }
    this.baseHealth[side] = Math.max(0, this.baseHealth[side] - effective);
    this.damage[side === "red" ? "blue" : "red"] += effective;
    this.pushEvent(11, side === "red" ? "1" : "2");
    if (this.baseHealth[side] === 0 && this.stage === 4) {
      this.stage = 5;
      this.result = side === "red" ? 2 : 1;
      this.endReason = 1;
    }
  }

  /** 当前阶段（按比赛时间）对应的能量机关。 */
  currentRuneKind(): RuneKind {
    return runeKindAt(this.elapsedSec);
  }

  currentRune() {
    return this.rune[this.currentRuneKind()];
  }

  /** 协议只有单值状态：发布当前阶段那一个。 */
  get runeStatus(): number {
    return this.currentRune().status;
  }

  get runeArms(): number {
    return this.currentRune().arms;
  }

  get runeRings(): number {
    return this.currentRune().rings;
  }

  /**
   * 响应 RuneActivateCommand：校验阶段、机会数与状态后进入「正在激活」。
   * 规则：小能量 0/90 秒各一次，大能量 180/255/330 秒各一次，可累积。
   */
  activateRune(): { ok: boolean; reason?: string; kind: RuneKind; status: number } {
    const kind = this.currentRuneKind();
    const state = this.rune[kind];
    const times = kind === 'small' ? SMALL_RUNE_TIMES : LARGE_RUNE_TIMES;

    if (state.status === RUNE_STATUS.ACTIVATING) {
      return { ok: false, reason: '能量机关正在激活窗口内', kind, status: state.status };
    }
    if (state.status === RUNE_STATUS.ACTIVATED) {
      return { ok: false, reason: '能量机关增益进行中', kind, status: state.status };
    }
    const granted = times.filter((time) => this.elapsedSec >= time).length;
    if (granted <= state.used) {
      const next = times[state.used] ?? null;
      return {
        ok: false,
        reason: next === null ? '本阶段没有剩余机会' : `下一次机会在 ${next} 秒`,
        kind,
        status: state.status,
      };
    }

    state.used += 1;
    state.status = RUNE_STATUS.ACTIVATING;
    state.windowStart = this.elapsedSec;
    this.pushEvent(4, kind === 'small' ? '1' : '2');
    return { ok: true, kind, status: state.status };
  }

  /** 模拟命中：把正在激活的大/小能量机关判定为已激活。 */
  runeHit(arms: number, rings: number): { ok: boolean; reason?: string } {
    const kind = this.currentRuneKind();
    const state = this.rune[kind];
    if (state.status !== RUNE_STATUS.ACTIVATING) {
      return { ok: false, reason: '当前不在正在激活状态' };
    }
    state.arms = Math.max(0, Math.min(10, Math.round(arms)));
    state.rings = Math.max(0, Math.min(10, rings));
    state.status = RUNE_STATUS.ACTIVATED;
    // 表 5-23：5–10 灯臂 → 30/35/40/45/50/60 秒
    const table: Record<number, number> = { 5: 30, 6: 35, 7: 40, 8: 45, 9: 50, 10: 60 };
    const duration = kind === 'small' ? 45 : (table[state.arms] ?? 30);
    state.buffUntil = this.elapsedSec + duration;
    return { ok: true };
  }

  /** 重置能量机关状态（测试用）。 */
  resetRune(): void {
    this.rune = {
      small: { status: RUNE_STATUS.IDLE, used: 0, windowStart: 0, arms: 0, rings: 0, buffUntil: 0 },
      large: { status: RUNE_STATUS.IDLE, used: 0, windowStart: 0, arms: 0, rings: 0, buffUntil: 0 },
    };
  }

  /** 全员恢复到上限血量（开赛 / 重置）。 */
  healAllRobots(): void {
    for (const robot of this.robots.values()) {
      robot.health = robot.maxHealth;
      robot.heat = 0;
      robot.outOfCombat = false;
      robot.respawnProgress = 0;
      robot.respawnTotal = 0;
    }
  }

  /** 复活：满血、清热量、清复活进度。 */
  respawnRobot(robotId: number): { ok: boolean; error?: string; robot?: SimRobot } {
    const robot = this.robots.get(robotId);
    if (!robot) return { ok: false, error: `机器人 ${robotId} 不存在` };
    robot.health = robot.maxHealth;
    robot.heat = 0;
    robot.outOfCombat = false;
    robot.respawnProgress = 0;
    robot.respawnTotal = 0;
    return { ok: true, robot };
  }

  damageRobot(robotId: number, amount: number): void {
    const robot = this.robots.get(robotId);
    if (!robot) return;
    // §5.7.1：前 3 分钟且未成功安装 42mm 前，重装拥有 50% 防御增益（伤害减半，向上取整）
    const defended = kindOf(robotId) === "hero" && heroDefenseBuff(this.elapsedSec, robot.modular42.success);
    const effective = defended ? Math.ceil(amount / 2) : amount;
    robot.health = Math.max(0, robot.health - effective);
    this.damage[robot.team === 1 ? "blue" : "red"] += effective;
    this.injuries.push({ robotId, total: effective, kind: "small" });
    if (robot.health === 0) {
      robot.respawnTotal = 40;
      robot.respawnProgress = 0;
      this.pushEvent(1, `${robotId},0`);
    }
  }

  healRobot(robotId: number, amount: number): void {
    const robot = this.robots.get(robotId);
    if (!robot) return;
    robot.health = Math.min(robot.maxHealth, robot.health + amount);
  }

  /**
   * 击毁前哨站（5.6.2）：
   * - 拥有者完全控制时被击毁 → 该方变为临时控制；
   * - 击毁者处于临时控制 → 击毁者转为完全控制；
   * - 若转化后由另一方完全控制，前哨站重建为该方所有、500 血（5.6.1）。
   */
  destroyOutpost(site: "red" | "blue", destroyer?: 1 | 2): { rebuilt: boolean; owner?: 1 | 2 } {
    const outpost = this.outposts[site];
    const attacker: 1 | 2 = destroyer ?? (outpost.owner === 1 ? 2 : 1);
    outpost.health = 0;
    outpost.state = "destroyed";

    const zone = this.zones[outpost.siteId];
    const coreZone = toCore(zone);
    const result = destroyOutpostTransition(coreZone, attacker, outpost.owner as 1 | 2);
    fromCore(zone, coreZone);
    if (result.rebuilt && result.newOwner !== outpost.owner) {
      outpost.owner = result.newOwner;
      outpost.health = OUTPOST_REBUILD_HEALTH;
      outpost.maxHealth = OUTPOST_MAX_HEALTH;
      outpost.state = "alive";
      this.pushEvent(outpost.siteId === "red_outpost" ? 5 : 6, result.newOwner === 1 ? "2" : "4");
      return { rebuilt: true, owner: result.newOwner };
    }
    this.pushEvent(2, site === "red" ? "11" : "111");
    return { rebuilt: false };
  }

  /** 连续激活某阵地增益点（seconds 秒）。 */
  activateZoneBuff(site: SiteId, team: 1 | 2, seconds: number): {
    ok: boolean;
    error?: string;
    changed?: boolean;
    converted?: "temp" | "full";
    rebuilt?: boolean;
  } {
    const zone = this.zones[site];
    const coreZone = toCore(zone);
    const definition = site === "red_outpost" || site === "blue_outpost" ? "outpost" : "base";
    if (definition === "base" && team !== (site === "red_base" ? 1 : 2)) {
      return { ok: false, error: "基地阵地仅初始拥有方可完全控制" };
    }
    const before = zone.controller;
    const result = activateZone(coreZone, team, seconds);
    fromCore(zone, coreZone);
    if (!result.changed) return { ok: true, changed: false };

    // 前哨站被击毁后，由另一方取得完全控制 → 重建为该方所有、500 血（5.6.1）
    let rebuilt = false;
    if (definition === "outpost") {
      const side = site === "red_outpost" ? "red" : "blue";
      const outpost = this.outposts[side];
      if (outpost.state === "destroyed" && coreZone.state === "full" && coreZone.controller !== outpost.owner) {
        outpost.owner = zone.controller;
        outpost.health = OUTPOST_REBUILD_HEALTH;
        outpost.maxHealth = OUTPOST_MAX_HEALTH;
        outpost.state = "alive";
        rebuilt = true;
      }
    }
    return { ok: true, changed: true, converted: result.converted, rebuilt };
  }

  /** 阵地归属转换完成：前哨站重建为对方拥有，血量 500。 */
  rebuildOutpost(site: "red" | "blue", _legacyOwner?: 1 | 2): void {
    const outpost = this.outposts[site];
    // 规则：重建后归属切换为另一侧（不接受外部指定）
    const owner: 1 | 2 = outpost.owner === 1 ? 2 : 1;
    outpost.owner = owner;
    outpost.health = OUTPOST_REBUILD_HEALTH;
    outpost.maxHealth = OUTPOST_MAX_HEALTH;
    outpost.state = "alive";
    this.zones[outpost.siteId] = { controller: owner, control: "full" };
    this.pushEvent(outpost.siteId === "red_outpost" ? 5 : 6, owner === 1 ? "2" : "4");
  }

  /** 直接设置双方控制度点数（2027 协议 total_CP_* 是 uint32 整数）。 */
  setControlPoints(red: number, blue: number): void {
    this.control.red = Math.max(0, Math.round(red));
    this.control.blue = Math.max(0, Math.round(blue));
  }

  setZoneControl(site: SiteId, controller: 0 | 1 | 2, control: ControlState): void {
    this.zones[site] = { controller, control, progress: 0, progressTeam: 0 };
  }

  setPosition(robotId: number, x: number, y: number, yaw = 0): void {
    const robot = this.robots.get(robotId);
    if (!robot) return;
    robot.x = x;
    robot.y = y;
    robot.yaw = yaw;
  }

  setMarked(robotId: number, marked: boolean): void {
    const robot = this.robots.get(robotId);
    if (robot) robot.marked = marked;
  }

  setModule(robotId: number, key: keyof RobotModules, value: number): void {
    const robot = this.robots.get(robotId);
    if (robot) robot.modules[key] = value;
  }

  setEconomy(patch: Partial<Economy>): void {
    this.economy = { ...this.economy, ...patch };
  }

  setPenalty(type: number, seconds: number, count: number): void {
    this.penalty = { type, seconds, count };
  }

  addBuff(robotId: number, type: number, level: number, maxTime: number): void {
    this.buffs = this.buffs.filter((b) => !(b.robotId === robotId && b.type === type));
    this.buffs.push({ robotId, type, level, maxTime, leftTime: maxTime });
  }

  consumeInjuries(): { robotId: number; total: number; kind: "small" | "large" }[] {
    const out = this.injuries;
    this.injuries = [];
    return out;
  }

  pushEvent(id: number, param: string): void {
    this.events.push({ id, param });
    if (this.events.length > 64) this.events.shift();
  }

  consumeEvents(): { id: number; param: string }[] {
    const out = this.events;
    this.events = [];
    return out;
  }
}
