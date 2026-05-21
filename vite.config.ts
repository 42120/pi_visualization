import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron'
import renderer from 'vite-plugin-electron-renderer'

export default defineConfig({
  plugins: [
    react(),
    electron([
      {
        entry: 'electron/main.ts',
        onstart(args) {
          args.startup()
        },
        vite: {
          build: {
            outDir: 'dist-electron',
            emptyOutDir: true,
            minify: false,
            rollupOptions: {
              external: [
                '@earendil-works/pi-coding-agent',
                '@earendil-works/pi-ai',
                'electron',
              ],
              output: {
                // pi SDK 是 ESM-only，CJS 中保留动态 import() 来加载它
                dynamicImportInCjs: true,
              },
            },
          },
        },
      },
      {
        entry: 'electron/preload.ts',
        onstart(args) {
          args.reload()
        },
      },
    ]),
    renderer(),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
