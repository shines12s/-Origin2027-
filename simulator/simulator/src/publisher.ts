// 报文生成与发送：把 World 的权威状态翻译成官方 32 条里实际会下发的 23 条。
//
// 视角约定：终端固定在某一方（默认红方），绑定一台机器人。
// 官方字段里「己方/对方」是相对口径，R/B 前哨与两个基地字段是绝对口径，
// 这里的换算全部集中在本文件，客户端不需要再判断阵营。

import type { Codec } from "../../packages/core/src/protocol/codec.ts";
import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";
import type { SiteId, World } from "./world.ts";

type Publish = (topic: string, payload: Uint8Array) => void;

export interface PublisherOptions {
  /** 1 红方，2 蓝方。 */
  allyTeam: 1 | 2;
  /** 终端绑定的机器人：RobotDynamicStatus 与 RobotModuleStatus 用它归属。 */
  boundRobotId: number;
}

export class Publisher {
  private readonly codec: Codec;
  private readonly world: World;
  private readonly publish: Publish;
  private readonly allyTeam: 1 | 2;
  private readonly enemyTeam: 1 | 2;
  private boundRobotId: number;

  constructor(world: World, publish: Publish, options: PublisherOptions) {
    this.world = world;
    this.publish = publish;
    this.codec = createNodeCodec();
    this.allyTeam = options.allyTeam;
    this.enemyTeam = options.allyTeam === 1 ? 2 : 1;
    this.boundRobotId = options.boundRobotId;
  }

  setBoundRobotId(robotId: number): void {
    this.boundRobotId = robotId;
  }

  private send(topic: string, payload: Record<string, unknown>): void {
    this.publish(topic, this.codec.encode(topic, payload));
  }

  /** 1Hz：把己方重装的 42mm 状态发给客户端（Event 扩展）。 */
  hero42Event(): void {
    const heroId = this.allyTeam === 1 ? 1 : 101;
    if (this.world.robots.get(heroId)?.role !== "heavy") return;
    const status = this.world.hero42Status(heroId);
    const param = [
      "hero42",
      heroId,
      status.unlocked ? 1 : 0,
      status.installed ? 1 : 0,
      status.remainSec,
      status.defenseBuff ? 1 : 0,
      status.atWorkbench ? 1 : 0,
      status.maxBaseDiff,
      status.maxCpDiff,
      status.unlockedBy,
    ].join(":");
    this.send("Event", { event_id: 0, param });
  }

  /** 1Hz：告诉客户端「本机是哪台」（协议没有该字段，用 Event 参数扩展）。 */
  selfRobotEvent(): void {
    this.send("Event", { event_id: 0, param: `self:${this.boundRobotId}` });
  }

  /** 只发绑定机器人的静态状态（新客户端连接时用）。 */
  sendBoundStatic(): void {
    const robot = this.world.robots.get(this.boundRobotId);
    if (!robot) return;
    this.send("RobotStaticStatus", {
      connection_state: robot.online ? 1 : 0,
      field_state: 0,
      alive_state: robot.health > 0 ? 1 : 2,
      robot_id: robot.robotId,
      robot_type: 1,
      performance_system_shooter: this.world.performance.shooter,
      performance_system_chassis: this.world.performance.chassis,
      level: robot.level,
      max_health: robot.maxHealth,
      max_heat: robot.maxHeat,
      heat_cooldown_rate: robot.heatCooldownRate,
      max_power: robot.maxPower,
      max_buffer_energy: 60,
      max_chassis_energy: 0,
    });
  }

  /** 触发式：把当前增益列表立即推给客户端。 */
  buffStatus(): void {
    for (const buff of this.world.buffs) {
      this.send("Buff", {
        robot_id: buff.robotId,
        buff_type: buff.type,
        buff_level: buff.level,
        buff_max_time: buff.maxTime,
        buff_left_time: buff.leftTime,
      });
    }
  }

  /** 1Hz：没有事件时也要有报文，保证下行频率可采样。 */
  idleTopics(): void {
    if (this.world.buffs.length === 0) {
      this.send("Buff", {
        robot_id: 0,
        buff_type: 0,
        buff_level: 0,
        buff_max_time: 0,
        buff_left_time: 0,
      });
    }
    this.send("RobotInjuryStat", {
      total_damage: 0,
      collision_damage: 0,
      small_projectile_damage: 0,
      large_projectile_damage: 0,
      dart_splash_damage: 0,
      module_offline_damage: 0,
      offline_damage: 0,
      penalty_damage: 0,
      server_kill_damage: 0,
      killer_id: 0,
    });
    this.send("DartSelectTargetStatusSync", { target_id: 0, open: 0 });
  }

  /** 50Hz：自定义字节块回传（客户端启用自定义数据后才有）。 */
  customByteBlock(data: Uint8Array): void {
    this.send("CustomByteBlock", { data: Array.from(data) });
  }

  /** 能量机关状态（触发式立即发送，不等 1Hz 慢状态）。 */
  runeStatus(): void {
    this.send("RuneStatusSync", {
      rune_status: this.world.runeStatus,
      activated_arms: this.world.runeArms,
      average_rings: this.world.runeRings,
    });
  }

  /** 任意报文下发：消息编辑器与循环发送使用。 */
  raw(topic: string, payload: Record<string, unknown>): void {
    this.send(topic, payload);
  }

  /** 只做编码校验，不发送；供接口先验证字段。 */
  encode(topic: string, payload: Record<string, unknown>): Uint8Array {
    return this.codec.encode(topic, payload);
  }

  /** 5Hz */
  gameStatus(): void {
    const w = this.world;
    this.send("GameStatus", {
      current_round: w.round,
      total_rounds: w.totalRounds,
      red_score: w.redScore,
      blue_score: w.blueScore,
      current_stage: w.stage,
      stage_countdown_sec: w.countdownSec,
      stage_elapsed_sec: w.elapsedSec,
      is_paused: w.paused,
      game_result: w.stage === 5 ? w.result : 255,
      end_reason: w.stage === 5 ? w.endReason : 255,
    });
  }

  /** 己方机器人在 8 槽里的顺序：己方 1/3/4/7 后对方 1/3/4/7。 */
  private healthOrder(): number[] {
    const ally = this.allyTeam === 1 ? [1, 3, 4, 7] : [101, 103, 104, 107];
    const enemy = this.allyTeam === 1 ? [101, 103, 104, 107] : [1, 3, 4, 7];
    return [...ally, ...enemy];
  }

  private allyIds(): number[] {
    return this.allyTeam === 1 ? [1, 3, 4, 7] : [101, 103, 104, 107];
  }

  /** 1Hz */
  globalUnitStatus(): void {
    const w = this.world;
    const allyBase = this.allyTeam === 1 ? w.baseHealth.red : w.baseHealth.blue;
    const enemyBase = this.allyTeam === 1 ? w.baseHealth.blue : w.baseHealth.red;
    const health = this.healthOrder().map((id) => w.robots.get(id)?.health ?? 0);
    const allyShots = this.allyIds().map((id) => w.robots.get(id)?.remainingAmmo ?? 0);

    this.send("GlobalUnitStatus", {
      base_health: allyBase,
      base_status: allyBase === 0 ? 2 : 0,
      base_shield: this.allyBaseCode(),
      outpost_R_health: w.outposts.red.health,
      outpost_R_status: this.outpostControlCode("red_outpost"),
      enemy_base_health: enemyBase,
      enemy_base_status: enemyBase === 0 ? 2 : 0,
      enemy_base_shield: this.enemyBaseCode(),
      outpost_B_health: w.outposts.blue.health,
      outpost_B_status: this.outpostControlCode("blue_outpost"),
      robot_health: health,
      robot_bullets: allyShots,
      total_damage_ally: this.allyTeam === 1 ? w.damage.red : w.damage.blue,
      total_damage_enemy: this.allyTeam === 1 ? w.damage.blue : w.damage.red,
      total_CP_ally: Math.round(this.allyTeam === 1 ? w.control.red : w.control.blue),
      total_CP_enemy: Math.round(this.allyTeam === 1 ? w.control.blue : w.control.red),
    });
  }

  /** 己方基地阵地字段：1 己方完全控制，2 被对方临时控制。 */
  private allyBaseCode(): number {
    const site: SiteId = this.allyTeam === 1 ? "red_base" : "blue_base";
    return this.world.zones[site].controller === this.allyTeam ? 1 : 2;
  }

  /** 对方基地阵地字段口径相反：1 被对方完全控制，2 被己方临时控制。 */
  private enemyBaseCode(): number {
    const site: SiteId = this.allyTeam === 1 ? "blue_base" : "red_base";
    return this.world.zones[site].controller === this.enemyTeam ? 1 : 2;
  }

  /** 前哨阵地控制四档：1 己方完全，2 己方临时，3 对方临时，4 对方完全。 */
  private outpostControlCode(site: SiteId): number {
    const zone = this.world.zones[site];
    const owner = site === "red_outpost" ? this.world.outposts.red.owner : this.world.outposts.blue.owner;
    const controller = zone.control === "none" ? owner : zone.controller;
    if (controller === this.allyTeam) return zone.control === "temp" ? 2 : 1;
    return zone.control === "temp" ? 3 : 4;
  }

  /** 1Hz */
  globalLogisticsStatus(): void {
    const e = this.world.economy;
    this.send("GlobalLogisticsStatus", {
      remaining_economy: e.remaining,
      total_economy_obtained: e.total,
      tech_level: e.techLevel,
      encryption_level: e.encryptionLevel,
    });
    this.send("GlobalSpecialMechanism", {
      mechanism_id: this.world.mechanisms.map((m) => m.id),
      mechanism_time_sec: this.world.mechanisms.map((m) => m.seconds),
    });
    this.send("SentryStatusSync", {
      posture_id: this.world.sentryPosture,
      is_weakened: false,
      is_powered: false,
    });
    this.send("RuneStatusSync", {
      rune_status: this.world.runeStatus,
      activated_arms: this.world.runeArms,
      average_rings: this.world.runeRings,
    });
    this.send("TechCoreMotionStateSync", {
      maximum_difficulty_level: Math.min(4, 1 + Math.floor(this.world.elapsedSec / 60)),
      basic_state: 1,
      putin_state: 0,
      move_state: 0,
      rotate_state: 0,
      enemy_core_status: 0,
      remain_time_all: 0,
      remain_time_step: 0,
    });
    this.send("RobotPerformanceSelectionSync", {
      shooter: this.world.performance.shooter,
      chassis: this.world.performance.chassis,
      sentry_control: this.world.performance.sentryControl,
    });
    for (const buff of this.world.buffs) {
      this.send("Buff", {
        robot_id: buff.robotId,
        buff_type: buff.type,
        buff_level: buff.level,
        buff_max_time: buff.maxTime,
        buff_left_time: buff.leftTime,
      });
    }
  }

  /** 1Hz：每台机器人一条静态状态与位置。 */
  robotStaticStatus(): void {
    // 绑定机器人排第一（客户端据此认自己），其余机器人随后发送，用于显示各自的等级/上限。
    const robots = [...this.world.robots.values()].sort((a, b) => {
      if (a.robotId === this.boundRobotId) return -1;
      if (b.robotId === this.boundRobotId) return 1;
      return a.robotId - b.robotId;
    });
    for (const robot of robots) {
      if (robot.role === "dart" || robot.role === "radar") continue;
      this.send("RobotStaticStatus", {
        connection_state: robot.online ? 1 : 0,
        field_state: 0,
        alive_state: robot.health > 0 ? 1 : 2,
        robot_id: robot.robotId,
        robot_type: 1,
        performance_system_shooter: this.world.performance.shooter,
        performance_system_chassis: this.world.performance.chassis,
        level: robot.level,
        max_health: robot.maxHealth,
        max_heat: robot.maxHeat,
        heat_cooldown_rate: robot.heatCooldownRate,
        max_power: robot.maxPower,
        max_buffer_energy: 60,
        max_chassis_energy: 0,
      });
      this.send("RobotPosition", {
        x: robot.x,
        y: robot.y,
        z: robot.z,
        yaw: robot.yaw,
        robot_id: robot.robotId,
      });
    }
  }

  /** 10Hz：绑定机器人的动态状态；1Hz：模块、复活与判罚。 */
  robotDynamicStatus(): void {
    const robot = this.world.robots.get(this.boundRobotId);
    if (!robot) return;
    this.send("RobotDynamicStatus", {
      current_health: robot.health,
      current_heat: robot.heat,
      last_projectile_fire_rate: robot.lastFireRate,
      reserved: 0,
      current_buffer_energy: robot.bufferEnergy,
      current_experience: robot.experience,
      experience_for_upgrade: 550,
      total_projectiles_fired: robot.totalFired,
      remaining_ammo: robot.remainingAmmo,
      is_out_of_combat: robot.outOfCombat,
      out_of_combat_countdown: robot.outOfCombat ? 6 : 0,
      can_remote_heal: true,
      can_remote_ammo: true,
    });
    this.send("RobotModuleStatus", { ...robot.modules });
  }

  /** 1Hz：复活读条与判罚。PenaltyInfo 是触发式，没有判罚时不发。 */
  slowStatus(): void {
    const robot = this.world.robots.get(this.boundRobotId);
    if (robot) {
      this.send("RobotRespawnStatus", {
        is_pending_respawn: robot.health === 0,
        total_respawn_progress: robot.respawnTotal,
        current_respawn_progress: robot.respawnProgress,
        can_free_respawn: robot.health === 0,
        gold_cost_for_respawn: 0,
        can_pay_for_respawn: false,
      });
    }
    if (this.world.penalty.count > 0) {
      this.send("PenaltyInfo", {
        penalty_type: this.world.penalty.type,
        penalty_effect_sec: this.world.penalty.seconds,
        total_penalty_num: this.world.penalty.count,
      });
    }
  }

  /** 触发式：世界产生的事件立即发。 */
  event(): void {
    for (const evt of this.world.consumeEvents()) {
      this.send("Event", { event_id: evt.id, param: evt.param });
    }
  }

  /** 1Hz：战场控制度与四个阵地的归属/状态（客户端靠这条 Event 渲染控制面板）。 */
  battleControlEvent(): void {
    const w = this.world;
    const owner = (site: SiteId): string => {
      const zone = w.zones[site];
      return zone.controller === 1 ? "red" : zone.controller === 2 ? "blue" : "neutral";
    };
    const state = (site: SiteId): string => {
      const control = w.zones[site].control;
      return control === "full" ? "COMPLETE" : control === "temp" ? "TEMPORARY" : "NEUTRAL";
    };
    const param = [
      "control",
      Math.round(w.control.red),
      Math.round(w.control.blue),
      w.rateFor(1),
      w.rateFor(2),
      owner("red_base"), state("red_base"),
      owner("blue_base"), state("blue_base"),
      owner("red_outpost"), state("red_outpost"),
      owner("blue_outpost"), state("blue_outpost"),
    ].join(":");
    this.send("Event", { event_id: 0, param });
  }

  /** 触发式：受伤统计。 */
  injury(): void {
    for (const record of this.world.consumeInjuries()) {
      this.send("RobotInjuryStat", {
        total_damage: record.total,
        small_projectile_damage: record.kind === "small" ? record.total : 0,
        large_projectile_damage: record.kind === "large" ? record.total : 0,
        killer_id: 0,
      });
    }
  }

  /** 雷达：8 个目标，顺序为对方 1/3/4/7 后己方 1/3/4/7，坐标单位 cm。 */
  radar(): void {
    const order =
      this.allyTeam === 1 ? [101, 103, 104, 107, 1, 3, 4, 7] : [1, 3, 4, 7, 101, 103, 104, 107];
    const targets = order.map((id) => {
      const robot = this.world.robots.get(id);
      if (!robot) return { target_pos_x: 0, target_pos_y: 0, is_high_light: 0 };
      return {
        target_pos_x: Math.round(robot.x * 100),
        target_pos_y: Math.round(robot.y * 100),
        is_high_light: robot.marked ? 1 : 0,
      };
    });
    this.send("RadarInfoToClient", { radar_single_robot_info: targets });
  }

  /** 一次完整快照（重置比赛或切换视角后立即调用）。 */
  snapshotAll(): void {
    this.gameStatus();
    this.globalUnitStatus();
    this.globalLogisticsStatus();
    this.robotStaticStatus();
    this.robotDynamicStatus();
    this.slowStatus();
    this.radar();
    this.injury();
    this.event();
  }
}
