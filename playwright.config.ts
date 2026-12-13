// Сквозные тесты в браузере: настоящий сервер в демо-режиме, свежая база на каждый запуск.
import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

const PORT = 3199;
const DB = path.join(os.tmpdir(), `tg-shop-e2e-${process.pid}.db`);

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'off',
    ...devices['Pixel 7'],
  },
  webServer: {
    command: `node --disable-warning=ExperimentalWarning server/src/index.ts`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    env: { DEMO: '1', PORT: String(PORT), DB_PATH: DB, BOT_TOKEN: '', PUBLIC_URL: '' },
  },
});
