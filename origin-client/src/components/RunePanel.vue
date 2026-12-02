<template>
  <div class="rune-panel" aria-label="能量机关">
    <div class="rune-title">能量机关</div>

    <div
      v-for="item in rows"
      :key="item.kind"
      :class="['rune-row', { ready: item.ready, active: item.windowActive, locked: !item.ready && !item.windowActive }]"
    >
      <span class="rune-key">{{ item.key }}</span>
      <span class="rune-name">{{ item.label }}</span>
      <span class="rune-state">{{ item.stateText }}</span>
      <span class="rune-cd">{{ item.cdText }}</span>
    </div>

    <div v-if="hint" class="rune-hint">{{ hint }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import { useMqttDataStore } from '@/store/modules/mqtt_data'
import {
  formatCooldown,
  RUNE_STATUS,
  runeCooldown,
  runeKindAt,
  type RuneKind
} from '@/utils/rune_schedule'

const store = useMqttDataStore()

const smallUsed = ref(0)
const largeUsed = ref(0)
const statusChangedAt = ref(Date.now())
const now = ref(Date.now())
const hint = ref('')

let timer = 0
let hintTimer = 0

const elapsed = computed(() => Number(store.gameStatus?.stageElapsedSec ?? 0))
const runeStatus = computed(() => Number(store.runeStatus?.runeStatus ?? RUNE_STATUS.IDLE))
const currentKind = computed<RuneKind>(() => runeKindAt(elapsed.value))
const statusAge = computed(() => Math.max(0, (now.value - statusChangedAt.value) / 1000))

function statusFor(kind: RuneKind): number {
  return kind === currentKind.value ? runeStatus.value : RUNE_STATUS.IDLE
}

const small = computed(() =>
  runeCooldown('small', elapsed.value, statusFor('small'), smallUsed.value, statusAge.value)
)
const large = computed(() =>
  runeCooldown('large', elapsed.value, statusFor('large'), largeUsed.value, statusAge.value)
)

function stateText(status: number, windowActive: boolean): string {
  if (windowActive) return '正在激活'
  if (status === RUNE_STATUS.ACTIVATED) return '增益中'
  return '未激活'
}

const rows = computed(() => [
  {
    kind: 'small' as RuneKind,
    key: 'K',
    label: '小能量',
    ready: small.value.ready,
    windowActive: small.value.windowActive,
    stateText: stateText(statusFor('small'), small.value.windowActive),
    cdText: small.value.windowActive
      ? formatCooldown(small.value.windowRemainingSec)
      : small.value.ready
        ? '可启动'
        : formatCooldown(small.value.cooldownSec)
  },
  {
    kind: 'large' as RuneKind,
    key: 'L',
    label: '大能量',
    ready: large.value.ready,
    windowActive: large.value.windowActive,
    stateText: stateText(statusFor('large'), large.value.windowActive),
    cdText: large.value.windowActive
      ? formatCooldown(large.value.windowRemainingSec)
      : large.value.ready
        ? '可启动'
        : formatCooldown(large.value.cooldownSec)
  }
])

watch(runeStatus, (next, previous) => {
  if (next === RUNE_STATUS.ACTIVATING && previous !== RUNE_STATUS.ACTIVATING) {
    if (currentKind.value === 'small') smallUsed.value += 1
    else largeUsed.value += 1
  }
  statusChangedAt.value = Date.now()
})

function showHint(text: string): void {
  hint.value = text
  clearTimeout(hintTimer)
  hintTimer = window.setTimeout(() => {
    hint.value = ''
  }, 2200)
}

async function activate(kind: RuneKind): Promise<void> {
  if (kind !== currentKind.value) {
    showHint(kind === 'small' ? '当前是大能量阶段（按 L）' : '当前是小能量阶段（按 K）')
    return
  }
  const state = kind === 'small' ? small.value : large.value
  if (!state.ready) {
    showHint(state.windowActive ? '正在激活窗口内，等待命中' : `冷却 ${formatCooldown(state.cooldownSec)}`)
    return
  }
  if (!window.api?.mqtt?.publish) {
    showHint('MQTT 接口不可用')
    return
  }

  const result = await window.api.mqtt.publish({
    topic: 'RuneActivateCommand',
    messageType: 'RuneActivateCommand',
    payload: { activate: 1 },
    qos: 1
  })
  showHint(result?.success ? `${kind === 'small' ? '小' : '大'}能量已发送启动指令` : result?.error || '发送失败')
}

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return Boolean(element?.closest?.('input, textarea, select, [contenteditable=true]'))
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
  if (isTyping(event.target)) return

  if (event.code === 'KeyK') {
    event.preventDefault()
    void activate('small')
  } else if (event.code === 'KeyL') {
    event.preventDefault()
    void activate('large')
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown, true)
  timer = window.setInterval(() => {
    now.value = Date.now()
  }, 200)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown, true)
  clearInterval(timer)
  clearTimeout(hintTimer)
})
</script>

<style scoped>
.rune-panel {
  position: fixed;
  right: 16px;
  bottom: 96px;
  width: 232px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: rgba(8, 14, 22, 0.86);
  backdrop-filter: blur(6px);
  color: var(--text);
  font: 12px/1.5 'Segoe UI', 'Microsoft YaHei', sans-serif;
  z-index: 60;
}
.rune-title {
  font-size: 11px;
  letter-spacing: 1px;
  color: var(--accent);
  margin-bottom: 6px;
}
.rune-row {
  display: grid;
  grid-template-columns: 20px 52px 1fr auto;
  gap: 6px;
  align-items: center;
  padding: 5px 6px;
  border-radius: 6px;
  border: 1px solid transparent;
}
.rune-row.ready { border-color: var(--accent); background: rgba(53, 208, 127, 0.12); }
.rune-row.active { border-color: var(--warn); background: rgba(255, 184, 77, 0.12); }
.rune-row.locked { opacity: 0.55; }
.rune-key {
  text-align: center;
  border: 1px solid var(--line);
  border-radius: 4px;
  font: 700 11px/1.2 ui-monospace, monospace;
  color: var(--text);
}
.rune-name { color: var(--text); }
.rune-state { color: var(--muted); font-size: 11px; }
.rune-cd { font: 700 12px/1.2 ui-monospace, monospace; color: var(--accent); }
.rune-row.active .rune-cd { color: var(--warn); }
.rune-row.locked .rune-cd { color: var(--muted); }
.rune-hint { margin-top: 6px; font-size: 11px; color: var(--warn); }
</style>
