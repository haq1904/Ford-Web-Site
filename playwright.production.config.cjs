const { defineConfig, devices } = require('@playwright/test');

// No webServer: these tests target the explicitly configured deployed site.
module.exports = defineConfig({
  testDir: './tests-production/ui',
  timeout: 45_000,
  expect: { timeout: 10_000 },
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env.PMF_BASE_URL,
    trace: process.env.PMF_SAVE_TRACE === '1' ? 'retain-on-failure' : 'off',
    screenshot: process.env.PMF_SAVE_TRACE === '1' ? 'only-on-failure' : 'off',
    video: 'off',
  },
});
