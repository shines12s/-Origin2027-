"""启动 AI 管道服务（免 pip 安装版本）。

把随仓库携带的 python-packages 加进搜索路径，再运行 pipe_server：
    python run_server.py

需要：
    ai-server/model/armor.onnx、car.onnx
    ai-server/python-packages/ 里的 onnxruntime 与 pywin32
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PACKAGES = ROOT / "python-packages"

if not PACKAGES.is_dir():
    raise SystemExit(f"缺少依赖目录: {PACKAGES}")

for extra in (PACKAGES, PACKAGES / "win32", PACKAGES / "win32" / "lib"):
    if extra.is_dir():
        sys.path.insert(0, str(extra))

if os.name == "nt":
    for dll_dir in (PACKAGES / "pywin32_system32", PACKAGES / "win32"):
        if dll_dir.is_dir():
            os.add_dll_directory(str(dll_dir))

sys.path.insert(0, str(ROOT / "server"))

from pipe_server import main  # noqa: E402

if __name__ == "__main__":
    main()
