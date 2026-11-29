import { defineConfig, devices } from '@playwright/test'
import { baseURL } from './tests/serve.ts'

export default defineConfig({
  testDir: './tests',
  globalSetup: './tests/serve.ts',
  fullyParallel: true,
  workers: 2,
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 850 },
    baseURL,
    trace: 'retain-on-failure',
  },
})
