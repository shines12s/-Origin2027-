// 模拟器配置：读 config.yaml，缺字段时用默认值。
//
// 与参考项目一样的做法：配置文件是可选项，没有也能跑起来。

import { readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parse as parseYaml } from "yaml";

export interface SimulatorConfig {
  web: { host: string; port: number };
  mqtt: { host: string; port: number; expectedClientId: string };
  protocol: { allyTeam: 1 | 2; boundRobotId: number };
  demo: { autoStart: boolean };
}

const here = dirname(fileURLToPath(import.meta.url));
const defaultConfigPath = join(here, "..", "config.yaml");

const DEFAULTS: SimulatorConfig = {
  web: { host: "127.0.0.1", port: 9130 },
  mqtt: { host: "127.0.0.1", port: 3333, expectedClientId: "3" },
  protocol: { allyTeam: 1, boundRobotId: 3 },
  demo: { autoStart: false },
};

export function loadConfig(path?: string): SimulatorConfig {
  const file = resolve(path ?? process.env["SIMULATOR_CONFIG"] ?? defaultConfigPath);
  if (!existsSync(file)) {
    console.log(`[sim] 未找到配置文件 ${file}，使用默认值`);
    return DEFAULTS;
  }
  const raw = parseYaml(readFileSync(file, "utf8")) as Record<string, unknown> | null;
  if (raw === null) return DEFAULTS;
  const web = (raw["web"] ?? {}) as Record<string, unknown>;
  const mqtt = (raw["mqtt"] ?? {}) as Record<string, unknown>;
  const protocol = (raw["protocol"] ?? {}) as Record<string, unknown>;
  const demo = (raw["demo"] ?? {}) as Record<string, unknown>;

  const allyTeam = Number(protocol["ally_team"] ?? DEFAULTS.protocol.allyTeam);
  return {
    web: {
      host: String(web["host"] ?? DEFAULTS.web.host),
      port: Number(web["port"] ?? DEFAULTS.web.port),
    },
    mqtt: {
      host: String(mqtt["host"] ?? DEFAULTS.mqtt.host),
      port: Number(mqtt["port"] ?? DEFAULTS.mqtt.port),
      expectedClientId: String(mqtt["expected_client_id"] ?? DEFAULTS.mqtt.expectedClientId),
    },
    protocol: {
      allyTeam: allyTeam === 2 ? 2 : 1,
      boundRobotId: Number(protocol["bound_robot_id"] ?? DEFAULTS.protocol.boundRobotId),
    },
    demo: { autoStart: Boolean(demo["auto_start"] ?? DEFAULTS.demo.autoStart) },
  };
}
