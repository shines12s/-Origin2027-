// 图传发送端单测：只验证命令行构造与来源校验，不需要真的起 ffmpeg。

import assert from "node:assert/strict";
import test from "node:test";

import { buildFfmpegArgs, VideoSender } from "../src/video.ts";

test("测试图案：lavfi testsrc2 并缩放到目标分辨率", () => {
  const args = buildFfmpegArgs({ kind: "test" }, 1920, 1080, 30, 4000);
  const joined = args.join(" ");
  assert.ok(joined.includes("testsrc2=size=1920x1080:rate=30"));
  assert.ok(joined.includes("scale=1920:1080:force_original_aspect_ratio=decrease"));
  assert.ok(joined.includes("libx265"));
  assert.ok(joined.includes("pipe:1"));
});

test("本地文件：循环播放并统一缩放", () => {
  const args = buildFfmpegArgs({ kind: "file", value: "D:/media/a.mp4" }, 1280, 720, 25, 2500);
  const joined = args.join(" ");
  assert.ok(joined.includes("-stream_loop -1"));
  assert.ok(joined.includes("-i D:\\media\\a.mp4"));
  assert.ok(joined.includes("scale=1280:720"));
  assert.ok(joined.includes("-r 25"));
  assert.ok(joined.includes("2500k"));
});

test("屏幕捕获：gdigrab desktop", () => {
  const args = buildFfmpegArgs({ kind: "screen" }, 1920, 1080, 30, 4000);
  const joined = args.join(" ");
  assert.ok(joined.includes("gdigrab"));
  assert.ok(joined.includes("-i desktop"));
});

test("自定义屏幕区域：value 透传给 gdigrab", () => {
  const args = buildFfmpegArgs({ kind: "screen", value: "title=Origin" }, 1920, 1080, 30, 4000);
  assert.ok(args.join(" ").includes("-i title=Origin"));
});

test("不存在的文件：直接拒绝，不会启动 ffmpeg", () => {
  const sender = new VideoSender({ source: { kind: "file", value: "D:/definitely-missing-12345.mp4" } });
  const result = sender.start();
  assert.equal(result.ok, false);
  assert.match(result.error ?? "", /文件不存在/);
  assert.equal(sender.running(), false);
});

test("默认分辨率是 1080p，且可被 λ² 改小", () => {
  const sender = new VideoSender();
  assert.deepEqual(sender.currentSize(), { width: 1920, height: 1080 });
  sender.restart(691, 389);
  assert.deepEqual(sender.currentSize(), { width: 691, height: 389 });
});
