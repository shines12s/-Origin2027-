import { VideoSender } from "./simulator/src/video.ts";
const file = process.env.USERPROFILE + "\\Desktop\\130fb34278fc68ed00cbd8acae398262.mp4";
const sender = new VideoSender({ source: { kind: "file", value: file }, fps: 30, bitrateKbps: 4000, host: "127.0.0.1", port: 3399 });
sender.start();
await new Promise((r) => setTimeout(r, 3000));
console.log("stats", JSON.stringify(sender.stats));
sender.stop();
