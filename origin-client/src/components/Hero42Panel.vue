<template>
  <div v-if="visible" class="hero42-panel">
    <div class="h42-title">重装 · 模块化 42mm</div>

    <div class="h42-row">
      <span class="h42-label">防御增益</span>
      <span :class="['h42-value', defenseActive ? 'ok' : 'off']">
        {{ defenseActive ? `50%（剩 ${defenseLeft}s）` : '无' }}
      </span>
    </div>

    <div class="h42-row">
      <span class="h42-label">解锁状态</span>
      <span :class="['h42-value', unlocked ? 'ok' : 'off']">
        {{ unlocked ? `已解锁（${unlockByText}）` : `未解锁 · 还需 ${remainSec}s` }}
      </span>
    </div>

    <div class="h42-row">
      <span class="h42-label">工作台</span>
      <span :class="['h42-value', atWorkbench ? 'ok' : 'off']">{{ atWorkbench ? '已进入工作台' : '未进入' }}</span>
    </div>

    <div v-if="installed" class="h42-banner ok">已成功安装模块化 42mm 发射机构</div>
    <div v-else-if="unlocked && atWorkbench" class="h42-banner install">
      按 <b>\</b> 确认安装模块化 42mm
    </div>
    <div v-else-if="unlocked" class="h42-banner hint">已解锁，请前往补给区工作台</div>
    <div v-else class="h42-banner hint">未解锁：完成三级装配，或等待倒计时结束</div>

    <div class="h42-foot">M={{ maxBaseDiff }} · N={{ maxCpDiff }}</div>
    <div v-if="hint" class="h42-hint">{{ hint }}</div>
  </div>

  <!-- 到达工作台且已解锁时的安装弹窗（屏幕中央靠上，半透明） -->
  <transition name="h42-pop">
    <div v-if="popupVisible" class="h42-popup">
      <div class="h42-popup-key">\</div>
      <div class="h42-popup-text">
        <template v-if="!installing">按 '<b>\</b>' 进行模块化 42mm 发射机构安装</template>
        <template v-else-if="!installed">正在安装模块化 42mm 发射机构…<br /><span class="h42-popup-sub">已装车，请发射一发 42mm 弹丸完成判定</span></template>
      </div>
    </div>
  </transition>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

import { useMqttDataStore } from '@/store/modules/mqtt_data'
import { simPost } from '@/utils/sim_api'

const store = useMqttDataStore()
const hint = ref('')

const currentId = computed(() => Number(store.currentRobotId || 0))
const visible = computed(() => currentId.value > 0 && currentId.value % 100 === 1)

const status = computed(() => {
  const info = store.hero42Status
  if (!info) return null
  // 只显示当前阵营的重装（同队：红 <100 / 蓝 >=100）
  if ((currentId.value < 100) !== (info.robotId < 100)) return null
  return info
})

const elapsed = computed(() => Number(store.gameStatus?.stageElapsedSec ?? 0))
const defenseActive = computed(() => {
  if (status.value) return status.value.defenseBuff
  return elapsed.value < 180
})
const defenseLeft = computed(() => Math.max(0, Math.ceil(180 - elapsed.value)))

const unlocked = computed(() => Boolean(status.value?.unlocked))
const installed = computed(() => Boolean(status.value?.installed))
const atWorkbench = computed(() => Boolean(status.value?.atWorkbench))
const remainSec = computed(() => Number(status.value?.remainSec ?? 0))
const maxBaseDiff = computed(() => Number(status.value?.maxBaseDiff ?? 0))
const maxCpDiff = computed(() => Number(status.value?.maxCpDiff ?? 0))

/** 已按 \ 发起安装（等待“发射 42mm”判定）。 */
const installing = ref(false)
/** 解锁且在工作台、尚未成功安装时弹出安装提示。 */
const popupVisible = computed(
  () => visible.value && unlocked.value && atWorkbench.value && !installed.value
)

const unlockByText = computed(() => {
  const by = status.value?.unlockedBy ?? 'none'
  return by === 'assembly' ? '三级装配' : by === 'time' ? '时间到' : by === 'both' ? '装配/时间' : '未解锁'
})

const wasInstalled = ref(false)
watch(installed, (now) => {
  if (now && !wasInstalled.value) {
    installing.value = false
    hint.value = '系统提示：成功安装模块化 42mm 发射机构'
    setTimeout(() => { hint.value = '' }, 5000)
  }
  wasInstalled.value = now
})

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return Boolean(element?.closest?.('input, textarea, select, [contenteditable=true]'))
}

async function confirmInstall(): Promise<void> {
  // 条件：已解锁、在工作台、尚未安装（与模拟器「安装 42mm」按钮同一接口）
  if (!unlocked.value || !atWorkbench.value || installed.value || installing.value) return
  installing.value = true
  const result = await simPost('/api/demo/42mm', { robotId: currentId.value, action: 'install' })
  if (!result.ok) {
    installing.value = false
    hint.value = `安装失败：${typeof result.data === 'string' ? result.data : '模拟器未响应'}`
    return
  }
  hint.value = '正在安装模块化 42mm 发射机构…'
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.code !== 'Backslash' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return
  if (isTyping(event.target)) return
  event.preventDefault()
  void confirmInstall()
}

onMounted(() => window.addEventListener('keydown', onKeyDown, true))
onUnmounted(() => window.removeEventListener('keydown', onKeyDown, true))
</script>

<style scoped>
.hero42-panel {
  pointer-events: none;
  position: fixed;
  left: 16px;
  top: 300px;
  width: 244px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: rgba(8, 14, 22, 0.88);
  backdrop-filter: blur(6px);
  color: var(--text);
  font: 12px/1.5 'Segoe UI', 'Microsoft YaHei', sans-serif;
  z-index: 58;
}
.h42-title { font-size: 11px; letter-spacing: 1px; color: var(--accent); margin-bottom: 6px; }
.h42-row { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
.h42-label { color: var(--muted); }
.h42-value.ok { color: var(--accent); }
.h42-value.off { color: var(--muted); }
.h42-banner { margin-top: 8px; padding: 6px 8px; border-radius: 6px; font-size: 12px; }
.h42-banner.ok { border: 1px solid var(--accent); color: var(--accent); }
.h42-banner.install { border: 1px solid var(--warn); color: var(--warn); }
.h42-banner.hint { border: 1px dashed var(--line); color: var(--muted); }
.h42-foot { margin-top: 6px; color: var(--muted); font-size: 11px; }
.h42-hint { margin-top: 6px; color: var(--warn); font-size: 11px; }

.h42-popup {
  pointer-events: none;
  position: fixed;
  left: 50%;
  top: 30%;
  transform: translateX(-50%);
  z-index: 380;
  min-width: 420px;
  padding: 18px 26px;
  border-radius: 12px;
  border: 1px solid rgba(255, 196, 92, 0.75);
  background: rgba(28, 20, 6, 0.82);
  color: #ffd38a;
  text-align: center;
  backdrop-filter: blur(4px);
  box-shadow: 0 0 26px rgba(255, 180, 60, 0.35);
  font: 600 18px/1.6 'Microsoft YaHei', 'Segoe UI', sans-serif;
  letter-spacing: 1px;
}
.h42-popup-key {
  width: 44px;
  height: 44px;
  margin: 0 auto 8px;
  border: 2px solid #ffd38a;
  border-radius: 8px;
  font: 700 22px/40px ui-monospace, monospace;
  box-shadow: inset 0 0 12px rgba(255, 200, 100, 0.35);
}
.h42-popup-text b { color: #fff3c4; font-size: 20px; }
.h42-popup-sub { color: #ffe9bd; font-size: 13px; opacity: 0.85; }
.h42-pop-enter-active, .h42-pop-leave-active { transition: opacity 0.25s ease, transform 0.25s ease; }
.h42-pop-enter-from, .h42-pop-leave-to { opacity: 0; transform: translateX(-50%) translateY(-10px); }
</style>
