# RM2027 自定义终端 · 模拟器与共享协议层

RoboMaster 2027 自定义终端的模拟器与共享契约层。协议基准为《RoboMaster 2027 机甲大师高校系列赛通信协议 V1.0.0（20261029）》第 2 章，规则基准为《比赛规则手册 V1.0.0（20261015）》，代码基线取自 RM2027 后端框架仓库。

桌面客户端已迁到 [../origin-2027](../origin-2027/README.md)（Tauri 2 + Vue 3），它复用本目录的 `packages/core`。

```text
simulator/     Node.js 模拟器：MQTT Broker + 世界模型 + Web 控制台
packages/core/ 两端共用的协议契约层（32 条指令、状态模型、归一化、规则公式）
protos/        官方 §2.2 上下行 proto（取自后端框架仓库，MIT）
tools/         协议描述符生成
docs/          架构、组件、构建、协议说明
```

## 能力范围

只实现官方协议：32 条指令、官方字段、官方枚举。

| 方向 | 覆盖 |
| :-- | :-- |
| 下行 23 条 | 客户端订阅全部 23 条，其中 12 条做深度归一化，其余保留原始报文与时间戳 |
| 上行 9 条 | 客户端可发 8 条，模拟器逐条处理并回包（`SentryCtrlResult`、`DartSelectTargetStatusSync`、`Event`、经济变化） |
| 图传 | 暂未实现，见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 的未实现清单 |

协议里没有的字段一个不做：机库与空中单元不展示，飞镖与雷达在阵容里标「无遥测」。

## 端口

| 服务 | 端口 |
| :-- | --: |
| 模拟器控制台 | 9130 |
| MQTT Broker | 3333 |
| UDP 图传（预留） | 3334 |

## 快速开始

```bash
pnpm install
pnpm run sim              # 启动模拟器（控制台 http://127.0.0.1:9130/）
```

客户端在 [../origin-2027](../origin-2027/README.md)，构建后启动 exe 即连 `127.0.0.1:3333`。

> 控制台打不开时先确认 9130 在监听；模拟器没启动时会直接连接失败。

## 验证

```bash
pnpm run check            # tsc 类型检查
pnpm run test             # 37 项单测：规则公式、协议契约、归一化、世界模型、报文生成
node simulator/scripts/verify-ws.ts 9130 4       # 下行链路
node simulator/scripts/verify-uplink.ts 9130     # 上行指令与回包
```

## 文档

- [架构与数据流](docs/ARCHITECTURE.md)
- [组件说明](docs/COMPONENTS.md)
- [构建与运行](docs/BUILD.md)
- [协议映射](docs/PROTOCOL.md)
- [模拟器说明](simulator/README.md)
