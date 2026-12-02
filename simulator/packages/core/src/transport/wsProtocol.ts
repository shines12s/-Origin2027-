// WebSocket 上的一组消息类型，模拟器与客户端共用。
//
// 传的是 protobuf 原始字节（base64 文本帧），解码由两端各自的 Codec 完成，
// 服务端不做协议解释，只负责转发。

export const WS_PATH = "/ws";

export type ServerToClient =
  | { type: "hello"; allyTeam: 1 | 2; boundRobotId: number; protocolVersion: string }
  | { type: "msg"; topic: string; payload: string }
  | { type: "error"; message: string };

export type ClientToServer =
  | { type: "pub"; topic: string; payload: string }
  | { type: "ping" };

export const PROTOCOL_VERSION = "RM2027-V1.0.0";
