<template>
  <transition name="def-fade">
    <div v-if="visible" class="hero-def-badge" title="比赛前 3 分钟且未安装 42mm 前，重装拥有 50% 防御增益">
      <span class="def-icon">🛡</span>
      <span class="def-text">重装 50% 防御</span>
      <span class="def-timer">{{ timerText }}</span>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import { useMqttDataStore } from '@/store/modules/mqtt_data'

const store = useMqttDataStore()
const now = ref(Date.now())
let timer = 0

const status = computed(() => store.hero42Status)
const elapsed = computed(() => Number(store.gameStatus?.stageElapsedSec ?? 0))
const installed = computed(() => Boolean(status.value?.installed))
const defenseActive = computed(() => {
  if (status.value) return status.value.defenseBuff
  // 没有状态事件时用时间兜底（仅当前机器人为重装时）
  const id = Number(store.currentRobotId || 0)
  return id > 0 && id % 100 === 1 && elapsed.value < 180 && !installed.value
})
const remain = computed(() => Math.max(0, Math.ceil(180 - elapsed.value)))
const timerText = computed(() => {
  const total = remain.value
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
})
const visible = computed(() => defenseActive.value && remain.value > 0)

onMounted(() => {
  timer = window.setInterval(() => { now.value = Date.now() }, 500)
})
onUnmounted(() => clearInterval(timer))
</script>

<style scoped>
.hero-def-badge {
  pointer-events: none;
  position: fixed;
  left: 50%;
  top: 96px;
  transform: translateX(-50%);
  z-index: 70;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid rgba(120, 210, 255, 0.65);
  background: rgba(10, 34, 52, 0.78);
  color: #9fe4ff;
  font: 600 13px/1.4 'Microsoft YaHei', 'Segoe UI', sans-serif;
  letter-spacing: 1px;
  backdrop-filter: blur(4px);
  box-shadow: 0 0 16px rgba(80, 190, 255, 0.35);
  animation: def-pulse 2s ease-in-out infinite;
}
.def-icon { font-size: 15px; }
.def-text { color: #cfefff; }
.def-timer { font: 700 13px ui-monospace, monospace; color: #7dffb2; }
@keyframes def-pulse {
  0%, 100% { box-shadow: 0 0 10px rgba(80, 190, 255, 0.25); }
  50% { box-shadow: 0 0 22px rgba(80, 190, 255, 0.55); }
}
.def-fade-enter-active { transition: opacity 0.3s ease; }
.def-fade-leave-active { transition: opacity 0.2s ease; }
.def-fade-enter-from, .def-fade-leave-to { opacity: 0; }
</style>
