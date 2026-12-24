import { useCallback, useEffect, useRef } from 'react'

export type PlayerLayer = 'player' | 'queue' | 'lyrics'

const layersInHistory = (): PlayerLayer[] => window.history.state?.playerLayers ?? []

/**
 * Gives each open layer of the full player its own browser history entry, so that Back closes the
 * top one. The entries keep the page's URL and the router's state: the page behind doesn't change.
 *
 * A layer closed in another way takes its entry along, so no extra Back press is needed.
 */
export function usePlayerHistory(open: Record<PlayerLayer, boolean>, show: (layers: PlayerLayer[]) => void) {
  /** The open layers, in the order they were opened. */
  const layersRef = useRef<PlayerLayer[]>([])
  const isGoingBackRef = useRef(false)
  const showRef = useRef(show)

  useEffect(() => {
    showRef.current = show
  }, [show])

  const sync = useCallback(() => {
    if (isGoingBackRef.current) return
    const { history } = window
    const layers = layersRef.current
    const depth = layersInHistory().length

    if (depth > layers.length) {
      // Going back takes a moment. The popstate listener goes on from there.
      isGoingBackRef.current = true
      history.go(layers.length - depth)
      return
    }
    if (depth && layersInHistory().join() !== layers.slice(0, depth).join()) {
      history.replaceState({ ...history.state, playerLayers: layers.slice(0, depth) }, '')
    }
    for (let next = depth + 1; next <= layers.length; next += 1) {
      history.pushState({ ...history.state, playerLayers: layers.slice(0, next) }, '')
    }
  }, [])

  const { player, queue, lyrics } = open
  useEffect(() => {
    const isOpen = { player, queue: player && queue, lyrics: player && lyrics }
    const layers = layersRef.current.filter((layer) => isOpen[layer])
    for (const layer of ['player', 'queue', 'lyrics'] as const) {
      if (isOpen[layer] && !layers.includes(layer)) layers.push(layer)
    }
    layersRef.current = layers
    sync()
  }, [player, queue, lyrics, sync])

  useEffect(() => {
    const onPopState = () => {
      if (isGoingBackRef.current) {
        isGoingBackRef.current = false
        sync()
        return
      }
      layersRef.current = layersInHistory()
      showRef.current(layersRef.current)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [sync])
}
