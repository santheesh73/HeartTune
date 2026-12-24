const MESSAGE_EVENT = 'hearttune:message'

export interface ToastMessage {
  text: string
  kind: 'success' | 'error'
}

/** Shows a short message in the app's toast. */
export function showToast(text: string, kind: ToastMessage['kind'] = 'success') {
  window.dispatchEvent(new CustomEvent<ToastMessage>(MESSAGE_EVENT, { detail: { text, kind } }))
}

export function subscribeToast(handler: (message: ToastMessage) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<ToastMessage>).detail)
  window.addEventListener(MESSAGE_EVENT, listener)
  return () => window.removeEventListener(MESSAGE_EVENT, listener)
}
