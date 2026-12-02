// 由官方 2027 proto 生成 protobufjs 描述符（JSON），供前端运行时加载。
//
// 输出结构与 OriginSuite 的 src/generated/mqtt-proto.json 一致，
// 前端用 protobuf.Root.fromJSON() 直接构建 Codec。

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import protobuf from "protobufjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const protoDir = join(root, "protos");
const outDir = join(root, "packages", "core", "generated");

const root$ = new protobuf.Root();
for (const file of ["rm2027_client_up.proto", "rm2027_client_down.proto"]) {
  protobuf.parse(readFileSync(join(protoDir, file), "utf8"), root$, { keepCase: true });
}
root$.resolveAll();

const json = root$.toJSON();
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, "mqtt-proto.json");
writeFileSync(outFile, JSON.stringify(json, null, 2), "utf8");

const names = [];
for (const ns of Object.values(json.nested ?? {})) {
  if (ns && typeof ns === "object" && "fields" in ns) names.push("");
}
let count = 0;
for (const ns of Object.values(root$.nestedArray)) {
  if (ns instanceof protobuf.Namespace) {
    for (const item of ns.nestedArray) if (item instanceof protobuf.Type) count += 1;
  }
}
console.log(`生成 ${outFile}`);
console.log(`消息类型 ${count} 个`);
