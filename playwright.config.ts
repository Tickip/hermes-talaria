import { defineConfig, devices } from '@playwright/test'

const PORT = 9229
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  use: { ...devices['Pixel 7'], baseURL: `http://127.0.0.1:${PORT}`, trace: 'off' },
  webServer: {
    command: `node mock/server.mjs --port ${PORT}`,
    url: `http://127.0.0.1:${PORT}/api/auth/providers`,
    reuseExistingServer: false,
  },
})
