import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

test('PlayerBar: Mobile Queue Bottom Sheet architecture & gestures', () => {
  const source = fs.readFileSync(path.join(ROOT, 'src/components/PlayerBar.tsx'), 'utf8')

  // 1. Framer motion useDragControls is imported and used
  assert.match(source, /useDragControls/, 'Must import useDragControls from framer-motion')
  assert.match(source, /const\s+sheetDragControls\s*=\s*useDragControls\(\)/, 'Must initialize sheetDragControls')

  // 2. Drag gesture separation: dragListener={false} prevents queue items from dragging the sheet
  assert.match(source, /dragListener=\{false\}/, 'Must set dragListener={false} so only handle/header starts sheet drag')
  assert.match(source, /dragControls=\{sheetDragControls\}/, 'Must wire sheetDragControls to motion.aside')
  assert.match(source, /drag=\{isMobile \? 'y' : false\}/, 'Only drag vertically on mobile')

  // 3. Responsive sizing and expansion states
  assert.match(source, /const \[sheetExpanded, setSheetExpanded\] = useState\(false\)/, 'Supports expandable bottom-sheet height')
  assert.match(source, /isMobile \? 'is-bottom-sheet' : ''/, 'Marks mobile bottom-sheet with dedicated class')

  // 4. Mobile drag handle zone and pill
  assert.match(source, /className="fullscreen-queue-sheet-handle-zone"/, 'Header must include drag handle zone')
  assert.match(source, /className="fullscreen-queue-sheet-pill"/, 'Header must include horizontal drag pill')
  assert.match(source, /sheetDragControls\.start\(e\)/, 'Handle zone initiates sheetDragControls')

  // 5. Header: "Queue" and "Playing [Context]"
  assert.match(source, /className="fullscreen-queue-title">Queue<\/h3>/, 'Must display Queue title')
  assert.match(source, /Playing \{currentSong\.album\?\.name \|\| 'HeartTune'\}/, 'Must display Playing [Playlist/Album/Context] subtitle')

  // 6. Backdrop and Dismissal
  assert.match(source, /className="player-fullscreen-queue-backdrop"/, 'Semi-transparent dimmed backdrop rendered')
  assert.match(source, /setShowFullscreenQueue\(false\)/, 'Backdrop click dismisses queue')
  assert.match(source, /onDragEnd/, 'Sheet drag end handler handles swipe/drag dismiss')

  // 7. Desktop preservation
  assert.match(source, /initial=\{isMobile \? \{ y: '100%' \} : \{ x: '100%' \}\}/, 'Mobile slides up from bottom; desktop slides from right')
  assert.match(source, /exit=\{isMobile \? \{ y: '100%' \} : \{ x: '100%' \}\}/, 'Mobile slides down to bottom; desktop slides to right')
})

test('index.css: Bottom Sheet Responsive Styling, Layering, and Safe Areas', () => {
  const css = fs.readFileSync(path.join(ROOT, 'src/index.css'), 'utf8')

  // 1. Z-Index Layering hierarchy: Backdrop 1250, Drawer 1300
  assert.match(css, /\.player-fullscreen-queue-backdrop\s*\{[^}]*z-index:\s*1250;/s, 'Backdrop must have z-index: 1250')
  assert.match(css, /\.player-fullscreen-queue-drawer\s*\{[^}]*z-index:\s*1300;/s, 'Drawer must have z-index: 1300')

  // 2. Desktop presentation (side drawer, handle hidden)
  assert.match(css, /\.fullscreen-queue-sheet-handle-zone\s*\{[^}]*display:\s*none;/s, 'Handle zone hidden on desktop')
  assert.match(css, /\.player-fullscreen-queue-drawer\s*\{[^}]*width:\s*min\(440px,\s*100vw\);/s, 'Desktop width min(440px, 100vw)')
  assert.match(css, /\.player-fullscreen-queue-drawer\s*\{[^}]*border-left:\s*1px\s+solid/s, 'Desktop has left border')

  // 3. Mobile presentation in @media (max-width: 900px)
  assert.match(css, /@media\s*\(max-width:\s*900px\)/, 'Media query for mobile exists')
  assert.match(css, /border-top-left-radius:\s*26px;/, 'Rounded top-left corner')
  assert.match(css, /border-top-right-radius:\s*26px;/, 'Rounded top-right corner')
  assert.match(css, /border-bottom-left-radius:\s*0;/, 'Square bottom-left corner')
  assert.match(css, /border-bottom-right-radius:\s*0;/, 'Square bottom-right corner')

  // 4. Responsive height: 70-90% screen height & safe area
  assert.match(css, /height:\s*min\(78dvh,\s*760px\);/, 'Base bottom sheet occupies ~78% screen height')
  assert.match(css, /height:\s*min\(90dvh,\s*900px\);/, 'Expanded bottom sheet occupies ~90% screen height')
  assert.match(css, /env\(safe-area-inset-bottom/, 'Respects safe-area-inset-bottom')
  assert.match(css, /env\(safe-area-inset-top/, 'Respects safe-area-inset-top')

  // 5. Independent scrolling
  assert.match(css, /overscroll-behavior:\s*contain;/, 'Prevents scroll chaining to player underneath')
})

test('Queue Rearrangement: Reorder NEVER triggers playback or disrupts currently playing song', () => {
  const playerContext = fs.readFileSync(path.join(ROOT, 'src/context/PlayerContext.tsx'), 'utf8')
  const sortableList = fs.readFileSync(path.join(ROOT, 'src/components/SortableQueueList.tsx'), 'utf8')

  // In PlayerContext: reorderQueue adjusts queue and queueIndex without touching currentTrack or calling play()
  assert.match(playerContext, /const reorderQueue = useCallback\(\(newQueue: Song\[\]\) => \{/)
  assert.match(playerContext, /setQueue\(newQueue\)/)
  assert.doesNotMatch(
    playerContext.slice(playerContext.indexOf('const reorderQueue'), playerContext.indexOf('const reorderQueue') + 500),
    /audioRef\.current\.play\(\)/,
    'reorderQueue must NOT invoke audioRef.current.play()'
  )

  // In SortableQueueList: drag handle pointer event has stopPropagation and click suppression
  assert.match(sortableList, /justDraggedRef\.current\s*=\s*true/, 'Sets justDraggedRef flag after drag')
  assert.match(sortableList, /lastDragEndTime\.current\s*=\s*Date\.now\(\)/, 'Records drag finish timestamp')
  assert.match(sortableList, /onClickCapture/, 'Captures and suppresses accidental clicks on row after drag')
})
