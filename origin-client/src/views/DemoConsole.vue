<template>
  <div class="demo-console">
    <header class="demo-head">
      <div>
        <h2>演练控制台</h2>
        <p>直接操作本机模拟器（{{ baseLabel }}）的场地、机器人与阵地状态，效果实时出现在遥测与 HUD 上。</p>
      </div>
      <span :class="['demo-state', connected ? 'ok' : 'bad']">{{ connected ? '模拟器已连接' : '模拟器未连接' }}</span>
    </header>

    <!-- 基地 / 前哨 -->
    <section class="demo-card">
      <div class="card-title">基地 / 前哨演练</div>
      <div class="card-sub">基地上限 10000，前哨 1000；重建后归属切到另一侧并恢复 500 血。</div>

      <div class="grid-2">
        <label>基地目标
          <select v-model="baseSide">
            <option value="red">红方基地</option>
            <option value="blue">蓝方基地</option>
          </select>
        </label>
        <label>基地血量
          <input v-model.number="baseValue" type="number" min="0" max="10000" />
        </label>
      </div>
      <div class="actions">
        <button class="btn" @click="baseDamage">扣血</button>
        <button class="btn ghost" @click="baseSet">设为</button>
      </div>

      <div class="grid-2">
        <label>前哨位置
          <select v-model="outpostSite">
            <option value="red">红方前哨</option>
            <option value="blue">蓝方前哨</option>
          </select>
        </label>
        <label>重建归属（自动切到另一侧）
          <input value="点「重建并换归属」后自动切换" readonly />
        </label>
      </div>
      <div class="actions">
        <button class="btn" @click="outpostDamage">前哨扣 300</button>
        <button class="btn danger" @click="outpostDestroy">击败前哨</button>
        <button class="btn primary" @click="outpostRebuild">重建并换归属</button>
      </div>
    </section>

    <!-- 机器人 -->
    <section class="demo-card">
      <div class="card-title">机器人演练</div>
      <div class="grid-3">
        <label>编号
          <select v-model.number="robotId">
            <option v-for="robot in robots" :key="robot.id" :value="robot.id">{{ robot.label }}</option>
          </select>
        </label>
        <label>数值
          <input v-model.number="robotValue" type="number" min="0" />
        </label>
        <label>模块
          <select v-model="robotModule">
            <option v-for="module in modules" :key="module.key" :value="module.key">{{ module.label }}</option>
          </select>
        </label>
      </div>
      <div class="actions">
        <button class="btn" @click="robotAction('damage')">扣血</button>
        <button class="btn" @click="robotAction('heal')">回血</button>
        <button class="btn" @click="robotAction('ammo')">设弹量</button>
        <button class="btn" @click="robotModuleSet">设置模块</button>
        <button class="btn" @click="robotToggleOnline">切换在线</button>
        <button class="btn ghost" @click="healAll">全员满血</button>
        <button class="btn primary" @click="respawn">复活（满血）</button>
      </div>

      <div class="grid-3">
        <label>等级（1–10）
          <input v-model.number="level" type="number" min="1" max="10" />
        </label>
        <label>底盘类型
          <select v-model="chassis">
            <option value="health">血量优先</option>
            <option value="power">功率优先</option>
          </select>
        </label>
        <label>发射机构
          <select v-model="shooter">
            <option value="cooldown">冷却优先</option>
            <option value="burst">爆发优先</option>
          </select>
        </label>
      </div>
      <div class="actions">
        <button class="btn primary" @click="applyLevel">设定等级</button>
        <button class="btn" @click="levelSequence('start')">播放 1→10 序列</button>
        <button class="btn danger ghost" @click="levelSequence('stop')">停止序列</button>
        <span class="hint">{{ levelHint }}</span>
      </div>
    </section>

    <!-- 经验 / 性能体系 -->
    <section class="demo-card">
      <div class="card-title">经验 / 性能体系（5.5）</div>
      <div class="card-sub">
        按 5.5：步兵用经验（表 5-14），重装用装配（表 5-12），哨兵视为 1 级。
        模拟器会自动跟随 Origin 当前机器人切换体系。
      </div>
      <p id="xp-readout" class="hint">{{ xpReadout }}</p>
      <div class="grid-3">
        <label>底盘类型
          <select v-model="xpChassis">
            <option value="health">血量优先</option>
            <option value="power">功率优先</option>
          </select>
        </label>
        <label>发射机构
          <select v-model="xpShooter">
            <option value="cooldown">冷却优先</option>
            <option value="burst">爆发优先</option>
          </select>
        </label>
        <label>数值
          <input v-model.number="xpAmount" type="number" min="1" />
        </label>
      </div>
      <div class="actions">
        <button class="btn" @click="xpAction('shot')">发射</button>
        <button class="btn" @click="xpAction('damageRobot')">打机器人</button>
        <button class="btn" @click="xpAction('damageOutpost')">打前哨</button>
        <button class="btn" @click="xpAction('damageBase')">打基地</button>
        <button class="btn primary" @click="applyPerformance">应用性能体系</button>
      </div>
      <div class="grid-3">
        <label>击毁者等级<input v-model.number="killerLevel" type="number" min="1" max="10" /></label>
        <label>被击毁等级<input v-model.number="victimLevel" type="number" min="1" max="10" /></label>
        <label>装配难度（重装）
          <select v-model.number="assemblyDifficulty">
            <option :value="1">一级</option>
            <option :value="2">二级</option>
            <option :value="3">三级</option>
            <option :value="4">四级</option>
          </select>
        </label>
      </div>
      <div class="actions">
        <button class="btn" @click="xpAction('kill')">击毁结算</button>
        <button class="btn" @click="xpAction('terrain')">地形首次</button>
        <button class="btn" @click="xpAction('runeLarge')">大能量机关</button>
        <button class="btn" @click="xpAction('dart')">飞镖命中</button>
        <button class="btn primary" @click="completeAssembly">完成装配</button>
        <span class="hint">{{ xpStatus }}</span>
      </div>
    </section>

    <!-- 阵地控制 -->
    <section class="demo-card">
      <div class="card-title">阵地控制</div>
      <div class="grid-4">
        <label v-for="zone in zones" :key="zone.site">
          {{ zone.label }}控制器
          <select v-model.number="zoneState[zone.site].controller">
            <option :value="1">红方</option>
            <option :value="2">蓝方</option>
          </select>
        </label>
        <label v-for="zone in zones" :key="`${zone.site}-state`">
          {{ zone.label }}状态
          <select v-model="zoneState[zone.site].control">
            <option value="full">完全控制</option>
            <option value="temp">临时控制</option>
          </select>
        </label>
      </div>
      <div class="grid-2">
        <label>红方控制度（点）
          <input v-model.number="controlRed" type="number" min="0" step="1" />
        </label>
        <label>蓝方控制度（点）
          <input v-model.number="controlBlue" type="number" min="0" step="1" />
        </label>
      </div>
      <div class="actions">
        <button class="btn primary" @click="applyZones">应用阵地控制</button>
        <button class="btn" @click="applyControlPoints">设为控制度</button>
        <button class="btn ghost" @click="resetZones">清零累计控制度</button>
        <span class="hint">{{ zoneHint }}</span>
      </div>
    </section>

    <!-- 图传 -->
    <section class="demo-card">
      <div class="card-title">UDP 图传</div>
      <div class="card-sub">ffmpeg 编码 HEVC → 8 字节包头 → UDP 3334；来源会记住，重启模拟器后自动恢复。</div>
      <div class="grid-3">
        <label>画面来源
          <select v-model="videoKind">
            <option value="file">文件（自定义路径）</option>
            <option value="test">测试图案</option>
            <option value="screen">屏幕捕获</option>
          </select>
        </label>
        <label>文件 / 屏幕
          <input v-model="videoPath" type="text" placeholder="C:\videos\cam.mp4" />
        </label>
        <label>帧率
          <input v-model.number="videoFps" type="number" min="1" max="60" />
        </label>
      </div>
      <div class="grid-3">
        <label>码率（kbps）
          <input v-model.number="videoBitrate" type="number" min="200" max="20000" />
        </label>
        <label>状态
          <input :value="videoStatus" type="text" readonly />
        </label>
      </div>
      <div class="actions">
        <button class="btn primary" @click="startVideo">应用并开始发送</button>
        <button class="btn danger ghost" @click="stopVideo">停止发送</button>
        <span class="hint">{{ videoHint }}</span>
      </div>
    </section>

    <footer class="demo-foot">
      <span>{{ lastAction }}</span>
      <button class="btn ghost" @click="resetMatch">重置比赛</button>
      <button class="btn" @click="startMatch">进入比赛中</button>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, reactive, ref } from 'vue'

import { simGet, simPost, simBase } from '@/utils/sim_api'

type SiteKey = 'red_outpost' | 'blue_outpost' | 'red_base' | 'blue_base'

const baseLabel = simBase()
const connected = ref(false)
const lastAction = ref('等待操作')
const levelHint = ref('未播放')
const zoneHint = ref('')

const baseSide = ref<'red' | 'blue'>('blue')
const baseValue = ref(2342)
const outpostSite = ref<'red' | 'blue'>('blue')

const robots = [
  { id: 1, label: '红方 1 重装' },
  { id: 3, label: '红方 3 步兵' },
  { id: 4, label: '红方 4 步兵' },
  { id: 7, label: '红方 7 哨兵' },
  { id: 101, label: '蓝方 1 重装' },
  { id: 103, label: '蓝方 3 步兵' },
  { id: 104, label: '蓝方 4 步兵' },
  { id: 107, label: '蓝方 7 哨兵' }
]
const robotId = ref(4)
const robotValue = ref(50)
const robotModule = ref('armor')
const modules = [
  { key: 'main_controller', label: '主控' },
  { key: 'power_manager', label: '电源管理' },
  { key: 'rfid', label: 'RFID' },
  { key: 'light_strip', label: '灯条' },
  { key: 'small_shooter', label: '小弹丸' },
  { key: 'big_shooter', label: '大弹丸' },
  { key: 'uwb', label: 'UWB' },
  { key: 'armor', label: '装甲' },
  { key: 'video_transmission', label: '图传' },
  { key: 'capacitor', label: '超级电容' },
  { key: 'modular_42mm', label: '42mm 模块' }
]

const level = ref(3)
const xpReadout = ref('等待模拟器数据…')
const xpStatus = ref('未操作')
const xpChassis = ref<'health' | 'power'>('health')
const xpShooter = ref<'cooldown' | 'burst'>('cooldown')
const xpAmount = ref(10)
const killerLevel = ref(1)
const victimLevel = ref(6)
const assemblyDifficulty = ref(1)
const boundRobotId = ref(0)
let xpTimer = 0

const videoKind = ref<'file' | 'test' | 'screen'>('file')
const videoPath = ref('')
const videoFps = ref(30)
const videoBitrate = ref(4000)
const videoStatus = ref('未启动')
const videoHint = ref('')
const chassis = ref<'health' | 'power'>('power')
const shooter = ref<'cooldown' | 'burst'>('cooldown')
const onlineState = ref(false)

const zones = [
  { site: 'red_outpost' as SiteKey, label: '红方前哨' },
  { site: 'blue_outpost' as SiteKey, label: '蓝方前哨' },
  { site: 'red_base' as SiteKey, label: '红方基地' },
  { site: 'blue_base' as SiteKey, label: '蓝方基地' }
]
const controlRed = ref(0)
const controlBlue = ref(0)

const zoneState = reactive<Record<SiteKey, { controller: number; control: 'full' | 'temp' }>>({
  red_outpost: { controller: 1, control: 'full' },
  blue_outpost: { controller: 2, control: 'full' },
  red_base: { controller: 1, control: 'full' },
  blue_base: { controller: 2, control: 'full' }
})

function report(label: string, ok: boolean): void {
  lastAction.value = `${new Date().toLocaleTimeString()} ${label}：${ok ? '成功' : '失败'}`
}

async function call(path: string, body: Record<string, unknown>, label: string): Promise<boolean> {
  const result = await simPost(path, body)
  report(label, result.ok)
  connected.value = result.status > 0
  return result.ok
}

async function baseDamage(): Promise<void> {
  await call('/api/demo/base', { side: baseSide.value, action: 'damage', value: baseValue.value }, '基地扣血')
}

async function baseSet(): Promise<void> {
  await call('/api/demo/base', { side: baseSide.value, action: 'set', value: baseValue.value }, '基地血量设置')
}

async function outpostDamage(): Promise<void> {
  await call('/api/demo/outpost', { site: outpostSite.value, action: 'health', value: 700 }, '前哨扣血')
}

async function outpostDestroy(): Promise<void> {
  await call('/api/demo/outpost', { site: outpostSite.value, action: 'destroy' }, '击败前哨')
}

async function outpostRebuild(): Promise<void> {
  await call('/api/demo/outpost', { site: outpostSite.value, action: 'rebuild' }, '重建前哨（自动换归属）')
}

async function robotAction(action: 'damage' | 'heal' | 'ammo'): Promise<void> {
  await call('/api/demo/robot', { robotId: robotId.value, action, value: robotValue.value }, `机器人${action}`)
}

async function robotModuleSet(): Promise<void> {
  await call('/api/demo/robot', { robotId: robotId.value, action: 'module', key: robotModule.value, value: 1 }, '设置模块')
}

async function robotToggleOnline(): Promise<void> {
  onlineState.value = !onlineState.value
  await call('/api/demo/robot', { robotId: robotId.value, action: 'online', online: onlineState.value }, '切换在线')
}

async function healAll(): Promise<void> {
  await call('/api/demo/heal-all', {}, '全员满血')
}

async function respawn(): Promise<void> {
  await call('/api/demo/respawn', { robotId: robotId.value }, '复活满血')
}

async function applyLevel(): Promise<void> {
  const ok = await call(
    '/api/demo/level',
    { robotId: robotId.value, level: level.value, chassis: chassis.value, shooter: shooter.value },
    '设定等级'
  )
  if (ok) levelHint.value = `已设为 ${level.value} 级`
}

async function levelSequence(action: 'start' | 'stop'): Promise<void> {
  const ok = await call(
    '/api/demo/level-sequence',
    {
      robotId: robotId.value,
      from: 1,
      to: 10,
      stepMs: 800,
      chassis: chassis.value,
      shooter: shooter.value,
      action
    },
    action === 'start' ? '播放等级序列' : '停止等级序列'
  )
  if (ok) levelHint.value = action === 'start' ? '序列播放中：1 → 10' : '序列已停止'
}

async function applyZones(): Promise<void> {
  const payload: Record<string, { controller: number; control: string }> = {}
  for (const zone of zones) {
    payload[zone.site] = { ...zoneState[zone.site] }
  }
  const ok = await call('/api/demo/control', { zones: payload }, '应用阵地控制')
  if (ok) zoneHint.value = '已应用'
}

async function applyControlPoints(): Promise<void> {
  const ok = await call('/api/demo/control', { controlRed: controlRed.value, controlBlue: controlBlue.value }, '设置控制度')
  if (ok) zoneHint.value = `红 ${controlRed.value} / 蓝 ${controlBlue.value} 点`
}

async function resetZones(): Promise<void> {
  const ok = await call('/api/demo/control', { reset: true }, '清零控制度')
  if (ok) zoneHint.value = '累计控制度已清零'
}

async function resetMatch(): Promise<void> {
  await call('/api/demo/reset', {}, '重置比赛')
}

async function refreshXp(): Promise<void> {
  const result = await simGet('/api/state')
  if (!result.ok) return
  const data = result.data as {
    view?: { boundRobotId?: number }
    robots?: Array<{ robotId: number; level: number; experience?: number; maxHealth: number; maxPower: number; maxHeat: number; heatCooldownRate: number; chassisType?: string; shooterType?: string; performanceKey?: string }>
  }
  const id = data.view?.boundRobotId ?? 0
  boundRobotId.value = id
  const robot = (data.robots ?? []).find((item) => item.robotId === id)
  if (!robot) return
  const kind = id % 100 === 1 ? '重装（装配体系）' : id % 100 === 7 ? '哨兵（视为 1 级）' : id % 100 === 8 || id % 100 === 9 ? '不适用' : '步兵（经验体系）'
  xpReadout.value = `${id} 号 · ${kind} · 等级 ${robot.level} · 经验 ${robot.experience ?? 0} · ${robot.performanceKey ?? '-'} · 上限 ${robot.maxHealth} · 功率 ${robot.maxPower}W · 热量 ${Math.round(robot.maxHeat)} · 冷却 ${robot.heatCooldownRate}/s`
  if (robot.chassisType) xpChassis.value = robot.chassisType as 'health' | 'power'
  if (robot.shooterType) xpShooter.value = robot.shooterType as 'cooldown' | 'burst'
}

async function xpAction(action: string): Promise<void> {
  const ok = await call(
    '/api/demo/xp',
    {
      robotId: boundRobotId.value,
      action,
      amount: xpAmount.value,
      killerLevel: killerLevel.value,
      victimLevel: victimLevel.value,
      aliveInfantry: 2,
      target: 'baseRandomFixed',
    },
    `经验来源 ${action}`
  )
  xpStatus.value = ok ? `${action} 已结算` : '结算失败（看模拟器日志）'
  await refreshXp()
}

async function applyPerformance(): Promise<void> {
  const ok = await call(
    '/api/demo/performance',
    { robotId: boundRobotId.value, chassis: xpChassis.value, shooter: xpShooter.value },
    '应用性能体系'
  )
  xpStatus.value = ok ? '性能体系已应用' : '应用失败'
  await refreshXp()
}

async function completeAssembly(): Promise<void> {
  const ok = await call(
    '/api/demo/assembly',
    { robotId: boundRobotId.value, difficulty: assemblyDifficulty.value, firstTime: true },
    '重装完成装配'
  )
  xpStatus.value = ok ? '装配收益已结算' : '装配失败（该机器人不是重装）'
  await refreshXp()
}

async function startMatch(): Promise<void> {
  await call('/api/demo/start', {}, '进入比赛中')
}

async function refreshVideoStatus(): Promise<void> {
  const result = await simGet('/api/metrics')
  if (!result.ok) return
  const data = result.data as { video?: { running?: boolean; source?: string; fps?: number; sentFrames?: number; lambda?: number } }
  const video = data.video
  if (!video) return
  videoStatus.value = video.running
    ? `运行中 · ${video.source ?? ''} · ${video.sentFrames ?? 0} 帧`
    : `未启动 · ${video.source ?? ''}`
  if (video.fps) videoFps.value = video.fps
}

async function startVideo(): Promise<void> {
  const ok = await call(
    '/api/video/start',
    {
      kind: videoKind.value,
      value: videoKind.value === 'test' ? undefined : videoPath.value.trim(),
      fps: videoFps.value,
      bitrateKbps: videoBitrate.value
    },
    '启动图传'
  )
  videoHint.value = ok ? '已开始发送' : '启动失败（看模拟器日志）'
  await refreshVideoStatus()
}

async function stopVideo(): Promise<void> {
  await call('/api/video/stop', {}, '停止图传')
  videoHint.value = '已停止'
  await refreshVideoStatus()
}

onMounted(async () => {
  const result = await simGet('/api/state')
  connected.value = result.status > 0
  const state = result.data as { outposts?: Record<string, { health?: number }>; baseHealth?: Record<string, number>; robots?: Array<{ robotId: number; online?: boolean }> }
  if (state?.robots) {
    const robot = state.robots.find((item) => item.robotId === robotId.value)
    onlineState.value = Boolean(robot?.online)
  }
  await refreshVideoStatus()
  await refreshXp()
  // 跟随模拟器绑定机器人（Origin 切车后自动切换面板）
  xpTimer = window.setInterval(() => { void refreshXp() }, 2000)
})

onUnmounted(() => {
  if (xpTimer) window.clearInterval(xpTimer)
})
</script>

<style scoped>
.demo-console {
  height: 100%;
  overflow: auto;
  padding: 18px 22px 40px;
  background: #070c10;
  color: var(--text, #e6f1f5);
  font: 13px/1.6 'Segoe UI', 'Microsoft YaHei', sans-serif;
}
.demo-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}
.demo-head h2 {
  margin: 0;
  font-size: 20px;
  letter-spacing: 2px;
  color: var(--accent, #35d07f);
}
.demo-head p {
  margin: 4px 0 0;
  color: var(--muted, #7d94a0);
  font-size: 12px;
}
.demo-state {
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  border: 1px solid var(--line, #1e2a33);
}
.demo-state.ok { color: var(--accent, #35d07f); border-color: var(--accent, #35d07f); }
.demo-state.bad { color: #ff7a7a; border-color: #7a2a2a; }

.demo-card {
  margin-bottom: 14px;
  padding: 14px 16px;
  border: 1px solid var(--line, #1e2a33);
  border-radius: 10px;
  background: rgba(10, 17, 22, 0.9);
}
.card-title {
  font-size: 12px;
  letter-spacing: 2px;
  color: var(--accent, #35d07f);
  margin-bottom: 4px;
}
.card-sub {
  color: var(--muted, #7d94a0);
  font-size: 12px;
  margin-bottom: 10px;
}
.grid-2, .grid-3, .grid-4 {
  display: grid;
  gap: 10px 14px;
  margin-bottom: 10px;
}
.grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.grid-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.grid-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--muted, #7d94a0);
}
input, select {
  padding: 7px 9px;
  border: 1px solid var(--line, #1e2a33);
  border-radius: 6px;
  background: #0b131a;
  color: var(--text, #e6f1f5);
  font: inherit;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.btn {
  padding: 7px 14px;
  border: 1px solid var(--line, #1e2a33);
  border-radius: 6px;
  background: #101a22;
  color: var(--text, #e6f1f5);
  cursor: pointer;
  font: inherit;
}
.btn:hover { border-color: var(--accent, #35d07f); }
.btn.primary { border-color: var(--accent, #35d07f); color: var(--accent, #35d07f); }
.btn.danger { border-color: #a13a3a; color: #ff7a7a; }
.btn.ghost { background: transparent; }
.hint { color: var(--muted, #7d94a0); font-size: 12px; }
.demo-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--muted, #7d94a0);
  font-size: 12px;
  padding-top: 4px;
}
</style>
