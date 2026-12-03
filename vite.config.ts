import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'
import { katexWoff2Only } from './scripts/vite/katexFonts.ts'

const devHost = process.env.TAURI_DEV_HOST

export default defineConfig({
  plugins: [katexWoff2Only(), vue(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/helpers/setupToasts.ts'],
    // The theme stylesheets are read as text (`?raw`); without this vitest hands back an empty string.
    css: { include: [/src\/styles\/themes\/.*\.css/] },
  },
  clearScreen: false,
  // An inlined asset arrives as a `data:` address, which the CSP refuses for fonts and images.
  build: { assetsInlineLimit: 0 },
  server: {
    port: 1420,
    strictPort: true,
    host: devHost ?? false,
    ...(devHost ? { hmr: { protocol: 'ws', host: devHost, port: 1421 } } : {}),
    watch: { ignored: ['**/src-tauri/**'] },
  },
})
