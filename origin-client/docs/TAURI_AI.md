# Tauri 桌面版 + AI Server 联调

本轮把之前浏览器里无法使用的 AI 检测落到桌面版：

```text
Tauri WebView2
  ├─ MQTT 直连 127.0.0.1:3333
  ├─ UDP 图传 127.0.0.1:3334
  └─ Named Pipe \\.\pipe\OriginDetectionPipe
        └─ AI Server/.venv/python.exe
              ├─ AI Server/server/pipe_server.py
              ├─ AI Server/server/Server.py
              ├─ AI Server/model/armor.onnx
              └─ AI Server/model/car.onnx
```

## 构建结果

```text
D:\oc-target-lld\release\OriginClientRustVersion.exe
```

构建命令（在 `origin-client-full`）：

```powershell
$env:PATH="$env:USERPROFILE\.cargo\bin;$env:PATH"
$env:RUSTFLAGS='-C linker=rust-lld'
$env:CARGO_TARGET_DIR='D:\oc-target-lld'
$env:TAURI_ENV_PLATFORM='windows'
node node_modules\@tauri-apps\cli\tauri.js build --no-bundle
```

## 启动

```powershell
cd C:\Users\HUAWEI\Documents\deepseek-harness\default-workspace
.\start-tauri.cmd
```

脚本会：

1. 按需启动模拟器；
2. 设置 `ORIGIN_AI_SERVER_PATH` 和 `ORIGIN_FFMPEG_PATH`；
3. 启动 Tauri exe。

Tauri 前端挂载后会调用 `pipeServer.start('AI Server')`，Python 脚本加载两个 ONNX 模型。

## 模型

来自公开仓库：

- <https://github.com/Y-Tomorrow/PFA_radar-2025>
- 许可证：GPL-2.0

模型输出：

```text
armor: [1, 25200, 17] = 4 bbox + 1 objectness + 12 类（B1..R7）
car:   [1, 25200, 10] = 4 bbox + 1 objectness + 5 类
```

`Server.py` 只保留 2026 阵容的 `R1/R3/R4/R7`、`B1/B3/B4/B7`；模型里的 2/5 类会被过滤。

## 本轮修复的桌面专属问题

1. **浏览器 shim 污染桌面构建**
   - `vite.config.ts` 原来无条件把 `@tauri-apps/api/core` 替换成 `web-tauri.ts`；
   - 只有 `TAURI_ENV_PLATFORM` 存在时才使用真实 Tauri API。

2. **FFmpeg 9 参数**
   - `-vsync 0` 改为 `-fps_mode passthrough`；
   - 桌面图传从 `libde265` 回退变为 `gpu-ffmpeg`，可正常解 1280×720。

3. **MJPEG canvas 被 CORS 污染**
   - `<img>` 增加 `crossorigin="anonymous"`；
   - Tauri 内部 MJPEG 服务已返回 `Access-Control-Allow-Origin: *`；
   - 检测可直接从当前图传帧编码。

4. **Python 读取 Tauri 共享内存 WinError 5**
   - 桌面请求改用 `pipe_base64`；
   - 不再依赖 Python 打开 Rust 创建的 shared memory。

5. **Named Pipe 实例耗尽**
   - Python pipe server 改为每个连接一个线程；
   - 推理用锁串行化，避免 `所有的管道范例都在使用中`。

## 验收

Tauri 中实测：

```json
{
  "img": 1280,
  "detections": 4,
  "first": ["R1 41.7%", "R7 33.5%", "car 91.4%"],
  "stats": {
    "inferenceTime": 1008.5,
    "currentFPS": 0.75
  }
}
```

截图：[tauri-ai-detection.png](../screenshots/tauri-ai-detection.png)

## 注意

- Tauri 直连 MQTT Client ID `3`；不要再同时启动浏览器后端 `8080`，否则两个 Client ID 相同会互相顶掉。
- 浏览器版仍然不提供 Pipe/SHM；AI 检测只走 Tauri。
- CPU 推理约 0.5–1.4 s/帧，HUD 约 0.8 FPS 属正常；GPU provider 可用时会自动加速。
