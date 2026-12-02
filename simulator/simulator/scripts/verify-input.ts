// 键鼠闭环验证：模拟客户端以 75Hz 下发 KeyboardMouseControl，检查机器人是否移动、开火。
//
// 用法：node simulator/scripts/verify-input.ts 3335 9131

import mqtt from "mqtt";

import { createNodeCodec } from "../../packages/core/src/protocol/codec-node.ts";

const mqttPort = Number(process.argv[2] ?? 3335);
const httpPort = Number(process.argv[3] ?? 9131);
const codec = createNodeCodec();

interface RobotState {
  robotId: number;
  x: number;
  y: number;
  yaw: number;
  ammo: number;
}

async function readRobot(): Promise<RobotState> {
  const res = await fetch(`http://127.0.0.1:${httpPort}/api/state`);
  const state = (await res.json()) as { robots: RobotState[] };
  const robot = state.robots.find((item) => item.robotId === 3);
  if (!robot) throw new Error("找不到 3 号机器人");
  return robot;
}

const before = await readRobot();
console.log("初始", JSON.stringify(before));

const client = mqtt.connect(`mqtt://127.0.0.1:${mqttPort}`, { clientId: "keyboard-test", reconnectPeriod: 500 });
await new Promise<void>((resolve, reject) => {
  client.once("connect", () => resolve());
  client.once("error", reject);
});

let frames = 0;
for (let i = 0; i < 20; i += 1) {
  const payload = codec.encode("KeyboardMouseControl", {
    mouse_x: 4,
    mouse_y: 0,
    mouse_z: 0,
    left_button_down: i % 2 === 0,
    right_button_down: false,
    mid_button_down: false,
    keyboard_value: 1, // W
  });
  client.publish("KeyboardMouseControl", Buffer.from(payload), { qos: 1 });
  frames += 1;
  await new Promise((resolve) => setTimeout(resolve, 13));
}

await new Promise((resolve) => setTimeout(resolve, 400));
const after = await readRobot();
console.log("下发后", JSON.stringify(after));

client.end(true);

const moved = Math.hypot(after.x - before.x, after.y - before.y) > 0.05;
const turned = Math.abs(after.yaw - before.yaw) > 0.1;
const fired = after.ammo < before.ammo;
console.log(`帧数 ${frames}  移动=${moved}  转向=${turned}  开火=${fired}`);
process.exit(moved && turned && fired ? 0 : 1);
