// 2027 解码链路验证：用真实描述符编码 → 解码 → 走 Origin 的转换器，检查字段是否落到正确位置。
//
// 前置（转换器含 TS 枚举，Node 无法直接剥离类型）：
//   node node_modules/typescript/bin/tsc src/utils/mqtt_protocol.ts \
//     --target es2022 --module esnext --moduleResolution bundler --skipLibCheck --outDir .tmp-verify
// 然后：
//   node scripts/verify-2027-decode.mjs
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const protobuf = require('protobufjs')

const { parseTopicType, convertProtobufData } = await import('../.tmp-verify/mqtt_protocol.js')

const descriptor = JSON.parse(readFileSync(new URL('../src/generated/mqtt-proto.json', import.meta.url), 'utf8'))
const root = protobuf.Root.fromJSON(descriptor)

const results = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  results.push({ name, ok, actual, expected })
}

// 1) topic 解析
check('parseTopicType(GameStatus)', parseTopicType('GameStatus'), 'game_status')
check('parseTopicType(GlobalUnitStatus)', parseTopicType('GlobalUnitStatus'), 'global_unit_status')
check('parseTopicType(RobotModuleStatus)', parseTopicType('RobotModuleStatus'), 'robot_module_status')

// 2) GlobalUnitStatus：2027 的绝对前哨与控制度
const unitType = root.lookupType('GlobalUnitStatus')
const unitPayload = {
  baseHealth: 8123,
  baseStatus: 2,
  baseShield: 1,
  outpost_RHealth: 700,
  outpost_RStatus: 3,
  outpost_BHealth: 0,
  outpost_BStatus: 4,
  enemyBaseHealth: 9999,
  enemyBaseStatus: 2,
  enemyBaseShield: 2,
  enemyOutpostHealth: 1000,
  enemyOutpostStatus: 2,
  robotHealth: [600, 400, 400, 600, 600, 400, 400, 600],
  robotBullets: [10, 20, 30, 40],
  totalDamageAlly: 1234,
  totalDamageEnemy: 5678,
  total_CPAlly: 42,
  total_CPEnemy: 7
}
const unitBytes = unitType.encode(unitPayload).finish()
const unitDecoded = unitType.toObject(unitType.decode(unitBytes), { defaults: true })
const unitConverted = convertProtobufData('global_unit_status', unitDecoded)

check('unit.outpostRHealth', unitConverted.outpostRHealth, 700)
check('unit.outpostRStatus', unitConverted.outpostRStatus, 3)
check('unit.outpostBStatus', unitConverted.outpostBStatus, 4)
check('unit.totalCPAlly', unitConverted.totalCPAlly, 42)
check('unit.robotHealth.length', unitConverted.robotHealth.length, 8)
check('unit.baseHealth', unitConverted.baseHealth, 8123)

// 3) RobotModuleStatus：2027 的 modular_42mm
const modType = root.lookupType('RobotModuleStatus')
const modBytes = modType.encode({
  powerManager: 1,
  rfid: 1,
  lightStrip: 1,
  smallShooter: 1,
  bigShooter: 1,
  uwb: 1,
  armor: 1,
  videoTransmission: 1,
  capacitor: 1,
  mainController: 1,
  modular_42mm: 1
}).finish()
const modDecoded = modType.toObject(modType.decode(modBytes), { defaults: true })
const modConverted = convertProtobufData('robot_module_status', modDecoded)
check('module.modular42mm', modConverted.modular42mm, 1)
check('module.mainController', modConverted.mainController, 1)

// 4) GameStatus 关键字段
const gameType = root.lookupType('GameStatus')
const gameBytes = gameType.encode({
  currentRound: 2,
  totalRounds: 3,
  redScore: 1,
  blueScore: 0,
  currentStage: 4,
  stageCountdownSec: 123,
  stageElapsedSec: 300,
  isPaused: true,
  gameResult: 255,
  endReason: 255
}).finish()
const gameConverted = convertProtobufData('game_status', gameType.toObject(gameType.decode(gameBytes), { defaults: true }))
check('game.currentStage', gameConverted.currentStage, 4)
check('game.stageCountdownSec', gameConverted.stageCountdownSec, 123)
check('game.isPaused', gameConverted.isPaused, true)


// 5) 其余关键消息：静态/动态/事件/雷达/后勤/Buff
function roundtrip(typeName, payload) {
  const type = root.lookupType(typeName)
  const bytes = type.encode(payload).finish()
  return type.toObject(type.decode(bytes), { defaults: true })
}

const staticDecoded = roundtrip('RobotStaticStatus', {
  connectionState: 1,
  fieldState: 1,
  aliveState: 1,
  robotId: 3,
  robotType: 3,
  performanceSystemShooter: 2,
  performanceSystemChassis: 1,
  level: 5,
  maxHealth: 400,
  maxHeat: 300,
  heatCooldownRate: 40,
  maxPower: 60,
  maxBufferEnergy: 60,
  maxChassisEnergy: 100
})
const staticConverted = convertProtobufData('robot_static_status', staticDecoded)
check('static.robotId', staticConverted.robotId, 3)
check('static.maxChassisEnergy', staticConverted.maxChassisEnergy, 100)
check('static.heatCooldownRate', staticConverted.heatCooldownRate, 40)

const dynamicDecoded = roundtrip('RobotDynamicStatus', {
  currentHealth: 210,
  currentHeat: 120.5,
  lastProjectileFireRate: 4.2,
  reserved: 0,
  currentBufferEnergy: 55,
  currentExperience: 120,
  experienceForUpgrade: 550,
  totalProjectilesFired: 33,
  remainingAmmo: 287,
  isOutOfCombat: true,
  outOfCombatCountdown: 7,
  canRemoteHeal: true,
  canRemoteAmmo: false
})
const dynamicConverted = convertProtobufData('robot_dynamic_status', dynamicDecoded)
check('dynamic.currentHealth', dynamicConverted.currentHealth, 210)
check('dynamic.remainingAmmo', dynamicConverted.remainingAmmo, 287)
check('dynamic.isOutOfCombat', dynamicConverted.isOutOfCombat, true)

const eventConverted = convertProtobufData('event', roundtrip('Event', { eventId: 15, param: 'rebuild' }))
check('event.eventId', eventConverted.eventId, 15)
check('event.param', eventConverted.param, 'rebuild')

const radarConverted = convertProtobufData(
  'rader_info_to_client',
  roundtrip('RadarInfoToClient', {
    radarSingleRobotInfo: [
      { targetPosX: 2600, targetPosY: 750, isHighLight: 1 },
      { targetPosX: 2400, targetPosY: 500, isHighLight: 0 }
    ]
  })
)
check('radar.count', radarConverted.radarSingleRobotInfo.length, 2)
check('radar[0].targetPosX', radarConverted.radarSingleRobotInfo[0].targetPosX, 2600)

const logisticsConverted = convertProtobufData(
  'global_logistics_status',
  roundtrip('GlobalLogisticsStatus', {
    remainingEconomy: 800,
    totalEconomyObtained: 1234,
    techLevel: 3,
    encryptionLevel: 1
  })
)
check('logistics.remainingEconomy', logisticsConverted.remainingEconomy, 800)
check('logistics.techLevel', logisticsConverted.techLevel, 3)
let passed = 0
for (const item of results) {
  if (item.ok) {
    passed += 1
  } else {
    console.log(`FAIL ${item.name}: 实际=${JSON.stringify(item.actual)} 期望=${JSON.stringify(item.expected)}`)
  }
}
console.log(`\n${passed}/${results.length} 项通过`)
process.exit(passed === results.length ? 0 : 1)
