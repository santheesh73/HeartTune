import { useEffect, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Check, AlertCircle, ListPlus } from 'lucide-react'
import { getArtistNames } from '../api/saavn'
import type { Song } from '../types'
import { subscribeQueueToast, triggerOpenQueue, type QueueToastDetail } from '../utils/queueToast'
import { subscribeToast, type ToastMessage } from '../utils/toast'
import SongArtwork from './SongArtwork'

type ActiveToast =
  | { id: number; song: Song; status: 'added' | 'already_in_queue' | 'error'; message?: string }
  | { id: number; song?: undefined; status: ToastMessage['kind']; message: string }

export default function QueueConfirmationToast() {
  const [toast, setToast] = useState<ActiveToast | null>(null)
  const timerRef = useRef<number | null>(null)

  const clearTimer = () => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => {
    const show = (next: ActiveToast, duration: number) => {
      clearTimer()
      setToast(next)

      timerRef.current = window.setTimeout(() => {
        setToast(null)
        timerRef.current = null
      }, duration)
    }

    const unsubscribeQueue = subscribeQueueToast((detail: QueueToastDetail) =>
      show({ id: Date.now(), song: detail.song, status: detail.status, message: detail.message }, 3200)
    )
    const unsubscribeMessages = subscribeToast(({ text, kind }) =>
      // An error takes longer to read than a confirmation.
      show({ id: Date.now(), status: kind, message: text }, kind === 'error' ? 6000 : 3200)
    )

    return () => {
      unsubscribeQueue()
      unsubscribeMessages()
      clearTimer()
    }
  }, [])

  const handleOpen = () => {
    clearTimer()
    setToast(null)
    triggerOpenQueue()
  }

  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          className="queue-toast-wrapper"
          initial={{ opacity: 0, y: 32, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.94 }}
          transition={{ type: 'spring', damping: 26, stiffness: 280 }}
          role="status"
          aria-live="polite"
        >
          {!toast.song ? (
            <div className="queue-toast-card">
              <span className={`queue-toast-badge ${toast.status}`}>
                {toast.status === 'error' ? (
                  <AlertCircle size={14} className="badge-icon" />
                ) : (
                  <Check size={14} className="badge-icon" />
                )}
                <span>{toast.message}</span>
              </span>
            </div>
          ) : (
          <div className="queue-toast-card">
            {/* Song Meta Header */}
            <div className="queue-toast-header">
              <SongArtwork
                images={toast.song.image}
                alt={`${toast.song.name} artwork`}
                className="queue-toast-thumb"
                size="150x150"
                songId={toast.song.id}
              />
              <div className="queue-toast-info">
                <span className="queue-toast-title" title={toast.song.name}>
                  {toast.song.name}
                </span>
                <span className="queue-toast-artist" title={getArtistNames(toast.song)}>
                  {getArtistNames(toast.song)}
                </span>
              </div>
            </div>

            {/* Divider */}
            <div className="queue-toast-divider" />

            {/* Action Footer */}
            <div className="queue-toast-footer">
              <div className="queue-toast-status">
                {toast.status === 'added' ? (
                  <span className="queue-toast-badge success">
                    <Check size={14} className="badge-icon" />
                    <span>Added to Queue</span>
                  </span>
                ) : toast.status === 'already_in_queue' ? (
                  <span className="queue-toast-badge notice">
                    <ListPlus size={14} className="badge-icon" />
                    <span>Already in Queue</span>
                  </span>
                ) : (
                  <span className="queue-toast-badge error">
                    <AlertCircle size={14} className="badge-icon" />
                    <span>{toast.message || "Couldn't add to Queue"}</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                className="queue-toast-open-btn"
                onClick={handleOpen}
                aria-label="Open queue drawer"
              >
                Open
              </button>
            </div>
          </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
