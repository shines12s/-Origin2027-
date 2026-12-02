// 内置 MQTT broker：模拟器自带，不依赖 mosquitto。
//
// 官方部署里 192.168.12.1:3333 由赛事引擎承担，本机联调时由本文件替代。

import net from "node:net";
import { Aedes } from "aedes";

export interface BrokerHandle {
  host: string;
  port: number;
  publish(topic: string, payload: Uint8Array): void;
  clients(): string[];
  close(): Promise<void>;
}

export async function startBroker(host: string, port: number, onClient?: (id: string) => void): Promise<BrokerHandle> {
  const broker = await Aedes.createBroker();
  const connected = new Set<string>();

  broker.on("client", (client) => {
    connected.add(client.id);
    onClient?.(client.id);
  });
  broker.on("clientDisconnect", (client) => {
    connected.delete(client.id);
  });
  broker.on("clientError", (client, error) => {
    connected.delete(client.id);
    void error;
  });

  const server = net.createServer(broker.handle);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  return {
    host,
    port,
    publish(topic, payload) {
      broker.publish(
        { cmd: "publish", topic, payload: Buffer.from(payload), qos: 0, retain: false, dup: false },
        (err) => {
          if (err) throw err;
        },
      );
    },
    clients() {
      return [...connected].sort();
    },
    async close() {
      await new Promise<void>((resolve) => broker.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
