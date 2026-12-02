// RM2027 能量机关排期（规则手册 V1.0.0 §5.6.3）。
//
// 要点：
//   - 比赛开始到 3 分钟：小能量机关；3 分钟之后：大能量机关；
//   - 小能量机关：比赛开始、1 分 30 秒各给 1 次机会，可累积；
//   - 大能量机关：3 分、4 分 15 秒、5 分 30 秒各给 1 次机会，可累积；
//   - 触发后进入「正在激活」20 秒，未命中则回到「未激活」；
//   - 协议里 RuneActivateCommand 只有「1=开启」，小/大由比赛时间决定。

export type RuneKind = "small" | "large";

/** rune_status 枚举（协议 2.2.27）。 */
export const RUNE_STATUS = {
  IDLE: 1,
  ACTIVATING: 2,
  ACTIVATED: 3,
} as const;

export const RUNE_PHASE_SWITCH_SEC = 180;
export const RUNE_ACTIVATION_WINDOW_SEC = 20;

/** 小能量机关的机会时间点（秒）。 */
export const SMALL_RUNE_TIMES = [0, 90];
/** 大能量机关的机会时间点（秒）。 */
export const LARGE_RUNE_TIMES = [180, 255, 330];

export function timesOf(kind: RuneKind): readonly number[] {
  return kind === "small" ? SMALL_RUNE_TIMES : LARGE_RUNE_TIMES;
}

/** 当前阶段能操作哪种能量机关。 */
export function runeKindAt(elapsedSec: number): RuneKind {
  return elapsedSec < RUNE_PHASE_SWITCH_SEC ? "small" : "large";
}

/** 到 elapsed 为止已经发放过多少次机会。 */
export function opportunitiesAt(kind: RuneKind, elapsedSec: number): number {
  return timesOf(kind).filter((time) => elapsedSec >= time).length;
}

/** 下一次机会的时间点；没有下一次返回 null。 */
export function nextOpportunity(kind: RuneKind, elapsedSec: number, used: number): number | null {
  const times = timesOf(kind);
  const remaining = times.filter((time) => elapsedSec < time || (elapsedSec >= time && used < times.length));
  const unused = times.slice(used).filter((time) => time > elapsedSec);
  void remaining;
  return unused.length > 0 ? (unused[0] ?? null) : null;
}

export interface RuneCooldown {
  kind: RuneKind;
  /** 当前阶段是否轮到这种能量机关 */
  inPhase: boolean;
  /** 冷却剩余秒数；0 表示可以启动 */
  cooldownSec: number;
  /** 是否可以发启动指令 */
  ready: boolean;
  /** 还在 20 秒激活窗口内 */
  windowActive: boolean;
  /** 窗口剩余秒数 */
  windowRemainingSec: number;
  nextAt: number | null;
}

/**
 * 计算某个能量机关的冷却。
 *
 * @param kind      small / large
 * @param elapsed   比赛已进行秒数（来自 GameStatus.stage_elapsed_sec）
 * @param status    RuneStatusSync.rune_status
 * @param used      本地记录的「已经用掉的机会数」
 * @param statusAgeSec 当前状态持续了多少秒（用于 20 秒窗口倒计时）
 */
export function runeCooldown(
  kind: RuneKind,
  elapsed: number,
  status: number,
  used: number,
  statusAgeSec = 0
): RuneCooldown {
  const inPhase = runeKindAt(elapsed) === kind;
  const times = timesOf(kind);
  const nextAt = nextOpportunity(kind, elapsed, used);

  if (status === RUNE_STATUS.ACTIVATING) {
    const left = Math.max(0, RUNE_ACTIVATION_WINDOW_SEC - statusAgeSec);
    return {
      kind,
      inPhase,
      cooldownSec: left,
      ready: false,
      windowActive: true,
      windowRemainingSec: left,
      nextAt,
    };
  }

  if (status === RUNE_STATUS.ACTIVATED) {
    // 增益期间不能再次启动，等服务器把状态退回未激活
    return {
      kind,
      inPhase,
      cooldownSec: 0,
      ready: false,
      windowActive: false,
      windowRemainingSec: 0,
      nextAt: null,
    };
  }

  if (!inPhase) {
    return {
      kind,
      inPhase,
      cooldownSec: 0,
      ready: false,
      windowActive: false,
      windowRemainingSec: 0,
      nextAt: null,
    };
  }

  // 还有未使用的机会，且已经到点 → 可以启动
  const availableCount = opportunitiesAt(kind, elapsed) - used;
  if (availableCount > 0) {
    return {
      kind,
      inPhase,
      cooldownSec: 0,
      ready: true,
      windowActive: false,
      windowRemainingSec: 0,
      nextAt: null,
    };
  }

  const wait = nextAt === null ? 0 : Math.max(0, nextAt - elapsed);
  return {
    kind,
    inPhase,
    cooldownSec: wait,
    ready: wait === 0,
    windowActive: false,
    windowRemainingSec: 0,
    nextAt,
  };
  void times;
}

export function formatCooldown(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const mm = Math.floor(total / 60);
  const ss = total % 60;
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}
