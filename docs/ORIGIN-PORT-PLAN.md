# Origin 客户端迁移计划（Tauri + Rust + AI Server）

基准材料：`OriginSuite-v1.0.0.zip`（发布包 + 源码）、上游 `shines12s/Arestshine`、本项目现有的 `packages/core`（RM2027 协议契约层）。

## 一、材料盘点结论

| 部分 | 实际内容 | 与预期的差异 |
| :-- | :-- | :-- |
| `01-Origin/Source` | Vue 3 + Vite 前端，`src-tauri` 为 Tauri 2 + Rust（rumqttc、UDP 图传、命名管道 AI、libde265 软解） | 缺 `src-tauri/vendor/`（libde265 C++ 源码），直接 `cargo build` 会在编译阶段失败 |
| `02-Simulator` | Node.js + aedes + protobufjs 的网页模拟器 | 不是 Qt 版，没有 Qt 依赖 |
| `03-AI-Server` | Python 推理服务 + `armor.onnx` / `car.onnx` | `python-packages/` 在包内为空，`onnxruntime` 需另装 |

上游仓库同样不含 `vendor/`，说明它是本地补齐后打包的。

## 二、已完成

1. **AI Server 与模型进仓库**：`ai-server/` 下已有 `server/`、`model/`、`test_model.py`；`onnxruntime 1.32.0` 解包到 `ai-server/python-packages/`，离线可用。
   - 自检：`sample.jpg` 1280×720 → 检出 3 个目标（装甲 R1 置信度 0.339，车辆 0.830 / 0.826），CPU 推理约 0.8 秒。
2. **补齐 libde265 源码**：从 `strukturag/libde265 v1.0.15` 取 33 个核心 `.cc`、3 个 x86 `.cc`、`extra/win32cond.c`，并补 `vendor/libde265/config.h`（最小宏集）与 `de265-version.h`。
   - 结果：`cargo check --offline` 通过（1 分 19 秒，复用 `oc-target`）。
3. **工具链确认**：rustc/cargo 1.99.1 + MSVC（`D:\visual studio`）+ WebView2 157 均可用；crates.io 直连不可达，但本地 registry 缓存 723 MB 覆盖 Tauri 全量依赖，`--offline` 可编译。

## 三、环境限制

DSH 的 Windows 沙箱禁止子进程管道，Vite 在 Windows 上会调用 `exec` 解析真实路径，因此 `vite build` 与 `tauri build` 在沙箱内必然 `spawn EPERM`。这两步必须在普通终端里执行，见 `build-origin.cmd`。

## 四、里程碑

### M1 基座可跑（进行中）

- 以 `origin-client-full`（同源、含 vendor 与 node_modules）为工作树；
- 普通终端执行 `build-origin.cmd`，产出 `OriginClientRustVersion.exe`；
- 验收：程序启动、连接本地模拟器 3333、显示图传。

### M2 协议换到 RM2027

| 文件 | 改动 |
| :-- | :-- |
| `src/generated/mqtt-proto.json` | 由本项目 `protos/` 重新生成（32 条，去掉 4 条已删除指令） |
| `src/utils/mqtt_protocol.ts` | 重写接口与枚举：`end_reason` 7 项、`event_id` 16 项、`outpost_*_status` 四档、`base_shield` 语义、`robot_health` 8 槽 |
| `src/utils/mqtt_protocol_constants.ts` | `CurrentStage` 不变；删 `AirSupport*`、`DeployMode*`；新增 `EndReason`、`OutpostControl` |
| `src/store/modules/mqtt_data.ts` | 血量 8 槽落位、前哨绝对口径、基地两字段反向、控制度取自 `total_CP_*` |

### M3 面板对齐 2027

- 阵容：1 重装 / 3、4 步兵 / 7 哨兵 / 8 飞镖 / 9 雷达，删除英雄、工程、2 号、5 号入口；
- 基地 10000、前哨 1000 与重建 500、归属与四档控制；
- 控制度面板：累计、差值、增速、阵地明细；
- 旧功能：英雄部署模式、空中支援的按钮与快捷键全部移除。

### M4 AI 检测接入

- `ai-server/server/pipe_server.py` 以命名管道 `\\.\pipe\OriginDetectionPipe` 运行；
- 客户端 Rust 侧 `shm_bridge` 已有 pipe 客户端，路径与协议保持不变；
- 验收：视频画面叠加检测框与类别。

### M5 模拟器

- 对齐包内功能：UDP HEVC 图传发送、32 条消息编辑器、推荐场景；
- 是否改成 Tauri 外壳待确认（见待确认项）。

## 五、待确认

1. **模拟器的目标形态**：包内模拟器是 Node 网页版，不存在 Qt 版本。选项：
   - A：保留 Node 内核，加 Tauri 桌面外壳（改动小，仍是 Node 跑逻辑）；
   - B：把世界模型、MQTT Broker、报文生成用 Rust 重写，做成纯 Tauri 应用（改动大，但符合「Rust 版」字面要求）；
   - C：只对齐包内功能（图传、编辑器、推荐场景），形态不变。
2. **客户端基座**：以 Origin 源码为基座改编（保留原作者信息与 LICENSE），还是用本项目 `packages/core` 自己写界面。前者能复刻屏幕表现，后者可控性高但工作量大。
