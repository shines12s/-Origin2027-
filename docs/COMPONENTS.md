# 组件说明

## client

```text
client/
├─ index.html
├─ public/protos/            官方上下行 proto，客户端运行时加载
└─ src/
   ├─ main.ts                入口，拉起 WebSocket 客户端
   ├─ App.vue                三栏布局
   ├─ style.css              主题与通用样式
   ├─ components/
   │  ├─ StatusBar.vue       阶段、倒计时、局号、比分、链路
   │  ├─ BuildingPanel.vue   双方基地与前哨（血量、护甲、归属、控制档位）
   │  ├─ ControlPanel.vue    累计控制度、差值、增速、λ、特殊机制计时
   │  ├─ RadarMap.vue        28m × 15m 战术地图：机器人位置朝向 + 雷达 8 个目标
   │  ├─ EventFeed.vue       事件流（event_id 1–16 与判罚）
   │  ├─ RobotGrid.vue       8 台机器人血条与弹药
   │  ├─ RobotDetail.vue     选中机器人的热量、冷却、功率、缓冲能量、11 个模块状态
   │  ├─ CommandPanel.vue    上行指令：飞镖、哨兵、通用、地图标记、自定义数据、性能体系、能量机关
   │  └─ LinkPanel.vue       链路状态、各 topic 到达时间、过期列表、错误
   ├─ protocol/loadCodec.ts  fetch proto 文本并构建编解码器
   ├─ store/game.ts          TerminalStore 的 Vue 响应式包装
   └─ transport/wsTransport.ts WebSocket 传输与自动重连
```

界面只读 `packages/core/src/selectors.ts` 输出的视图模型，不自行计算规则。

## simulator

```text
simulator/
├─ config.yaml               Web、MQTT、视角、演示开关
├─ public/                   控制台：index.html / app.js / styles.css
├─ src/
│  ├─ server.ts              HTTP + WebSocket + 上行处理 + 定时发布
│  ├─ broker.ts              aedes MQTT Broker
│  ├─ world.ts               权威世界：血量、建筑、阵地、经济、Buff、受伤
│  ├─ publisher.ts           世界 → 23 条官方下行（含红蓝视角换算）
│  ├─ config.ts              YAML 配置加载
│  └─ headless.ts            命令行客户端，用于不打开浏览器时排查
├─ scripts/
│  ├─ verify-ws.ts           下行链路验证
│  └─ verify-uplink.ts       上行指令与回包验证
└─ test/
   ├─ world.test.ts          规则数值：基地、前哨、控制度、金币、复活
   └─ publisher.test.ts      报文口径：8 槽顺序、基地字段反向、前哨绝对口径、雷达顺序
```

## packages/core

```text
packages/core/src/
├─ protocol/topics.ts        32 条指令名、方向、频率
├─ protocol/codec.ts         浏览器与 Node 共用解析器
├─ protocol/codec-node.ts    Node 侧读取 protos 目录
├─ model/types.ts            状态模型与常量（ID 表、8 槽顺序、枚举文案、λ）
├─ normalize/downlink.ts     下行 → 状态
├─ rules/calc.ts             规则公式
├─ state/store.ts            状态仓库、TTL、订阅
├─ selectors.ts              派生视图
└─ transport/                WebSocket 消息类型与 base64
```

## 参考但不照搬的部分

| 来源 | 借鉴 | 未采纳 |
| :-- | :-- | :-- |
| 后端框架仓库 | proto 定义、32 条指令表、雷达双线格式的取舍 | 其业务语义与图传实现未接入本仓库 |
| 客户端开源仓库 | 四层分层、每个字段带时间戳与过期遮蔽、未知 topic 拒绝 | 其旧版形状的阵容与空中支援字段 |
| 三篇实战文章 | 双视频链路思路、事件驱动切屏、模拟器必要性 | 各队的私有消息约定与规则表 |
