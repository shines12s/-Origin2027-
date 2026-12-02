/**
 * RM2027 能量机关排期（客户端侧）。
 *
 * 与共享层 `packages/core/src/rules/rune.ts` 同一口径：
 *   前 3 分钟小能量机关，机会在 0 / 90 秒；
 *   3 分钟后大能量机关，机会在 180 / 255 / 330 秒；
 *   触发后进入 20 秒「正在激活」，未命中回到未激活。
 *
 * 协议里 RuneActivateCommand 只有「1=开启」，小/大由比赛时间决定。
 */

export type RuneKind = 'small' | 'large'

export const RUNE_STATUS = { IDLE: 1, ACTIVATING: 2, ACTIVATED: 3 } as const

export const RUNE_PHASE_SWITCH_SEC = 180
export const RUNE_ACTIVATION_WINDOW_SEC = 20

export const SMALL_RUNE_TIMES = [0, 90]
export const LARGE_RUNE_TIMES = [180, 255, 330]

export function timesOf(kind: RuneKind): readonly number[] {
  return kind === 'small' ? SMALL_RUNE_TIMES : LARGE_RUNE_TIMES
}

export function runeKindAt(elapsedSec: number): RuneKind {
  return elapsedSec < RUNE_PHASE_SWITCH_SEC ? 'small' : 'large'
}

export function opportunitiesAt(kind: RuneKind, elapsedSec: number): number {
  return timesOf(kind).filter((time) => elapsedSec >= time).length
}

export function nextOpportunity(kind: RuneKind, elapsedSec: number, used: number): number | null {
  const unused = timesOf(kind)
    .slice(used)
    .filter((time) => time > elapsedSec)
  return unused.length > 0 ? (unused[0] ?? null) : null
}

export interface RuneCooldown {
  kind: RuneKind
  inPhase: boolean
  cooldownSec: number
  ready: boolean
  windowActive: boolean
  windowRemainingSec: number
  nextAt: number | null
}

export function runeCooldown(
  kind: RuneKind,
  elapsed: number,
  status: number,
  used: number,
  statusAgeSec = 0
): RuneCooldown {
  const inPhase = runeKindAt(elapsed) === kind
  const nextAt = nextOpportunity(kind, elapsed, used)

  if (status === RUNE_STATUS.ACTIVATING) {
    const left = Math.max(0, RUNE_ACTIVATION_WINDOW_SEC - statusAgeSec)
    return { kind, inPhase, cooldownSec: left, ready: false, windowActive: true, windowRemainingSec: left, nextAt }
  }

  if (status === RUNE_STATUS.ACTIVATED) {
    return { kind, inPhase, cooldownSec: 0, ready: false, windowActive: false, windowRemainingSec: 0, nextAt: null }
  }

  if (!inPhase) {
    return { kind, inPhase, cooldownSec: 0, ready: false, windowActive: false, windowRemainingSec: 0, nextAt: null }
  }

  const available = opportunitiesAt(kind, elapsed) - used
  if (available > 0) {
    return { kind, inPhase, cooldownSec: 0, ready: true, windowActive: false, windowRemainingSec: 0, nextAt: null }
  }

  const wait = nextAt === null ? 0 : Math.max(0, nextAt - elapsed)
  return { kind, inPhase, cooldownSec: wait, ready: wait === 0, windowActive: false, windowRemainingSec: 0, nextAt }
}

export function formatCooldown(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds))
  const mm = Math.floor(total / 60)
  const ss = total % 60
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`
}
