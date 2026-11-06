import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// The app is served by Hermes at <dashboard>/dashboard-plugins/talaria/app/.
// Relative asset URLs keep it working under any dashboard base path.
export const APP_PATH = '/dashboard-plugins/talaria/app/'

export default defineConfig(({ command }) => ({
  base: command === 'serve' ? APP_PATH : './',
  plugins: [svelte()],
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
