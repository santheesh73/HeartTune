import type { Song } from '../types'

export type QueueToastStatus = 'added' | 'already_in_queue' | 'error'

export interface QueueToastDetail {
  song: Song
  status: QueueToastStatus
  message?: string
}

const QUEUE_TOAST_EVENT = 'hearttune:queue-toast'
const OPEN_QUEUE_EVENT = 'hearttune:open-queue'

export function triggerQueueToast(detail: QueueToastDetail) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(QUEUE_TOAST_EVENT, { detail }))
}

export function triggerOpenQueue() {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(OPEN_QUEUE_EVENT))
}

export function subscribeQueueToast(handler: (detail: QueueToastDetail) => void) {
  if (typeof window === 'undefined') return () => {}

  const listener = (event: Event) => {
    const customEvent = event as CustomEvent<QueueToastDetail>
    if (customEvent.detail) {
      handler(customEvent.detail)
    }
  }

  window.addEventListener(QUEUE_TOAST_EVENT, listener)
  return () => {
    window.removeEventListener(QUEUE_TOAST_EVENT, listener)
  }
}

export function subscribeOpenQueue(handler: () => void) {
  if (typeof window === 'undefined') return () => {}

  const listener = () => handler()
  window.addEventListener(OPEN_QUEUE_EVENT, listener)
  return () => {
    window.removeEventListener(OPEN_QUEUE_EVENT, listener)
  }
}
