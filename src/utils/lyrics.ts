/**
 * Re-exporting from robust services/lyrics parser for backwards compatibility
 */
export { parseLrc } from '../services/lyrics/parser'

export interface SyncedLyricLine {
  time: number // time in seconds
  text: string
}
