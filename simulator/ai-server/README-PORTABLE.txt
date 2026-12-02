# AI Server 运行说明

本目录已经包含：

- `server/`：AI Server 源码
- `model/armor.onnx`、`model/car.onnx`
- `requirements.txt`
- 便携 Python 在 `..\06-Runtime\Python`

## 首次安装依赖

由于 onnxruntime 的 Windows wheel 较大且需要匹配网络环境，
本包没有直接放入完整 onnxruntime。首次使用请运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\Setup-AI.ps1
```

它会用包内 Python 把依赖安装到：

```text
03-AI-Server\python-packages
```

需要联网。

## 启动

```text
Start-AI.cmd
```

启动脚本会设置：

```text
PYTHONPATH=03-AI-Server\python-packages
```

命名管道：

```text
\\.\pipe\OriginDetectionPipe
```
