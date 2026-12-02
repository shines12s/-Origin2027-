# 模拟器

面向自定义终端的本机协议对端：内置 MQTT Broker、比赛世界模型、23 条官方下行发布器、Web 控制台与 HTTP API。

## 端口

| 服务 | 端口 |
| :-- | --: |
| 控制台与 API | 9130 |
| MQTT Broker | 3333 |
| UDP 图传 | 3334（预留） |

## 启动

```bash
pnpm install
pnpm run sim
```

打开 <http://127.0.0.1:9130/>。客户端在 <http://127.0.0.1:9130/client/>（需先 `pnpm run client:build`）。

配置见 `config.yaml`：

| 配置项 | 默认 | 说明 |
| :-- | :-- | :-- |
| `web.host/port` | `127.0.0.1:9130` | 控制台与 API |
| `mqtt.host/port` | `127.0.0.1:3333` | 内置 Broker |
| `protocol.ally_team` | `1` | 终端所属阵营，决定「己方/对方」字段口径 |
| `protocol.bound_robot_id` | `3` | 绑定机器人，供 `RobotDynamicStatus` 与 `RobotModuleStatus` 归属 |
| `demo.auto_start` | `false` | 启动即进入比赛中 |

## 控制台功能

- **比赛**：重置、进入比赛中、暂停、切换视角阵营与绑定机器人
- **基地与前哨**：基地扣血或设值（上限 10000）、前哨击毁、重建 500 并换归属
- **机器人**：扣血、回血、设等级、设弹量、模块在线状态、在线开关
- **阵地控制**：四处阵地的控制方与临时/完全状态，累计控制度清零
- **经济与增益**：金币、累计、科技等级、加密等级、哨兵姿态、能量机关状态
- **事件与雷达**：手动发事件、雷达标记开关
- **日志**：最近 300 条，含 API 调用、上行指令、客户端接入

## HTTP API

所有写操作走 `POST`，返回 `{ ok, state }`。

| 路径 | 参数 |
| :-- | :-- |
| `GET /api/state` | 世界快照 |
| `GET /api/logs` | 最近日志 |
| `POST /api/demo/reset` | 无 |
| `POST /api/demo/start` | 无 |
| `POST /api/demo/pause` | `{ paused }`，省略则取反 |
| `POST /api/demo/base` | `{ side: red\|blue, action: damage\|set, value }` |
| `POST /api/demo/outpost` | `{ site: red\|blue, action: destroy\|rebuild\|health, owner: 1\|2, value }` |
| `POST /api/demo/robot` | `{ robotId, action: damage\|heal\|level\|ammo\|heat\|module\|online, value, key, online }` |
| `POST /api/demo/position` | `{ robotId, x, y, yaw }` |
| `POST /api/demo/control` | `{ zones: { red_outpost: { controller, control }, ... }, reset }` |
| `POST /api/demo/economy` | `{ remaining, total, techLevel, encryptionLevel }` |
| `POST /api/demo/sentry` | `{ posture, runeStatus, runeArms, runeRings }` |
| `POST /api/demo/buff` | `{ robotId, type, level, maxTime }` |
| `POST /api/demo/penalty` | `{ type, seconds, count }` |
| `POST /api/demo/mark` | `{ robotId, marked }` |
| `POST /api/demo/event` | `{ id, param }` |
| `POST /api/demo/view` | `{ allyTeam, boundRobotId }` |
| `POST /api/demo/video` | `{ action: start \| stop }`，用 ffmpeg 发 HEVC 到 UDP 3334 |

## WebSocket

路径 `/ws`，文本帧 JSON：

```text
服务端 → 客户端
{ "type": "hello", "allyTeam": 1, "boundRobotId": 3, "protocolVersion": "RM2027-V1.0.0" }
{ "type": "msg", "topic": "GameStatus", "payload": "<base64 protobuf>" }
{ "type": "error", "message": "..." }

客户端 → 服务端
{ "type": "pub", "topic": "SentryCtrlCommand", "payload": "<base64 protobuf>" }
```

服务端只搬运字节，不解释协议；解码由客户端完成。

## 世界规则

- 基地 10000，前哨 1000，重建 500；
- 控制全部两个前哨阵地每秒 +1 控制度，控制全部两个基地阵地每秒 +3；
- 金币：开局 800，05:59 起每整分 +100，00:59 +300；
- 基地归零立即结算，`end_reason = 1`；时间耗尽按控制度判定，`end_reason = 2`；
- 机器人血量归零进入 40 秒复活读条。

## 键鼠闭环

客户端下发 `KeyboardMouseControl`（75Hz）后，模拟器把它落到绑定机器人上：

- W/S/A/D 平移，Shift 提速
- 鼠标横向改变朝向（`mouse_x × 0.05°`）
- 左键开火：弹量 −1、热量 +10、累计发射 +1

验证脚本：

```bash
node simulator/scripts/verify-input.ts 3336 9132
```

## 测试

```bash
pnpm run test
node simulator/scripts/verify-ws.ts 9130 4
node simulator/scripts/verify-uplink.ts 9130
```
