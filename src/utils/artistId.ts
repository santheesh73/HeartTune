/**
 * False for an ID that names no JioSaavn artist. Older versions numbered artists artist-0,
 * artist-1 and so on, and those are still in saved queues, likes and downloads. The playlist
 * importer uses plain positions.
 */
export function isKnownArtistId(id: string | null | undefined): id is string {
  return Boolean(id) && !/^(artist-\d+|unknown|[01])$/.test(id as string)
}
