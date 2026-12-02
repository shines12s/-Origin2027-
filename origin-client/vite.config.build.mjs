// 受限环境构建配置：与 vite.config.ts 等价（桌面构建，不启用浏览器 shim）。
import { fileURLToPath, URL } from 'node:url'

import vue from '@vitejs/plugin-vue'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

export default {
  base: './',
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@protobufjs/inquire': fileURLToPath(new URL('./src/shims/protobuf-inquire-shim.cjs', import.meta.url))
    }
  },
  define: {
    'import.meta.env': '({DEV:false,PROD:true,MODE:"production",BASE_URL:"./",SSR:false})',
    'import.meta.env.DEV': 'false',
    'import.meta.env.PROD': 'true',
    'import.meta.env.MODE': '"production"',
    'import.meta.env.BASE_URL': '"./"'
  },
  plugins: [
    {
      name: 'strip-crossorigin',
      transformIndexHtml(html) {
        return html.replace(/\scrossorigin(="[^"]*")?/g, '')
      }
    },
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
          if (normalizedId.includes('/node_modules/@tauri-apps/')) {
            return 'tauri-runtime'
          }
          return undefined
        }
      }
    }
  }
}
