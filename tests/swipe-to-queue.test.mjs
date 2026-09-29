import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

test('Queue Toast Utility: exports trigger and subscribe functions for toast and open queue', () => {
  const filePath = path.join(ROOT, 'src', 'utils', 'queueToast.ts')
  assert.ok(fs.existsSync(filePath), 'queueToast.ts must exist')
  const content = fs.readFileSync(filePath, 'utf-8')
  assert.match(content, /export function triggerQueueToast/)
  assert.match(content, /export function subscribeQueueToast/)
  assert.match(content, /export function triggerOpenQueue/)
  assert.match(content, /export function subscribeOpenQueue/)
})

test('QueueConfirmationToast component: renders artwork, title, artist, Added to Queue, and Open button', () => {
  const filePath = path.join(ROOT, 'src', 'components', 'QueueConfirmationToast.tsx')
  assert.ok(fs.existsSync(filePath), 'QueueConfirmationToast.tsx must exist')
  const content = fs.readFileSync(filePath, 'utf-8')
  assert.match(content, /Added to Queue/)
  assert.match(content, /queue-toast-card/)
  assert.match(content, /queue-toast-header/)
  assert.match(content, /queue-toast-thumb/)
  assert.match(content, /queue-toast-open-btn/)
  assert.match(content, /triggerOpenQueue/)
})

test('SongRow component: implements swipe-to-queue gesture wrapper and queue indicator', () => {
  const filePath = path.join(ROOT, 'src', 'components', 'SongRow.tsx')
  assert.ok(fs.existsSync(filePath), 'SongRow.tsx must exist')
  const content = fs.readFileSync(filePath, 'utf-8')
  assert.match(content, /song-row-swipe-wrapper/)
  assert.match(content, /song-row-swipe-bg/)
  assert.match(content, /song-row-swipe-icon-box/)
  assert.match(content, /triggerQueueToast/)
  assert.match(content, /drag=\{swipeEnabled \? 'x' : false\}/)
  assert.match(content, /dragDirectionLock/)
})

test('PlayerBar component: listens to subscribeOpenQueue to reveal existing queue', () => {
  const filePath = path.join(ROOT, 'src', 'components', 'PlayerBar.tsx')
  const content = fs.readFileSync(filePath, 'utf-8')
  assert.match(content, /subscribeOpenQueue/)
  assert.match(content, /setShowFullscreenQueue\(true\)/)
})

test('CSS styles: index.css includes swipe gesture background, icon box, and confirmation toast styles', () => {
  const filePath = path.join(ROOT, 'src', 'index.css')
  const content = fs.readFileSync(filePath, 'utf-8')
  assert.match(content, /\.song-row-swipe-wrapper/)
  assert.match(content, /\.song-row-swipe-bg/)
  assert.match(content, /\.song-row-swipe-icon-box/)
  assert.match(content, /\.queue-toast-wrapper/)
  assert.match(content, /\.queue-toast-card/)
  assert.match(content, /\.queue-toast-open-btn/)
})
