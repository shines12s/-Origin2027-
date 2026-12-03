<template>
  <section class="ai-repair-card">
    <header class="ai-head">
      <div>
        <h3 class="ai-title">AI 流畅度修复</h3>
        <p class="ai-sub">实时检测帧率 / 延迟 / 长任务，卡顿时自动降级渲染并恢复</p>
      </div>
      <span class="ai-badge" :class="'lv' + snapshot.level">{{ snapshot.statusText }}</span>
    </header>

    <div class="ai-body">
      <div class="ai-score" :style="{ '--score': snapshot.score + '%' }">
        <div class="ai-score-inner">
          <strong>{{ snapshot.score }}</strong>
          <span>流畅度</span>
        </div>
      </div>

      <div class="ai-metrics">
        <div class="ai-metric"><span>帧率</span><b :class="fpsClass">{{ snapshot.fps }} fps</b></div>
        <div class="ai-metric"><span>主线程延迟</span><b>{{ snapshot.lagMs }} ms</b></div>
        <div class="ai-metric"><span>长任务</span><b>{{ snapshot.longTasks }} 次</b></div>
        <div class="ai-metric"><span>当前档位</span><b>L{{ snapshot.level }} · {{ levelText }}</b></div>
        <div class="ai-metric"><span>图传渲染</span><b>{{ snapshot.videoStride === 1 ? '全帧' : `1/${snapshot.videoStride} 帧` }}</b></div>
        <div class="ai-metric"><span>遥测限流</span><b>{{ snapshot.mqttBudget }} 条/帧</b></div>
      </div>
    </div>

    <div class="ai-history">
      <i
        v-for="(value, index) in snapshot.history.slice(-60)"
        :key="index"
        :style="{ height: Math.max(4, Math.min(100, value)) + '%' }"
        :class="{ low: value < 40 }"
      ></i>
    </div>

    <div class="ai-actions">
      <label class="ai-toggle">
        <input type="checkbox" :checked="snapshot.autoRepair" @change="toggleAuto" />
        <span>自动修复</span>
      </label>
      <button class="ai-btn" @click="optimize">立即优化</button>
      <button class="ai-btn ghost" @click="reset">恢复默认</button>
      <span class="ai-action">{{ snapshot.lastAction }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import { perfMonitor, type PerfSnapshot } from '@/utils/perf_monitor'

const snapshot = ref<PerfSnapshot>(perfMonitor.snapshot())
const levelText = computed(() => ['正常', '轻度降级', '渲染降频', '深度降级'][snapshot.value.level])
const fpsClass = computed(() => (snapshot.value.fps < 40 ? 'bad' : snapshot.value.fps < 55 ? 'warn' : 'good'))
let unsubscribe: (() => void) | null = null

onMounted(() => {
  unsubscribe = perfMonitor.subscribe((next) => {
    snapshot.value = next
  })
})

onUnmounted(() => {
  unsubscribe?.()
})

function toggleAuto(event: Event): void {
  perfMonitor.setAutoRepair((event.target as HTMLInputElement).checked)
}

function optimize(): void {
  perfMonitor.manualFix()
}

function reset(): void {
  perfMonitor.reset()
}
</script>

<style scoped>
.ai-repair-card {
  margin-bottom: 16px;
  padding: 16px 18px;
  border: 1px solid var(--line, #2a3948);
  border-radius: 12px;
  background: rgba(10, 18, 28, 0.66);
  color: var(--text, #e6f2ff);
}
.ai-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.ai-title { margin: 0; font-size: 16px; letter-spacing: 1px; }
.ai-sub { margin: 4px 0 0; font-size: 12px; color: var(--muted, #7f93a6); }
.ai-badge { padding: 4px 10px; border-radius: 999px; font-size: 12px; border: 1px solid #2f4457; }
.ai-badge.lv0 { color: #7dffb2; border-color: #2f7f56; }
.ai-badge.lv1 { color: #ffd38a; border-color: #8a6a2f; }
.ai-badge.lv2 { color: #ffb27d; border-color: #8a4f2f; }
.ai-badge.lv3 { color: #ff8f8f; border-color: #8a2f2f; }

.ai-body { display: flex; flex-wrap: wrap; gap: 16px 24px; margin-top: 14px; align-items: center; }
.ai-score {
  --score: 0%;
  width: 104px;
  height: 104px;
  border-radius: 50%;
  flex: none;
  background: conic-gradient(#39d98a var(--score), #1d2a36 0);
  display: grid;
  place-items: center;
}
.ai-score-inner {
  width: 84px;
  height: 84px;
  border-radius: 50%;
  background: #0b131d;
  display: grid;
  place-items: center;
  text-align: center;
}
.ai-score-inner strong { font-size: 26px; line-height: 1; }
.ai-score-inner span { font-size: 11px; color: var(--muted, #7f93a6); }
.ai-metrics { display: grid; grid-template-columns: repeat(2, minmax(150px, 1fr)); gap: 8px 18px; flex: 1; }
.ai-metric { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
.ai-metric span { color: var(--muted, #7f93a6); }
.ai-metric b { font-weight: 600; }
.ai-metric b.good { color: #7dffb2; }
.ai-metric b.warn { color: #ffd38a; }
.ai-metric b.bad { color: #ff8f8f; }

.ai-history { display: flex; align-items: flex-end; gap: 2px; height: 36px; margin: 10px 0 0; }
.ai-history i { flex: 1; background: linear-gradient(180deg, #39d98a, #1f7a4d); border-radius: 2px 2px 0 0; opacity: 0.85; }
.ai-history i.low { background: linear-gradient(180deg, #ff8f8f, #8a2f2f); }

.ai-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 12px; font-size: 13px; }
.ai-toggle { display: inline-flex; align-items: center; gap: 6px; }
.ai-btn {
  padding: 6px 14px;
  border-radius: 8px;
  border: 1px solid #2f7f56;
  background: rgba(23, 60, 44, 0.7);
  color: #9dffc6;
  cursor: pointer;
}
.ai-btn.ghost { border-color: #2f4457; background: transparent; color: var(--muted, #7f93a6); }
.ai-action { color: var(--muted, #7f93a6); }
</style>
