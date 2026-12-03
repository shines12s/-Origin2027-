// Origin 流畅度监控与自动修复（AI 修复板块的数据核心）。
//
// 检测：帧率、事件循环延迟、长任务次数 → 0–100 流畅度评分；
// 修复：分级降级（毛玻璃/阴影 → 图传渲染降频 → 遥测刷新限流），
//       帧率恢复后自动逐级复原；同时把状态上报给模拟器展示。

export type PerfLevel = 0 | 1 | 2 | 3

export interface PerfSnapshot {
  fps: number
  lagMs: number
  longTasks: number
  score: number
  level: PerfLevel
  autoRepair: boolean
  statusText: string
  lastAction: string
  history: number[]
  videoStride: number
  mqttBudget: number
}

const ACTION_TEXT: Record<PerfLevel, string> = {
  0: '正常',
  1: '关闭毛玻璃与阴影',
  2: '图传渲染降至 15fps + 遥测限流',
  3: '图传降至 10fps + 深度限流',
}

const VIDEO_STRIDE: Record<PerfLevel, number> = { 0: 1, 1: 1, 2: 2, 3: 3 }
const MQTT_BUDGET: Record<PerfLevel, number> = { 0: 32, 1: 32, 2: 16, 3: 8 }

class PerformanceMonitor {
  fps = 60
  lagMs = 0
  longTasks = 0
  level: PerfLevel = 0
  autoRepair = true
  lastAction = '未触发修复'
  history: number[] = []

  private frames = 0
  private lastSecond = 0
  private rafId = 0
  private secondTimer = 0
  private lagTimer = 0
  private reportTimer = 0
  private lowStreak = 0
  private highStreak = 0
  private running = false
  private subscribers = new Set<(snapshot: PerfSnapshot) => void>()
  private reportUrl = 'http://127.0.0.1:9130/api/origin/perf'

  start(): void {
    if (this.running) return
    this.running = true
    this.lastSecond = performance.now()

    const tick = (): void => {
      this.frames += 1
      this.rafId = window.requestAnimationFrame(tick)
    }
    this.rafId = window.requestAnimationFrame(tick)

    this.secondTimer = window.setInterval(() => this.sampleSecond(), 1000)
    this.lagTimer = window.setInterval(() => this.sampleLag(), 700)
    this.reportTimer = window.setInterval(() => this.report(), 2000)

    // 长任务（Chromium 支持）
    try {
      const observer = new PerformanceObserver((list) => {
        this.longTasks += list.getEntries().length
      })
      observer.observe({ entryTypes: ['longtask'] })
    } catch {
      /* 忽略：部分 WebView2 版本不支持 */
    }

    this.applyLevel(0)
  }

  stop(): void {
    this.running = false
    window.cancelAnimationFrame(this.rafId)
    window.clearInterval(this.secondTimer)
    window.clearInterval(this.lagTimer)
    window.clearInterval(this.reportTimer)
  }

  subscribe(callback: (snapshot: PerfSnapshot) => void): () => void {
    this.subscribers.add(callback)
    callback(this.snapshot())
    return () => this.subscribers.delete(callback)
  }

  snapshot(): PerfSnapshot {
    return {
      fps: Math.round(this.fps),
      lagMs: Math.round(this.lagMs),
      longTasks: this.longTasks,
      score: this.score(),
      level: this.level,
      autoRepair: this.autoRepair,
      statusText: this.statusText(),
      lastAction: this.lastAction,
      history: [...this.history],
      videoStride: VIDEO_STRIDE[this.level],
      mqttBudget: MQTT_BUDGET[this.level],
    }
  }

  setAutoRepair(enabled: boolean): void {
    this.autoRepair = enabled
    this.lowStreak = 0
    this.highStreak = 0
    this.emit()
  }

  /** 手动“立即优化”：在当前等级上再降一档。 */
  manualFix(): void {
    this.highStreak = 0
    const next = Math.min(3, this.level + 1) as PerfLevel
    this.applyLevel(next)
    this.lastAction = `手动优化 → ${ACTION_TEXT[next]}`
    this.emit()
  }

  /** 恢复默认（等级 0）。 */
  reset(): void {
    this.applyLevel(0)
    this.lastAction = '已恢复默认画质'
    this.emit()
  }

  private sampleSecond(): void {
    const now = performance.now()
    const elapsed = Math.max(1, (now - this.lastSecond) / 1000)
    this.fps = this.frames / elapsed
    this.frames = 0
    this.lastSecond = now

    this.history.push(Math.round(this.fps))
    if (this.history.length > 60) this.history.shift()

    if (this.autoRepair) this.evaluate()
    else this.emit()

    // 长任务按窗口衰减，避免累计值只增不减
    if (this.level === 0) this.longTasks = Math.max(0, this.longTasks - 1)
  }

  private sampleLag(): void {
    const start = performance.now()
    window.setTimeout(() => {
      this.lagMs = Math.max(0, performance.now() - start - 0)
    }, 0)
  }

  private evaluate(): void {
    if (this.fps < 45) this.lowStreak += 1
    else this.lowStreak = 0

    // 只有处于降级档位时才累计“恢复”计数，避免正常时攒满导致手动优化立刻被撤销
    if (this.level > 0 && this.fps > 55) this.highStreak += 1
    else this.highStreak = 0

    // 连续 3 秒低帧率 → 升级修复
    if (this.lowStreak >= 3) {
      this.lowStreak = 0
      if (this.fps < 20 && this.level < 3) this.escalate(3)
      else if (this.fps < 30 && this.level < 2) this.escalate(2)
      else if (this.level < 1) this.escalate(1)
    }

    // 连续 8 秒高帧率 → 逐级恢复
    if (this.highStreak >= 8) {
      this.highStreak = 0
      if (this.level > 0) {
        const next = (this.level - 1) as PerfLevel
        this.applyLevel(next)
        this.lastAction = `帧率恢复，降回「${ACTION_TEXT[next]}」`
        this.emit()
      }
    }
  }

  private escalate(level: PerfLevel): void {
    this.highStreak = 0
    this.applyLevel(level)
    this.lastAction = `检测到卡顿（${Math.round(this.fps)}fps）→ ${ACTION_TEXT[level]}`
    this.emit()
  }

  private applyLevel(level: PerfLevel): void {
    this.level = level
    document.body.classList.toggle('perf-lite', level >= 1)
    document.body.classList.toggle('perf-lite-2', level >= 2)
    document.body.classList.toggle('perf-lite-3', level >= 3)
    ;(window as unknown as Record<string, unknown>).__originPerfStride = VIDEO_STRIDE[level]
    ;(window as unknown as Record<string, unknown>).__originMqttBudget = MQTT_BUDGET[level]
    window.dispatchEvent(new CustomEvent('origin-perf-level', { detail: { level } }))
  }

  private statusText(): string {
    if (this.level === 0) return this.fps >= 50 ? '流畅' : '观察中'
    return this.level >= 3 ? '已深度降级' : this.level === 2 ? '已降级' : '轻度降级'
  }

  private score(): number {
    const fpsScore = Math.max(0, Math.min(1, this.fps / 60)) * 70
    const lagScore = Math.max(0, Math.min(1, 1 - this.lagMs / 120)) * 20
    const taskScore = Math.max(0, Math.min(1, 1 - this.longTasks / 6)) * 10
    return Math.round(fpsScore + lagScore + taskScore)
  }

  private emit(): void {
    const snapshot = this.snapshot()
    for (const callback of this.subscribers) callback(snapshot)
  }

  private report(): void {
    const payload = this.snapshot()
    void fetch(this.reportUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        at: Date.now(),
        robotId: 0,
      }),
    }).catch(() => {
      /* 没有模拟器时静默忽略 */
    })
  }
}

export const perfMonitor = new PerformanceMonitor()
