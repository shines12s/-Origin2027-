# 协议映射

协议基准：《RoboMaster 2027 机甲大师高校系列赛通信协议 V1.0.0（20261029）》第 2 章。传输为 MQTT，服务器 `192.168.12.1:3333`，终端 `192.168.12.2`，topic 为指令名，最高 qos 1，Protobuf v3（≥ 3.15）。

## 下行 23 条

标记「深」的 12 条在 `normalize/downlink.ts` 里落到状态字段；其余保留原始报文与时间戳，界面需要时从 `raw` 取。

| 指令 | 频率 | 客户端用途 | 处理 |
| :-- | --: | :-- | :-- |
| GameStatus | 5Hz | 阶段、倒计时、比分、结算原因 | 深：阶段映射为 phase，非结算阶段把 result 与 end_reason 强制为 255 |
| GlobalUnitStatus | 1Hz | 基地、前哨、8 槽血量、控制度 | 深：三个口径分别换算 |
| GlobalLogisticsStatus | 1Hz | 金币、累计金币、科技等级、加密等级 | 深 |
| GlobalSpecialMechanism | 1Hz | 阵地激活计时 | 深：保留符号，负值表示对方推进 |
| Event | 触发 | 事件流 | 深：event_id 1–16 文案表 |
| RobotInjuryStat | 触发 | 受伤统计 | 原始 |
| RobotRespawnStatus | 1Hz | 复活读条 | 原始 |
| RobotStaticStatus | 1Hz | 等级、血量上限、热量上限、冷却、功率 | 深 |
| RobotDynamicStatus | 10Hz | 当前血量、热量、缓冲能量、弹量、脱战 | 深：无 robot_id，按绑定机器人归属 |
| RobotModuleStatus | 1Hz | 11 个模块状态 | 深：同样按绑定归属 |
| RobotPosition | 1Hz | 地图坐标与朝向 | 深 |
| Buff | 触发后 1Hz | 增益列表 | 深：同类型覆盖 |
| PenaltyInfo | 触发 | 判罚 | 深：并入事件流 |
| RobotPathPlanInfo | 触发 | 哨兵路径 | 原始 |
| MapClickInfo | 触发 | 地图标记回显 | 原始 |
| RadarInfoToClient | 触发 | 雷达 8 个目标 | 原始：界面按 8 槽顺序取坐标与标识 |
| CustomByteBlock | 50Hz | 机器人自定义数据 | 原始 |
| TechCoreMotionStateSync | 1Hz | 科技核心状态 | 原始 |
| RobotPerformanceSelectionSync | 1Hz | 性能体系 | 原始 |
| RuneStatusSync | 1Hz | 能量机关状态 | 原始 |
| SentryStatusSync | 1Hz | 哨兵姿态 | 原始 |
| DartSelectTargetStatusSync | 1Hz | 飞镖目标与闸门 | 原始 |
| SentryCtrlResult | 触发 | 哨兵指令回执 | 原始 |

## 上行 9 条

| 指令 | 频率 | 客户端入口 | 模拟器行为 |
| :-- | --: | :-- | :-- |
| KeyboardMouseControl | 75Hz | 未接线（需实机） | 计数 |
| CustomControl | 75Hz | 指令面板，≤ 60 字节 | 计数 |
| MapClickCmd | 触发 | 指令面板，坐标单位米 | 回发 MapClickInfo |
| AssemblyCommand | ≤ 10Hz | 指令面板未接线 | operation 1 时科技等级 +1，发 Event 15 |
| RobotPerformanceSelectionCommand | ≤ 10Hz | 指令面板 | 更新性能体系并同步 |
| CommonCommand | ≤ 10Hz | 指令面板 | 兑换扣金币、确认复活回满血 |
| RuneActivateCommand | ≤ 10Hz | 指令面板 | 能量机关进入正在激活，发 Event 4 |
| DartCommand | ≤ 10Hz | 指令面板 | 回发 DartSelectTargetStatusSync；确认发射时按目标击毁前哨或扣基地血，发 Event 9 |
| SentryCtrlCommand | ≤ 10Hz | 指令面板 | 回发 SentryCtrlResult；7–12 切换姿态，5 复活哨兵 |

## 关键字段口径

### 机器人血量 8 槽

`robot_health` 固定 8 个元素，顺序为己方 1/3/4/7 后对方 1/3/4/7。红方终端解析为己方 `[1,3,4,7]`、对方 `[101,103,104,107]`；蓝方终端相反。

### 前哨两处

`outpost_R_health` 与 `outpost_B_health` 按场地位置固定：R 恒为开局红方一侧，B 恒为开局蓝方一侧。对应的 status 从终端视角编码：1 己方完全控制、2 己方临时控制、3 对方临时控制、4 对方完全控制。归属由完全控制决定，临时控制不改变归属。

前哨血量上限 1000，被击毁后重建为 500，归属切换。

### 基地两个字段的编号反向

| 字段 | 1 的含义 | 2 的含义 |
| :-- | :-- | :-- |
| `base_shield` | 被己方完全控制 | 被对方临时控制 |
| `enemy_base_shield` | 被对方完全控制 | 被己方临时控制 |

两个字段的字段名都叫 shield，语义是阵地控制状态。把 1 当成护盾值，或者在两个字段上用同一套映射，会让控制度面板算错。

### 结算字段

`game_result` 与 `end_reason` 仅在 `current_stage = 5`（比赛结算中）有意义，其余时间官方约定发送 255。`end_reason` 7 项：1 基地被摧毁、2 控制度、3 全队总攻击伤害、4 全队总剩余血量、5 平局、6 异常终止、7 主裁判判定。

### 雷达

官方 §2.2.19 的代码块写作 `repeated uint32 RadarSingleRobotInfo;`，缺字段号，声明本身不合法。本实现按字段表的结构化描述处理为嵌套消息，每个目标含 `target_pos_x`（cm）、`target_pos_y`（cm）、`is_high_light`（0 无、1 有、2 有但定位模块离线）。

### UDP 图传

端口 3334，60 帧、1920×1080、HEVC，无重传。每包前 8 字节为大端：帧编号 2 字节、帧内分片序号 2 字节、当前帧总字节数 4 字节；单包上限 1400 字节，负载 1392 字节。本仓库尚未实现收发。
