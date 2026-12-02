# Linux 构建与运行（RM2027 版）

本文对应已完成 2027 协议改造的 `origin-client-full`。Windows 见仓库根 `README.md` 的安装包一节。

## 结论先说

这套 Rust 代码本身已经是跨平台的，2027 改造没有引入任何 Windows 专属依赖：

| 能力 | Windows | Linux |
| :-- | :-- | :-- |
| 帧共享内存 | `CreateFileMappingW` / `MapViewOfFile`（`shm_bridge.rs`） | Unix 域套接字路径（同文件 `#[cfg(not(windows))]` 分支） |
| GPU 解码 | d3d11va → dxva2 → qsv → cuda | vaapi → qsv → cuda（`video_decoder/gpu.rs`） |
| 软件解码 | 内置 libde265（MSVC 编译） | 内置 libde265（`build.rs` 的 linux 分支用 g++） |
| ffmpeg 可执行名 | `ffmpeg.exe` | `ffmpeg` |
| AI 检测 IPC | 命名管道 | Unix 域套接字（Python 侧同样支持） |

## 依赖

```bash
sudo apt-get install -y --no-install-recommends \
  build-essential curl wget file pkg-config xz-utils tar \
  libssl-dev libayatana-appindicator3-dev libwebkit2gtk-4.1-dev \
  libsoup-3.0-dev libjavascriptcoregtk-4.1-dev librsvg2-dev \
  libgtk-3-dev libglib2.0-dev ca-certificates git ffmpeg
```

## 构建

仓库已附带一键脚本：

```bash
bash scripts/build-linux-client.sh                 # GPU 版
VARIANT=cpu bash scripts/build-linux-client.sh     # CPU 版
SKIP_DEPS=1 bash scripts/build-linux-client.sh     # 已装好依赖时跳过 apt
```

产物：

```
src-tauri/target/release/OriginClientRustVersion   # ELF 可执行
dist/                                              # 前端产物
build-lite/OriginClient-Linux*.tar.gz              # 打包结果
```

## 2027 协议相关的注意点

1. **proto 只有一份**：`UDP-MQTT Server/proto/messages.proto` 已替换为 2027 合并版（单包 `rm2027`，32 条）。
   构建前脚本会跑 `npm run generate:mqtt-proto` 重新生成 `src/generated/mqtt-proto.json`，不要在 Linux 上继续用旧的 2026 JSON。
2. **验证命令**（Linux 上同样可跑）：

   ```bash
   npm run verify:mqtt-proto
   node scripts/verify-2027-topics.mjs
   node node_modules/typescript/bin/tsc src/utils/mqtt_protocol.ts \
     --target es2022 --module esnext --moduleResolution bundler --skipLibCheck --outDir .tmp-verify
   node scripts/verify-2027-decode.mjs
   ```

3. **图传**：Linux 走 vaapi；没有硬件时自动落软件解码。ffmpeg 不在 PATH 时，用 `ORIGIN_FFMPEG_PATH` 指定。

## 尚未验证

- 本仓库的 Linux 编译与运行需要在 Linux 机器上执行（当前开发机为 Windows，无法交叉编译 C++ 依赖）。
- 建议首次在 Ubuntu 22.04 上跑一次 `build-linux-client.sh`，重点确认：libde265 编译、vaapi 可用性、Unix 套接字 AI 检测。
