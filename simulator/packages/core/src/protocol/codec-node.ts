// Node 侧编解码器：读工程内 protos 目录，供模拟器、测试与命令行使用。
//
// 浏览器侧不走这里，由客户端用 fetch 取同一批 .proto 文本后调用
// createCodecFromTexts，保证两端协议来源同一份文件。

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createCodecFromTexts, type Codec } from "./codec.ts";

const here = dirname(fileURLToPath(import.meta.url));
// packages/core/src/protocol → 上溯四级为工程根
const projectRoot = join(here, "..", "..", "..", "..");
const protoDir = join(projectRoot, "protos");

export const PROTO_FILES = ["rm2027_client_up.proto", "rm2027_client_down.proto"] as const;

let cached: Codec | undefined;

export function createNodeCodec(): Codec {
  if (cached) return cached;
  const texts = PROTO_FILES.map((file) => readFileSync(join(protoDir, file), "utf8"));
  cached = createCodecFromTexts(texts);
  return cached;
}

export function protoDirPath(): string {
  return protoDir;
}
