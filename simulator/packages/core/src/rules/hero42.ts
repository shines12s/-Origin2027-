// RM2027 重装机器人特殊机制（规则手册 §5.7.1）。
//
// 1) 比赛前 3 分钟且未成功安装模块化 42mm 前：重装拥有 50% 防御增益；
// 2) 解锁 42mm 使用权（任一）：
//    - 完成三级装配；
//    - 比赛进行 T = max(0, 300 − M/50 − 2N/3) 秒后，
//      其中 M = 本局「对方基地血量 − 己方基地血量」的最高值，
//           N = 本局「对方控制度 − 己方控制度」的最高值；
// 3) 解锁后可到补给区工作台安装；成功发射一发被检测到的 42mm 弹丸后
//    才算“成功安装模块化 42mm 发射机构”。

export const HERO_DEFENSE_BUFF_SEC = 180;
export const HERO_DEFENSE_BUFF_PERCENT = 50;
export const HERO_42MM_BASE_WAIT_SEC = 300;

/** 50% 防御增益是否生效：前 3 分钟且未成功安装。 */
export function heroDefenseBuff(elapsedSec: number, installed: boolean): boolean {
  return !installed && elapsedSec < HERO_DEFENSE_BUFF_SEC;
}

/** 由 M/N 计算 42mm 解锁所需比赛时间（秒），下限 0。 */
export function heroUnlockSeconds(maxBaseDiff: number, maxCpDiff: number): number {
  const m = Math.max(0, maxBaseDiff);
  const n = Math.max(0, maxCpDiff);
  return Math.max(0, HERO_42MM_BASE_WAIT_SEC - m / 50 - (2 * n) / 3);
}

export interface Hero42Status {
  /** 已成功安装（发射过被检测到的 42mm 弹丸）。 */
  installed: boolean;
  /** 已解锁使用权。 */
  unlocked: boolean;
  /** 解锁方式：装配三级 / 时间到 / 两者皆可 */
  unlockedBy: "assembly" | "time" | "both" | "none";
  /** 距离解锁还剩多少秒（已解锁为 0）。 */
  remainSec: number;
  /** 50% 防御增益是否生效。 */
  defenseBuff: boolean;
  /** 是否位于工作台（可确认安装）。 */
  atWorkbench: boolean;
  /** 当前 M（对方基地血量 − 己方基地血量 的最高值）。 */
  maxBaseDiff: number;
  /** 当前 N（对方控制度 − 己方控制度 的最高值）。 */
  maxCpDiff: number;
}

export function hero42Status(options: {
  elapsedSec: number;
  installed: boolean;
  assemblyStage3: boolean;
  atWorkbench: boolean;
  maxBaseDiff: number;
  maxCpDiff: number;
}): Hero42Status {
  const needSec = heroUnlockSeconds(options.maxBaseDiff, options.maxCpDiff);
  const byAssembly = options.assemblyStage3;
  const byTime = options.elapsedSec >= needSec;
  const unlockedBy: Hero42Status["unlockedBy"] =
    byAssembly && byTime ? "both" : byAssembly ? "assembly" : byTime ? "time" : "none";
  return {
    installed: options.installed,
    unlocked: byAssembly || byTime,
    unlockedBy,
    remainSec: byAssembly || byTime ? 0 : Math.max(0, Math.ceil(needSec - options.elapsedSec)),
    defenseBuff: heroDefenseBuff(options.elapsedSec, options.installed),
    atWorkbench: options.atWorkbench,
    maxBaseDiff: options.maxBaseDiff,
    maxCpDiff: options.maxCpDiff,
  };
}

/** 确认安装的前置条件（未解锁或不在工作台都不能安装）。 */
export function canConfirmInstall(status: Hero42Status): boolean {
  return status.unlocked && !status.installed && status.atWorkbench;
}
