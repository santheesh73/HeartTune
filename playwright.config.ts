import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { defineConfig } from '@playwright/test'

const port = Number(process.env.E2E_PORT || 3210)
const outboundLog = path.join(tmpdir(), `hearttune-e2e-outbound-${port}.log`)
process.env.E2E_OUTBOUND_LOG = outboundLog

// Some machines ship a browser without Playwright's own download.
const systemChromium = '/opt/pw-browsers/chromium'

// The API blocks HeadlessChrome in production mode (utils/rate-limit/bot.ts).
const chrome = (platform: string, mobile = '') =>
  `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 ${mobile}Safari/537.36`

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: process.env.CI ? 2 : 4,
  fullyParallel: true,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    serviceWorkers: 'block',
    permissions: ['clipboard-read', 'clipboard-write'],
    launchOptions: {
      ...(existsSync(systemChromium) ? { executablePath: systemChromium } : {}),
      args: ['--autoplay-policy=no-user-gesture-required'],
    },
  },
  projects: [
    {
      name: 'desktop',
      use: { viewport: { width: 1366, height: 768 }, userAgent: chrome('Windows NT 10.0; Win64; x64') },
    },
    {
      name: 'mobile',
      use: {
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        userAgent: chrome('Linux; Android 15; Pixel 9', 'Mobile '),
      },
    },
  ],
  webServer: {
    command: 'node tests/e2e/server.mjs',
    url: `http://localhost:${port}/manifest.json`,
    timeout: 300_000,
    reuseExistingServer: !process.env.CI,
    env: { E2E_PORT: String(port), E2E_OUTBOUND_LOG: outboundLog },
  },
})
