export interface StubSong { id: string; song: string; album: string; primary_artists: string }
export interface StubArtist { id: string; name: string }
export const SONG_SECONDS: number
export const artists: StubArtist[]
export const albums: { id: string; name: string; lead: StubArtist; guest: StubArtist; songs: StubSong[] }[]
export const songs: StubSong[]
export function answer(params: URLSearchParams): unknown
