// RM2027 自定义终端协议 V1.0.0：指令名、方向、频率。
//
// 事实来源：《RoboMaster 2027 机甲大师高校系列赛通信协议 V1.0.0（20261029）》表 2-1
// 与 §2.2 逐条定义。方向约定：up = 自定义终端 → 服务器，down = 服务器 → 自定义终端。
//
// 频率单位 Hz；triggered 为 true 表示触发式发送，hz 为 0，maxHz 为协议给的频率上限。

export type Direction = "up" | "down";

export interface MessageMeta {
  name: string;
  direction: Direction;
  triggered: boolean;
  hz: number;
  maxHz: number;
}

const DOWN: MessageMeta[] = [
  { name: "GameStatus", direction: "down", triggered: false, hz: 5, maxHz: 0 },
  { name: "GlobalUnitStatus", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "GlobalLogisticsStatus", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "GlobalSpecialMechanism", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "Event", direction: "down", triggered: true, hz: 0, maxHz: 0 },
  { name: "RobotInjuryStat", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "RobotRespawnStatus", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "RobotStaticStatus", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "RobotDynamicStatus", direction: "down", triggered: false, hz: 10, maxHz: 0 },
  { name: "RobotModuleStatus", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "RobotPosition", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "Buff", direction: "down", triggered: true, hz: 1, maxHz: 0 },
  { name: "PenaltyInfo", direction: "down", triggered: true, hz: 0, maxHz: 0 },
  { name: "RobotPathPlanInfo", direction: "down", triggered: true, hz: 0, maxHz: 0 },
  { name: "MapClickInfo", direction: "down", triggered: true, hz: 0, maxHz: 0 },
  { name: "RadarInfoToClient", direction: "down", triggered: true, hz: 0, maxHz: 0 },
  { name: "CustomByteBlock", direction: "down", triggered: false, hz: 50, maxHz: 0 },
  { name: "TechCoreMotionStateSync", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "RobotPerformanceSelectionSync", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "RuneStatusSync", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "SentryStatusSync", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "DartSelectTargetStatusSync", direction: "down", triggered: false, hz: 1, maxHz: 0 },
  { name: "SentryCtrlResult", direction: "down", triggered: true, hz: 0, maxHz: 0 },
];

const UP: MessageMeta[] = [
  { name: "KeyboardMouseControl", direction: "up", triggered: false, hz: 75, maxHz: 0 },
  { name: "CustomControl", direction: "up", triggered: false, hz: 75, maxHz: 0 },
  { name: "MapClickCmd", direction: "up", triggered: true, hz: 0, maxHz: 2 },
  { name: "AssemblyCommand", direction: "up", triggered: true, hz: 0, maxHz: 10 },
  { name: "RobotPerformanceSelectionCommand", direction: "up", triggered: true, hz: 0, maxHz: 10 },
  { name: "CommonCommand", direction: "up", triggered: true, hz: 0, maxHz: 10 },
  { name: "RuneActivateCommand", direction: "up", triggered: true, hz: 0, maxHz: 10 },
  { name: "DartCommand", direction: "up", triggered: true, hz: 0, maxHz: 10 },
  { name: "SentryCtrlCommand", direction: "up", triggered: true, hz: 0, maxHz: 10 },
];

export const MESSAGES: readonly MessageMeta[] = [...DOWN, ...UP];

export const DOWNLINK_TOPICS: readonly string[] = DOWN.map((m) => m.name);
export const UPLINK_TOPICS: readonly string[] = UP.map((m) => m.name);

export function metaOf(name: string): MessageMeta | undefined {
  return MESSAGES.find((m) => m.name === name);
}
