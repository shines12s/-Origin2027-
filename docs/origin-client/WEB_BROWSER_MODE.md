# 浏览器模式（完整 OriginClient Vue 界面）

> 目标：不启动 Tauri / Rust，直接把 `origin-client-full/src` 的**原版 Vue 界面**跑在浏览器里。
> 后端复用 `origin-client-lite` 的 Node 服务（MQTT broker/client、UDP 接收、MJPEG、模拟器）。

## 1. 原理

原版前端只通过 `src/api-shim.ts` 接触 Tauri：

```ts
import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
```

浏览器模式新增 `src/web-tauri.ts`，并在 `vite.config.ts` 里把上面两个模块别名到它：

| Tauri | 浏览器 |
|---|---|
| `invoke('mqtt_connect')` | `POST /api/mqtt/connect` |
| `invoke('udp_stream_start')` | `POST /api/udp/start` → MJPEG URL |
| `listen('mqtt-message-batch')` | SSE `event: mqtt-message-batch` |
| `listen('udp-stream-stats')` | SSE `event: udp-stream-stats` |
| `Channel` | no-op（视频走 `<img src="/video.mjpg">`） |

`origin-client-lite/server/web-api.mjs` 提供配置、HUD、DashboardConfig、图形库、MQTT、UDP 的 HTTP 端点。
`origin-client-full/src/api-shim.ts`、`mqttDecoder.worker.ts`、Pinia、HUD、组件全部保持原样。

## 2. 启动

```powershell
cd C:\Users\HUAWEI\Documents\deepseek-harness\default-workspace
.\start-full-web.cmd
```

会打开两个窗口：

1. `OriginClient Backend`：`node server/index.mjs --with-sim`（8080/3333/3334）
2. `OriginClient Full UI`：Vite dev server（1420）

浏览器打开：<http://127.0.0.1:1420/>

## 3. 本地联调默认值

- MQTT：`mqtt://127.0.0.1:3333`
- UDP：`0.0.0.0:3334`
- 当前机器人：由服务器 `RobotStaticStatus.robotId=3` 自动选中红方 3 号步兵
- 视频：Python 模拟器发送 JPEG → 8B 头分片 → Node 重组 → `http://127.0.0.1:8080/video.mjpg`
- Dashboard 进入后自动连接 UDP，省去手动点“连接”

## 4. 静态截图模式

```text
http://127.0.0.1:1420/?static=1
```

视频改用 `/api/frame.jpg` 单帧而不是 MJPEG 长连接，方便无头浏览器/CDP 截图。

## 5. 文件改动清单

- `origin-client-full/src/web-tauri.ts`（新增）：Tauri → HTTP/SSE 适配
- `origin-client-full/vite.config.ts`：`@tauri-apps/api/*` 别名、忽略截图/临时目录
- `origin-client-full/src/views/Dashboard.vue`：本地演示自动连接 UDP；空 `src` 不再请求页面 URL
- `origin-client-full/src/components/Dashboard/constants.ts`：默认 broker 改为 `127.0.0.1:3333`
- `origin-client-lite/server/web-api.mjs`（新增）：配置/HUD/Dashboard/图形/MQTT/UDP Web API
- `origin-client-lite/server/index.mjs`：挂载 web API，新增命名 SSE 事件（mqtt 批量、状态、UDP 统计）
- `origin-client-lite/server/h265-decoder.mjs`（新增）：FFmpeg 常驻进程把 H.265 解成 JPEG
- `origin-client-lite/start-external.cmd`（新增）：external-broker 模式
- `start-full-web.cmd`（新增）：一键启动后端 + 完整 Vue UI
- `start-full-h265.cmd`（新增）：模拟器 v2 + 后端 H.265 解码 + 完整 UI

## 6. H.265 完整链路

```powershell
.\start-full-h265.cmd
```

```
origin-simulator-v2 :9130
  test1.mp4 -> FFmpeg libx265 (aud=1) -> UDP 8B 分片 :3334
        │
        ▼
origin-client-lite :8080 external broker
  MQTT client <- :3333 (aedes)
  UDP 重组 -> h265-decoder.mjs -> FFmpeg -> JPEG
        │
        ▼
MjpegBroadcaster /video.mjpg -> origin-client-full :1420 <img>
```

验证结果：H.265 接收约 29–30 fps，MJPEG 输出稳定，完整 Vue UI 显示真实赛场视频。

## 7. 已知限制

1. AI 检测 / Pipe / SHM 在浏览器里是桩；原版 UI 的相关按钮会提示不可用。
2. 机器人头像只有 `red_teammate_avatar_hero.png`，其它机器人头像 404；这是原仓库素材范围。
3. 模拟器只发布当前机器人（3 号步兵）的完整静态/动态数据；其它机器人只更新全局血量/弹量。
4. MQTT：Lite 模式使用内置最小 broker，H.265 模式使用模拟器 v2 的 aedes；两者都不是完整 Mosquitto，QoS 2/TLS/保留消息未实现。
5. 原版 UI 的 CS 架构假设 Tauri 文件系统可写；浏览器模式把 HUD/Dashboard 写入 `origin-client-full/resources`，本地可写。
