import { defineConfig, devices } from '@playwright/test';

const local = 'http://localhost:4173/courtyard/';
/** COURTYARD_URL points the same smoke tests at a deployed site. */
const baseURL = process.env.COURTYARD_URL ?? local;
const tablet = { hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: process.env.CI ? 2 : 4,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'line',
  use: { baseURL, trace: 'retain-on-failure', actionTimeout: 5000 },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'webkit-tablet', use: { ...devices['Desktop Safari'], ...tablet, viewport: { width: 1024, height: 768 } } },
    { name: 'webkit-portrait', use: { ...devices['Desktop Safari'], ...tablet, viewport: { width: 768, height: 1024 } } },
  ],
  ...(process.env.COURTYARD_URL ? {} : { webServer: { command: 'npm run preview -- --port 4173 --strictPort', url: local, reuseExistingServer: !process.env.CI } }),
});
