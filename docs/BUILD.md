# 构建与运行

## 环境

| 依赖 | 版本 | 用途 |
| :-- | :-- | :-- |
| Node.js | ≥ 22（本仓库在 24 上验证） | 运行模拟器、构建客户端、跑测试 |
| pnpm | ≥ 9 | 依赖管理 |
| 浏览器 | Chromium 系或 Edge | 打开客户端；需要支持 WebSocket 与 ES2023 |

不需要 Rust 与 Tauri 即可运行浏览器版客户端。要做桌面版时再加 Tauri。

## 安装

```bash
pnpm install
```

注意：本仓库的 `node_modules` 使用 hoisted 布局（`.npmrc` 里写死了 `node-linker=hoisted`），否则 Vite 8 与 aedes 的深层依赖在 Windows 上会解析失败。

## 构建客户端

```bash
pnpm run client:build      # 产物在 client/dist
```

产物由模拟器在 `/client/` 路径下托管，`vite.config.ts` 里的 `base` 必须是 `/client/`，否则静态资源 404。

## 启动模拟器

```bash
pnpm run sim
```

默认监听 `127.0.0.1:9130`（控制台）、`127.0.0.1:3333`（MQTT）。配置在 `simulator/config.yaml`，也可用环境变量指定另一份：

```powershell
$env:SIMULATOR_CONFIG = "C:\path\to\config.yaml"
```

## 开发模式

```bash
pnpm run client:dev
```

Vite 起在 5173，`/ws` 与 `/api` 代理到 9130。改 `.vue` 文件即时刷新。

## 检查与测试

```bash
pnpm run check                                  # tsc --noEmit，0 错误
pnpm run test                                   # 37 项单测
node simulator/scripts/verify-ws.ts 9130 4      # 下行：15 类 topic 到达
node simulator/scripts/verify-uplink.ts 9130    # 上行：回包正确
```

## 常见问题

| 现象 | 原因 | 处理 |
| :-- | :-- | :-- |
| `Cannot find package 'rolldown'` 或 `aedes-packet` | 依赖被 pnpm 隔离安装 | 删掉 `node_modules` 后 `pnpm install --node-linker=hoisted` |
| 客户端打开空白 | 未构建或构建在错误路径 | 先 `pnpm run client:build`，再访问 `/client/` |
| 界面显示「已断开」 | 模拟器未启动或 9130 被占用 | 启动模拟器；端口占用时改 `config.yaml` |
| 数字长时间不变且标记过期 | 模拟器停了或比赛未开始 | 控制台点「进入比赛中」 |
| 打开模拟器控制台没数据 | 浏览器缓存了旧 `app.js` | 强制刷新 |
