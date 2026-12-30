import { defineConfig, devices } from '@playwright/test'
import { createPlaywrightConfig } from '@vouchington/playwright/config'

const baseURL = 'http://127.0.0.1:3100'

export default defineConfig({
  ...createPlaywrightConfig({
    testDir: './playwright',
    baseURL,
    use: {
      testIdAttribute: 'data-pw',
      ignoreHTTPSErrors: false,
      trace: process.env.CI ? 'retain-on-failure' : 'off',
    },
    webServer: [
      {
        name: 'worker',
        command: './dist/worker-api',
        wait: { stdout: /Payment worker ready/ },
        env: { FUNRAISE_PREVIEW: '1' },
      },
      {
        name: 'api',
        command: './dist/api',
        url: 'http://127.0.0.1:3200/health',
        env: { PORT: '3200', FUNRAISE_PREVIEW: '1' },
      },
      { name: 'web', command: 'bun run start:web', url: `${baseURL}/?view=discussions` },
    ],
  }),
  testDir: './playwright',
  testMatch: '**/*.spec.ts',
  testIgnore: [],
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    // Three simultaneous Firefox route sweeps exhausted the 30s test budget in CI.
    { name: 'firefox', workers: 2, use: devices['Desktop Firefox'] },
    // Hosted WebKit exhausted the admin journey's budget at different actions
    // with three concurrent workers. Keep the same deadline and no retries.
    { name: 'webkit', workers: 2, use: devices['Desktop Safari'] },
  ],
  retries: 0,
})
