import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:3100'

export default defineConfig({
  testDir: './playwright',
  use: { baseURL, testIdAttribute: 'data-pw' },
  webServer: [
    { command: './dist/worker-api', wait: { stdout: /Payment worker ready/ }, env: { FUNRAISE_PREVIEW: '1' } },
    { command: './dist/api', url: 'http://127.0.0.1:3200/health', env: { PORT: '3200', FUNRAISE_PREVIEW: '1' } },
    { command: 'bun run start:web', url: baseURL + "/?view=discussions" },
  ],
})
