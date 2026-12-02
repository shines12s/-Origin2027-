# 架构与数据流

```mermaid
flowchart LR
    subgraph 模拟器 9130
        W[World 权威世界] --> PUB[Publisher 报文生成]
        PUB --> BR[MQTT Broker 3333]
        BR --> OBS[观察者客户端]
        OBS --> WS[WebSocket /ws]
        API[HTTP /api/demo/*] --> W
        PANEL[Web 控制台] --> API
    end
    subgraph 客户端
        WS --> DEC[Codec 解码]
        DEC --> NORM[归一化 2027 语义]
        NORM --> STORE[TerminalStore 状态与时间戳]
        STORE --> VIEW[Vue 界面]
        VIEW --> CMD[指令面板]
        CMD --> WS
    end
    EXT[Tauri 或 Node 客户端] -.MQTT 3333.-> BR
```

## 为什么浏览器客户端走 WebSocket

官方链路是 MQTT over TCP `192.168.12.1:3333` 加上 UDP `3334` 图传。浏览器既不能开裸 TCP，也不能收 UDP，所以模拟器在同一进程里同时挂着 MQTT Broker 与 WebSocket：

- WebSocket 只搬运 protobuf 原始字节，服务端不解释协议；
- 客户端用与模拟器完全相同的一份 `.proto` 解码，协议实现仍在客户端；
- 桌面版（Tauri + Rust）可以把传输层换成 `rumqttc` 直连 3333，`packages/core` 不需要改动。

这条替代路径只影响传输，不影响协议。

## 数据分层

| 层 | 位置 | 职责 |
| :-- | :-- | :-- |
| 契约层 | `packages/core/src/protocol` | 32 条指令名、方向、频率；protobuf 解析与编解码；未知字段与未知消息名拒绝 |
| 模型层 | `packages/core/src/model` | 2027 状态模型：比赛、基地、前哨、机器人、经济、控制度、事件 |
| 归一化层 | `packages/core/src/normalize` | 23 条下行 → 状态，集中处理旧版与 2027 的语义差异 |
| 规则层 | `packages/core/src/rules` | λ、复活读条、兑换价目、控制度增速、堡垒储备等公式 |
| 状态层 | `packages/core/src/state` | 状态仓库、每 topic 时间戳、TTL 过期、订阅通知 |
| 视图层 | `packages/core/src/selectors.ts` | 派生视图模型，界面只读这里 |
| 世界层 | `simulator/src/world.ts` | 模拟器权威状态与规则推进 |
| 报文层 | `simulator/src/publisher.ts` | 世界 → 23 条官方下行，含红蓝视角换算 |

## 关键口径

官方字段里混着三种口径，归一化层必须区分，否则界面会显示错误归属。

| 口径 | 字段 | 处理 |
| :-- | :-- | :-- |
| 相对口径 | `base_health`、`enemy_base_health`、`robot_health` | 按终端所属阵营解释 |
| 绝对口径 | `outpost_R_health`、`outpost_B_health` 与对应 status | R 恒为开局红方一侧，与终端阵营无关 |
| 反向口径 | `base_shield` 与 `enemy_base_shield` | 两者编号含义相反：己方 1 表示己方完全控制，对方 1 表示被对方完全控制 |

机器人血量固定 8 个元素，顺序为己方 1/3/4/7 后对方 1/3/4/7。

## 频率

| 指令 | 频率 | 位置 |
| :-- | --: | :-- |
| GameStatus | 5Hz | 模拟器 200ms 定时器 |
| RobotDynamicStatus | 10Hz | 100ms 定时器 |
| GlobalUnitStatus / GlobalLogisticsStatus / RobotStaticStatus / RobotPosition / RadarInfoToClient | 1Hz | 1000ms 定时器 |
| Event / PenaltyInfo / RobotInjuryStat / Buff | 触发式 | 世界状态变化时立即发 |

## 上行与图传

两条链路的共同原则：节奏由本地定拍决定，绝不让网络反压操作手。

| 模块 | 位置 | 职责 |
| :-- | :-- | :-- |
| 定拍器 | `packages/core/src/uplink/scheduler.ts` | 按绝对时间排下一拍；落后超过一拍就重新对齐，不补发 |
| 键鼠闭环 | `packages/core/src/uplink/controlLoop.ts` | 75Hz 增量合并、单拍限幅、空闲心跳、失焦清零 |
| DOM 适配 | `packages/core/src/uplink/domInput.ts` | 事件翻译；用按下集合重算掩码，避免左右同名键互相清除 |
| 定频通道 | `packages/core/src/uplink/pacedChannel.ts` | 只保留最新值的有界发送 |
| 扩展通道 | `packages/core/src/uplink/customControl.ts` | 30 字节载荷与 75Hz 上限校验 |
| 码流解析 | `packages/core/src/video/bitstream.ts` | Annex-B 切分、SPS 解析、hvcC 构造、RFC 6381 codec 串 |
| 能力探测 | `packages/core/src/video/hevcSupport.ts` | WebCodecs 硬解探测与三级降级决策 |
| 解码器 | `packages/core/src/video/hevcDecoder.ts` | 关键帧门禁、背压丢帧、参数集变更重配 |

图传样本与解析测试用 ffmpeg 生成的 `packages/core/test/fixtures/sample.h265`，不依赖手工拼的 SPS。

## 未实现

| 项 | 原因 | 留给谁 |
| :-- | :-- | :-- |
| UDP 3334 图传接入 | 码流层已就绪（`video/`），缺的是 UDP 收包与 Tauri 侧接线 | Tauri 版客户端 |
| 键鼠上行接线 | 定拍与限流层已就绪（`uplink/`），缺 MQTT 直连与实机确认 | 实机联调 |
| 雷达线格式切换 | 官方 §2.2.19 声明不合法，存在嵌套与扁平两种读法 | 见 `packages/core/src/protocol` 与协议说明 |
