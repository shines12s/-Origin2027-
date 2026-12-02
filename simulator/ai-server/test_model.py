"""模型自检：直接调用 Server.py 的检测器跑 sample.jpg。

用法（在 ai-server 目录下）：
    set PYTHONPATH=python-packages
    python test_model.py [图片路径] [armor 阈值] [car 阈值]
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).parent / "server"))

from Server import DetectionServer  # noqa: E402

ROOT = Path(__file__).parent


def main() -> int:
    image_path = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "sample.jpg"
    armor_conf = float(sys.argv[2]) if len(sys.argv) > 2 else 0.25
    car_conf = float(sys.argv[3]) if len(sys.argv) > 3 else 0.15

    image = Image.open(image_path).convert("RGB")
    started = time.perf_counter()
    server = DetectionServer(
        armor_model=str(ROOT / "model" / "armor.onnx"),
        car_model=str(ROOT / "model" / "car.onnx"),
    )
    loaded = time.perf_counter()
    print(f"图片 {image.width}x{image.height}  模型加载 {loaded - started:.2f}s  provider={server.active_provider}")

    result = server.detect_all(image, armor_conf, car_conf, 0.45, 1280)
    print(f"推理 {result['inference_time_ms']:.1f}ms  合计 {result['count']} 个目标")

    for item in result["detections"]:
        print(
            f"  {item['model']:<5} {item['class_name']:<4} conf={item['confidence']:.3f} "
            f"bbox={[round(v, 1) for v in item['bbox']]}"
        )

    return 0 if result["count"] > 0 else 2


if __name__ == "__main__":
    raise SystemExit(main())
