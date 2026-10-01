import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

test('PWA Manifest: verifies application identity, scope, launch_handler and capture_links', () => {
  const manifestPath = path.resolve('public/manifest.json')
  assert.ok(fs.existsSync(manifestPath), 'manifest.json must exist in public directory')

  const content = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))

  // Application Identity & Scope
  assert.equal(content.id, '/', 'manifest.id must be root application identity')
  assert.equal(content.start_url, '/', 'start_url must be root')
  assert.equal(content.scope, '/', 'scope must cover root application')
  assert.equal(content.display, 'standalone', 'display must be standalone')

  // Launch Handler (Chromium W3C Spec)
  assert.ok(content.launch_handler, 'launch_handler must be defined')
  const clientMode = content.launch_handler.client_mode
  assert.ok(
    (Array.isArray(clientMode) && clientMode.includes('focus-existing')) || clientMode === 'focus-existing',
    'launch_handler.client_mode must include focus-existing'
  )

  // Link Capturing (Modern Chromium W3C Spec)
  assert.equal(
    content.capture_links,
    'existing-client-navigate',
    'capture_links must be set to existing-client-navigate'
  )

  // Internal Shortcuts check
  assert.ok(Array.isArray(content.shortcuts), 'shortcuts must be an array')
  const playerShortcut = content.shortcuts.find((s) => s.url === '/player')
  assert.ok(playerShortcut, 'shortcuts must include /player shortcut')
  assert.ok(playerShortcut.url.startsWith('/'), 'shortcut must be an internal route')
})

test('Layout: ensures manifest link is strictly same-origin relative', () => {
  const layoutPath = path.resolve('src/app/layout.tsx')
  assert.ok(fs.existsSync(layoutPath), 'src/app/layout.tsx must exist')

  const layoutContent = fs.readFileSync(layoutPath, 'utf8')

  // Must have same-origin relative manifest link in head
  assert.ok(
    layoutContent.includes('<link rel="manifest" href="/manifest.json" />'),
    'RootLayout must include same-origin relative <link rel="manifest" href="/manifest.json" />'
  )

  // Must not export manifest inside metadata object (which would prepend metadataBase domain)
  assert.ok(
    !/manifest:\s*['"]\/manifest\.json['"]/.test(layoutContent),
    'metadata must not contain static manifest URL that gets prepended by metadataBase'
  )
})

test('Service Worker: handles notification click by focusing existing client window', () => {
  const swPath = path.resolve('public/service-worker.js')
  assert.ok(fs.existsSync(swPath), 'public/service-worker.js must exist')

  const swContent = fs.readFileSync(swPath, 'utf8')

  // Check notificationclick listener
  assert.ok(swContent.includes("addEventListener('notificationclick'"), 'SW must have notificationclick listener')
  assert.ok(/clients[\s\S]*?\.matchAll/.test(swContent), 'SW must inspect client windows')
  assert.ok(swContent.includes('client.focus()'), 'SW must focus existing client')
  assert.ok(swContent.includes('OPEN_PLAYER'), 'SW must post OPEN_PLAYER message to existing client')
  assert.ok(swContent.includes('openWindow'), 'SW must fall back to openWindow if no client exists')
})

test('App & PlayerBar: handles launchQueue and OPEN_PLAYER without restarting playback', () => {
  const appPath = path.resolve('src/App.tsx')
  assert.ok(fs.existsSync(appPath), 'src/App.tsx must exist')
  const appContent = fs.readFileSync(appPath, 'utf8')

  // App must register window.launchQueue consumer
  assert.ok(appContent.includes('launchQueue'), 'App must check launchQueue')
  assert.ok(appContent.includes('setConsumer'), 'App must register launchQueue consumer')
  assert.ok(appContent.includes('OPEN_PLAYER'), 'App launchQueue consumer must post OPEN_PLAYER')

  // PlayerBar must listen to OPEN_PLAYER
  const playerBarPath = path.resolve('src/components/PlayerBar.tsx')
  assert.ok(fs.existsSync(playerBarPath), 'src/components/PlayerBar.tsx must exist')
  const playerBarContent = fs.readFileSync(playerBarPath, 'utf8')
  assert.ok(playerBarContent.includes("event.data?.type === 'OPEN_PLAYER'"), 'PlayerBar must listen to OPEN_PLAYER')
})

test('PWARegistration: preserves standalone PWA mode from dev service worker unregistration', () => {
  const pwaRegPath = path.resolve('src/components/PWARegistration.tsx')
  assert.ok(fs.existsSync(pwaRegPath), 'src/components/PWARegistration.tsx must exist')
  const pwaRegContent = fs.readFileSync(pwaRegPath, 'utf8')

  assert.ok(pwaRegContent.includes('display-mode: standalone'), 'PWARegistration must check for standalone mode')
  assert.ok(pwaRegContent.includes('!isStandalone'), 'PWARegistration must not unregister service worker in standalone mode')
})
