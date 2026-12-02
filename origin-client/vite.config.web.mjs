// 浏览器模式构建：把 Tauri 的 invoke/listen/Channel 换成 HTTP + SSE（src/web-tauri.ts），
// 产物直接落到 origin-client-lite/web，由该目录的 Node 服务托管。
import { fileURLToPath, URL } from 'node:url'

import vue from '@vitejs/plugin-vue'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

const webTauri = fileURLToPath(new URL('./src/web-tauri.ts', import.meta.url))

export default {
  base: '/',
  resolve: {
    alias: [
      { find: /^@tauri-apps\/api\/core$/, replacement: webTauri },
      { find: /^@tauri-apps\/api\/event$/, replacement: webTauri },
      {
        find: /^@protobufjs\/inquire$/,
        replacement: fileURLToPath(new URL('./src/shims/protobuf-inquire-shim.cjs', import.meta.url))
      },
      { find: /^@\//, replacement: fileURLToPath(new URL('./src/', import.meta.url)) }
    ]
  },
  plugins: [
    { name: 'log-resolve', enforce: 'pre', resolveId(id) { if (id.includes('tauri')) console.log('[resolve]', id) } },
    vue(),
    nodePolyfills({
      include: ['buffer', 'stream', 'util', 'path'],
      globals: { Buffer: true, process: true }
    })
  ],
  clearScreen: false,
  build: {
    target: 'es2022',
    minify: false,
    cssMinify: false,
    outDir: fileURLToPath(new URL('../origin-client-lite/web', import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/')
          if (
            normalizedId.includes('/node_modules/protobufjs/') ||
            normalizedId.includes('/node_modules/@protobufjs/') ||
            normalizedId.includes('/node_modules/long/')
          ) {
            return 'protobuf-runtime'
          }
          if (
            normalizedId.endsWith('/src/api-shim.ts') ||
            normalizedId.endsWith('/src/utils/mqtt_protocol.ts') ||
            normalizedId.endsWith('/src/generated/mqtt-proto.json')
          ) {
            return 'mqtt-runtime'
          }
          return undefined
        }
      }
    }
  }
}
