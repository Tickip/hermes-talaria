import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync } from 'node:fs'

const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version as string

// The app is served by Hermes at <dashboard>/dashboard-plugins/talaria/app/.
// Relative asset URLs keep it working under any dashboard base path.
export const APP_PATH = '/dashboard-plugins/talaria/app/'

export default defineConfig(({ command }) => ({
  base: command === 'serve' ? APP_PATH : './',
  plugins: [svelte()],
  define: { __TALARIA_VERSION__: JSON.stringify(version) },
  build: { outDir: 'dist/app', emptyOutDir: true, sourcemap: false },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://127.0.0.1:9119', ws: true },
      '/auth': 'http://127.0.0.1:9119',
    },
  },
  test: { include: ['tests/unit/**/*.test.ts'], environment: 'node' },
}))
