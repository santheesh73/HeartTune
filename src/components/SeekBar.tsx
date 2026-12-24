import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { formatDuration } from '../utils/format'

const KEY_STEP_SECONDS = 5

interface SeekBarProps {
  /** Both in seconds. */
  position: number
  duration: number
  onSeek: (position: number) => void
  className?: string
}

/** The song's progress. Click, drag or use the arrow keys to move; a drag seeks when it ends. */
export default function SeekBar({ position, duration, onSeek, className = '' }: SeekBarProps) {
  const [dragPosition, setDragPosition] = useState<number | null>(null)
  const shown = Math.min(Math.max(dragPosition ?? position, 0), duration)

  const positionAt = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    return Math.min(Math.max((event.clientX - left) / width, 0), 1) * duration
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    const targets: Record<string, number> = {
      ArrowRight: position + KEY_STEP_SECONDS,
      ArrowUp: position + KEY_STEP_SECONDS,
      ArrowLeft: position - KEY_STEP_SECONDS,
      ArrowDown: position - KEY_STEP_SECONDS,
      Home: 0,
      End: duration,
    }
    if (!(event.key in targets) || !duration) return
    event.preventDefault()
    onSeek(Math.min(Math.max(targets[event.key], 0), duration))
  }

  return (
    <div
      className={`progress-bar ${className}`}
      role="slider"
      tabIndex={0}
      aria-label="Song position"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(shown)}
      aria-valuetext={`${formatDuration(shown)} of ${formatDuration(duration)}`}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0 || !duration) return
        // Moves outside the bar still count.
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragPosition(positionAt(event))
      }}
      onPointerMove={(event) => {
        if (dragPosition !== null) setDragPosition(positionAt(event))
      }}
      onPointerUp={(event) => {
        if (dragPosition === null) return
        onSeek(positionAt(event))
        setDragPosition(null)
      }}
      onPointerCancel={() => setDragPosition(null)}
    >
      <div className="progress-fill" style={{ width: `${duration ? (shown / duration) * 100 : 0}%` }}>
        <div className="progress-thumb" />
      </div>
    </div>
  )
}
