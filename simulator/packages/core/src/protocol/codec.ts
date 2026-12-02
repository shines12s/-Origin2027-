// protobuf 编解码：按指令名收发二进制。
//
// 这一层同时跑在 Node 与浏览器里，所以不碰文件系统：协议文本由调用方提供，
// 解释器只负责解析与编解码。
//
// 设计约束（来自旧版 V2.0.0 → 2027 V1.0.0 的差异核对）：
//   1. 收发都用 proto3 optional，必须保留字段存在性，不能用「零值即缺省」糊过去；
//   2. 发送前拒绝未知字段，避免把拼错的字段名静默丢掉；
//   3. 解码失败直接抛错，不返回半成品。

import protobuf from "protobufjs";

export interface Codec {
  encode(name: string, payload: Record<string, unknown>): Uint8Array;
  decode(name: string, bytes: Uint8Array): Record<string, unknown>;
  has(name: string): boolean;
  names(): string[];
}

/** 从若干份 .proto 文本构建编解码器。文本顺序不影响解析。 */
export function createCodecFromTexts(texts: string[]): Codec {
  const root = new protobuf.Root();
  for (const text of texts) {
    protobuf.parse(text, root, { keepCase: true });
  }
  root.resolveAll();
  return wrapRoot(root);
}

/** 从 protobufjs 的 JSON 描述符构建编解码器（浏览器侧走这条，省掉运行时解析 .proto）。 */
export function createCodecFromJson(json: unknown): Codec {
  const root = protobuf.Root.fromJSON(json as protobuf.INamespace);
  root.resolveAll();
  return wrapRoot(root);
}

function wrapRoot(root: protobuf.Root): Codec {
  const types = new Map<string, protobuf.Type>();
  for (const ns of root.nestedArray) {
    if (!(ns instanceof protobuf.Namespace)) continue;
    for (const item of ns.nestedArray) {
      if (item instanceof protobuf.Type) types.set(item.name, item);
    }
  }

  return {
    has(name) {
      return types.has(name);
    },
    names() {
      return [...types.keys()].sort();
    },
    encode(name, payload) {
      const type = types.get(name);
      if (!type) throw new Error(`未知指令: ${name}`);
      const unknown = Object.keys(payload).filter((k) => !type.fields[k]);
      if (unknown.length > 0) {
        throw new Error(`${name} 含未知字段: ${unknown.join(", ")}`);
      }
      const err = type.verify(payload);
      if (err) throw new Error(`${name} 字段不合法: ${err}`);
      return type.encode(type.create(payload)).finish();
    },
    decode(name, bytes) {
      const type = types.get(name);
      if (!type) throw new Error(`未知指令: ${name}`);
      const msg = type.decode(bytes);
      return type.toObject(msg, { defaults: false, arrays: true, objects: true }) as Record<
        string,
        unknown
      >;
    },
  };
}

/** 某个字段是否真的出现在报文里（proto3 optional 的存在性判断）。 */
export function hasField(payload: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(payload, key);
}
