// 核对 Origin 的默认订阅表与 2027 下行清单是否一致。
import { readFileSync } from 'node:fs'

const descriptor = JSON.parse(
  readFileSync(new URL('../src/generated/mqtt-proto.json', import.meta.url), 'utf8')
)
const downlink = Object.keys(descriptor.nested)
  .filter((name) => /^(GameStatus|GlobalUnitStatus|GlobalLogisticsStatus|GlobalSpecialMechanism|Event|RobotInjuryStat|RobotRespawnStatus|RobotStaticStatus|RobotDynamicStatus|RobotModuleStatus|RobotPosition|Buff|PenaltyInfo|RobotPathPlanInfo|RadarInfoToClient|CustomByteBlock|TechCoreMotionStateSync|RobotPerformanceSelectionSync|RuneStatusSync|SentryStatusSync|DartSelectTargetStatusSync|SentryCtrlResult|MapClickInfo)$/.test(name))
  .sort()

const constants = readFileSync(new URL('../src/components/Dashboard/constants.ts', import.meta.url), 'utf8')
const block = constants.slice(constants.indexOf('topics: ['), constants.indexOf(']', constants.indexOf('topics: [')))
const subscribed = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()

const missing = downlink.filter((name) => !subscribed.includes(name))
const extra = subscribed.filter((name) => !downlink.includes(name))

console.log(`2027 下行 ${downlink.length} 条，默认订阅 ${subscribed.length} 条`)
console.log('缺少:', missing.length ? missing.join(', ') : '无')
console.log('多余:', extra.length ? extra.join(', ') : '无')
process.exit(missing.length === 0 && extra.length === 0 ? 0 : 1)
