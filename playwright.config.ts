import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:3100'

export default defineConfig({
  testDir: './playwright',
  use: { baseURL, testIdAttribute: 'data-pw' },
  webServer: [
    { command: 'bun run start:web', url: baseURL },
    { command: './dist/api', url: 'http://127.0.0.1:3200/health', env: { PORT: '3200', DATABASE_PATH: ':memory:' } },
  ],
})
