import React, { useState, useRef, useEffect, useCallback } from 'react'
import { GripVertical, X } from 'lucide-react'
import { getArtistNames } from '../api/saavn'
import SongArtwork from './SongArtwork'
import type { Song } from '../types'

interface SortableQueueListProps {
  items: Song[]
  queueIndex: number
  onReorder: (newItems: Song[]) => void
  onPlaySong: (actualIndex: number) => void
  onRemoveSong: (actualIndex: number) => void
  showIndex?: boolean
  className?: string
}

interface DragState {
  isDragging: boolean
  dragIndex: number | null
  overIndex: number | null
  translateY: number
}

const DRAG_THRESHOLD = 8
const AUTO_SCROLL_EDGE = 40
const AUTO_SCROLL_SPEED = 10

function getScrollParent(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null
  let cur: HTMLElement | null = el
  while (cur && cur !== document.body) {
    const style = window.getComputedStyle(cur)
    if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
      return cur
    }
    cur = cur.parentElement
  }
  return null
}

export default function SortableQueueList({
  items,
  queueIndex,
  onReorder,
  onPlaySong,
  onRemoveSong,
  showIndex = false,
  className = '',
}: SortableQueueListProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const [dragState, setDragState] = useState<DragState>({
    isDragging: false,
    dragIndex: null,
    overIndex: null,
    translateY: 0,
  })

  // Mutable refs to track active drag session without stale closures
  const activePointerId = useRef<number | null>(null)
  const isDraggingRef = useRef(false)
  const justDraggedRef = useRef(false)
  const lastDragEndTime = useRef(0)
  const dragCleanupTimer = useRef<number | null>(null)
  const dragIndexRef = useRef<number | null>(null)
  const overIndexRef = useRef<number | null>(null)
  const startPointerY = useRef(0)
  const startPointerX = useRef(0)
  const lastClientY = useRef(0)
  const initialPointerOffset = useRef(0)
  const draggedInitialTop = useRef(0)
  const draggedHeight = useRef(50)
  const maxAllowedTop = useRef(0)
  const [slotHeight, setSlotHeight] = useState(58)
  const rowMids = useRef<number[]>([])
  const rowTops = useRef<number[]>([])

  // Auto-scroll refs
  const scrollContainerRef = useRef<HTMLElement | null>(null)
  const autoScrollVelocity = useRef(0)
  const animFrameId = useRef<number | null>(null)

  // Keep items and onReorder in refs for event listeners
  const itemsRef = useRef(items)
  const onReorderRef = useRef(onReorder)

  useEffect(() => {
    itemsRef.current = items
    onReorderRef.current = onReorder
  })

  const stopAutoScroll = useCallback(() => {
    autoScrollVelocity.current = 0
    if (animFrameId.current !== null) {
      cancelAnimationFrame(animFrameId.current)
      animFrameId.current = null
    }
  }, [])

  const updateDrag = useCallback((clientY: number) => {
    const listEl = listRef.current
    if (!listEl || dragIndexRef.current === null) return

    lastClientY.current = clientY
    const listRect = listEl.getBoundingClientRect()
    const pointerYInList = clientY - listRect.top
    const desiredTop = pointerYInList - initialPointerOffset.current

    // Strict boundary clamping within the queue container
    const clampedTop = Math.max(0, Math.min(desiredTop, maxAllowedTop.current))
    const translateY = clampedTop - draggedInitialTop.current

    // Calculate which slot the dragged row is hovering over
    const draggedCenter = clampedTop + draggedHeight.current / 2
    let newOverIndex = 0
    const mids = rowMids.current
    const sourceIdx = dragIndexRef.current

    for (let k = 0; k < mids.length; k++) {
      if (k === sourceIdx) continue
      if (draggedCenter > mids[k]) {
        newOverIndex = k < sourceIdx ? k + 1 : k
      }
    }
    newOverIndex = Math.max(0, Math.min(newOverIndex, itemsRef.current.length - 1))
    overIndexRef.current = newOverIndex

    setDragState({
      isDragging: true,
      dragIndex: sourceIdx,
      overIndex: newOverIndex,
      translateY,
    })
  }, [])

  const startAutoScrollLoop = useCallback(() => {
    if (animFrameId.current !== null) return

    const step = () => {
      const scrollEl = scrollContainerRef.current
      if (!scrollEl || autoScrollVelocity.current === 0) {
        animFrameId.current = null
        return
      }

      const prevScroll = scrollEl.scrollTop
      scrollEl.scrollTop += autoScrollVelocity.current

      if (scrollEl.scrollTop !== prevScroll) {
        updateDrag(lastClientY.current)
      }
      animFrameId.current = requestAnimationFrame(step)
    }
    animFrameId.current = requestAnimationFrame(step)
  }, [updateDrag])

  const checkAutoScroll = useCallback((clientY: number) => {
    const scrollEl = scrollContainerRef.current
    if (!scrollEl) return

    const rect = scrollEl.getBoundingClientRect()
    const topDist = clientY - rect.top
    const botDist = rect.bottom - clientY

    if (topDist < AUTO_SCROLL_EDGE && topDist >= -30) {
      const intensity = 1 - Math.max(0, topDist) / AUTO_SCROLL_EDGE
      autoScrollVelocity.current = -Math.max(2, Math.round(intensity * AUTO_SCROLL_SPEED))
      startAutoScrollLoop()
    } else if (botDist < AUTO_SCROLL_EDGE && botDist >= -30) {
      const intensity = 1 - Math.max(0, botDist) / AUTO_SCROLL_EDGE
      autoScrollVelocity.current = Math.max(2, Math.round(intensity * AUTO_SCROLL_SPEED))
      startAutoScrollLoop()
    } else {
      stopAutoScroll()
    }
  }, [stopAutoScroll, startAutoScrollLoop])

  const finishDrag = useCallback(() => {
    stopAutoScroll()
    const didDrag = isDraggingRef.current
    const source = dragIndexRef.current
    const target = overIndexRef.current

    activePointerId.current = null
    isDraggingRef.current = false
    dragIndexRef.current = null
    overIndexRef.current = null

    if (didDrag) {
      justDraggedRef.current = true
      lastDragEndTime.current = Date.now()
      if (dragCleanupTimer.current !== null) {
        window.clearTimeout(dragCleanupTimer.current)
      }
      dragCleanupTimer.current = window.setTimeout(() => {
        justDraggedRef.current = false
        dragCleanupTimer.current = null
      }, 500)
    }

    setDragState({
      isDragging: false,
      dragIndex: null,
      overIndex: null,
      translateY: 0,
    })

    if (didDrag && source !== null && target !== null && source !== target) {
      const currentList = itemsRef.current
      if (source >= 0 && source < currentList.length && target >= 0 && target < currentList.length) {
        const nextList = [...currentList]
        const [moved] = nextList.splice(source, 1)
        nextList.splice(target, 0, moved)
        onReorderRef.current(nextList)
      }
    }
  }, [stopAutoScroll])

  const cancelDrag = useCallback(() => {
    stopAutoScroll()
    const didDrag = isDraggingRef.current
    activePointerId.current = null
    isDraggingRef.current = false
    dragIndexRef.current = null
    overIndexRef.current = null

    if (didDrag) {
      justDraggedRef.current = true
      lastDragEndTime.current = Date.now()
      if (dragCleanupTimer.current !== null) {
        window.clearTimeout(dragCleanupTimer.current)
      }
      dragCleanupTimer.current = window.setTimeout(() => {
        justDraggedRef.current = false
        dragCleanupTimer.current = null
      }, 500)
    }

    setDragState({
      isDragging: false,
      dragIndex: null,
      overIndex: null,
      translateY: 0,
    })
  }, [stopAutoScroll])

  // Window-level listeners during active drag to ensure no dropped events
  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      if (activePointerId.current === null || e.pointerId !== activePointerId.current) return

      if (!isDraggingRef.current) {
        const dy = Math.abs(e.clientY - startPointerY.current)
        const dx = Math.abs(e.clientX - startPointerX.current)
        if (dy < DRAG_THRESHOLD && dx < DRAG_THRESHOLD) return
        if (dx > dy && dx > DRAG_THRESHOLD) {
          cancelDrag()
          return
        }
        isDraggingRef.current = true
      }

      e.preventDefault()
      updateDrag(e.clientY)
      checkAutoScroll(e.clientY)
    }

    const handleWindowPointerUp = (e: PointerEvent) => {
      if (activePointerId.current !== null && e.pointerId === activePointerId.current) {
        finishDrag()
      }
    }

    const handleWindowPointerCancel = (e: PointerEvent) => {
      if (activePointerId.current !== null && e.pointerId === activePointerId.current) {
        cancelDrag()
      }
    }

    const handleWindowClickCapture = (e: MouseEvent) => {
      if (
        isDraggingRef.current ||
        justDraggedRef.current ||
        Date.now() - lastDragEndTime.current < 500
      ) {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
      }
    }

    window.addEventListener('pointermove', handleWindowPointerMove, { passive: false })
    window.addEventListener('pointerup', handleWindowPointerUp)
    window.addEventListener('pointercancel', handleWindowPointerCancel)
    window.addEventListener('click', handleWindowClickCapture, { capture: true })

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove)
      window.removeEventListener('pointerup', handleWindowPointerUp)
      window.removeEventListener('pointercancel', handleWindowPointerCancel)
      window.removeEventListener('click', handleWindowClickCapture, { capture: true })
      stopAutoScroll()
      if (dragCleanupTimer.current !== null) {
        window.clearTimeout(dragCleanupTimer.current)
      }
    }
  }, [updateDrag, checkAutoScroll, finishDrag, cancelDrag, stopAutoScroll])

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, index: number) => {
    // Only primary mouse button or touch
    if (e.button !== 0) return

    const listEl = listRef.current
    if (!listEl) return

    // Capture pointer on the drag handle
    const handleEl = e.currentTarget
    try {
      handleEl.setPointerCapture(e.pointerId)
    } catch {
      // Pointer capture may fail on unsupported elements or touch cancellations
    }

    activePointerId.current = e.pointerId
    isDraggingRef.current = false
    dragIndexRef.current = index
    overIndexRef.current = index
    startPointerY.current = e.clientY
    startPointerX.current = e.clientX
    lastClientY.current = e.clientY

    // Find nearest scrollable container
    scrollContainerRef.current = getScrollParent(listEl)

    // Measure rows relative to list container
    const listRect = listEl.getBoundingClientRect()
    const itemEls = Array.from(listEl.querySelectorAll<HTMLElement>('[data-queue-item-index]'))
    const tops = itemEls.map((el) => el.offsetTop)
    const heights = itemEls.map((el) => el.offsetHeight)
    const mids = tops.map((top, i) => top + (heights[i] || 50) / 2)

    rowTops.current = tops
    rowMids.current = mids
    draggedHeight.current = heights[index] || 50
    draggedInitialTop.current = tops[index] || 0
    maxAllowedTop.current = Math.max(0, listEl.scrollHeight - draggedHeight.current)

    // Calculate natural slot shift height including gap
    const naturalGap = tops.length > 1 ? tops[1] - (heights[0] || 50) : 8
    setSlotHeight(draggedHeight.current + Math.max(0, naturalGap))

    // Pointer offset inside dragged row
    initialPointerOffset.current = e.clientY - listRect.top - draggedInitialTop.current
  }

  const { isDragging, dragIndex, overIndex, translateY } = dragState

  return (
    <div ref={listRef} className={className} style={{ position: 'relative' }}>
      {items.map((song, index) => {
        const actualIndex = queueIndex + index + 1
        const isItemDragging = isDragging && dragIndex === index

        // Calculate shift transform for non-dragged rows
        let rowTransform = 'translate3d(0, 0px, 0)'
        let rowTransition = 'transform 0.22s cubic-bezier(0.2, 0, 0, 1)'
        let rowZIndex = 1

        if (isItemDragging) {
          rowTransform = `translate3d(0, ${translateY}px, 0)`
          rowTransition = 'none'
          rowZIndex = 25
        } else if (isDragging && dragIndex !== null && overIndex !== null) {
          if (dragIndex < overIndex) {
            if (index > dragIndex && index <= overIndex) {
              rowTransform = `translate3d(0, -${slotHeight}px, 0)`
            }
          } else if (dragIndex > overIndex) {
            if (index >= overIndex && index < dragIndex) {
              rowTransform = `translate3d(0, ${slotHeight}px, 0)`
            }
          }
        }

        return (
          <div
            key={song._queueUid || `${song.id}-${actualIndex}`}
            data-queue-item-index={index}
            className={`player-queue-item ${isItemDragging ? 'is-dragging' : ''}`}
            style={{
              transform: rowTransform,
              transition: rowTransition,
              zIndex: rowZIndex,
              position: 'relative',
            }}
            role="button"
            tabIndex={0}
            onClickCapture={(e) => {
              if (
                isDraggingRef.current ||
                justDraggedRef.current ||
                Date.now() - lastDragEndTime.current < 500
              ) {
                e.preventDefault()
                e.stopPropagation()
              }
            }}
            onClick={(e) => {
              if (
                isDraggingRef.current ||
                justDraggedRef.current ||
                Date.now() - lastDragEndTime.current < 500
              ) {
                e.preventDefault()
                e.stopPropagation()
                return
              }
              onPlaySong(actualIndex)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onPlaySong(actualIndex)
              }
            }}
          >
            <div
              className="player-queue-drag-handle"
              onPointerDown={(event) => handlePointerDown(event, index)}
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
              }}
              title="Drag to reorder"
              aria-label={`Drag to reorder ${song.name}`}
            >
              <GripVertical size={16} />
            </div>

            {showIndex ? (
              <span className="queue-item-index">{index + 1}</span>
            ) : null}

            <SongArtwork
              images={song.image}
              alt={`${song.name} album artwork`}
              className="player-queue-thumb"
              size="150x150"
              songId={song.id}
            />

            <span className="player-queue-meta">
              <span className="flex items-center gap-1.5 flex-wrap">
                <strong className="truncate">{song.name}</strong>
                {song._smartMixGenerated && (
                  <span className="text-[9px] font-bold tracking-wider uppercase px-1.5 py-0.5 rounded-full bg-[var(--song-accent,#e11d48)]/20 text-[var(--song-accent-light,#ff446c)] border border-[var(--song-accent,#e11d48)]/30 flex-shrink-0">
                    Smart Mix
                  </span>
                )}
              </span>
              <small>{getArtistNames(song)}</small>
            </span>

            <button
              type="button"
              className="player-queue-remove"
              title="Remove from queue"
              aria-label={`Remove ${song.name} from queue`}
              onClick={(event) => {
                event.stopPropagation()
                onRemoveSong(actualIndex)
              }}
            >
              <X size={16} />
            </button>
          </div>
        )
      })}
    </div>
  )
}
