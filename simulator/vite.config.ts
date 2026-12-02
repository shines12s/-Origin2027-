import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// 构建产物挂在模拟器的 /client/ 路径下，所以 base 必须是 /client/。
// 开发时把 /ws 与 /api 代理到模拟器（默认 9130），避免跨端口。
export default defineConfig({
  root: "client",
  base: "/client/",
  plugins: [vue()],
  server: {
    port: 5173,
    proxy: {
      "/ws": { target: "ws://127.0.0.1:9130", ws: true },
      "/api": { target: "http://127.0.0.1:9130", changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
