import { supabase } from '../lib/supabase'
import { isLocalOrAnonymousUser, isOfflineError } from './serviceUtils'
import { readOfflineCache, writeOfflineCache } from '../utils/offlineCache'

export interface SearchHistoryEntry {
  id: string
  user_id: string
  query: string
  type?: string
  created_at: string
}

function getSearchHistoryKey(userId: string) {
  return `hearttune-search-history:${userId}`
}

function readCachedSearchHistory(userId: string, limit = 10): SearchHistoryEntry[] {
  const entries = readOfflineCache<SearchHistoryEntry[]>(getSearchHistoryKey(userId), [])
  return entries.slice(0, limit)
}

function writeCachedSearchHistory(userId: string, query: string): SearchHistoryEntry {
  const trimmed = query.trim()
  const current = readOfflineCache<SearchHistoryEntry[]>(getSearchHistoryKey(userId), [])
  const filtered = current.filter((item) => item.query.toLowerCase() !== trimmed.toLowerCase())
  const newEntry: SearchHistoryEntry = {
    id: `search_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    user_id: userId,
    query: trimmed,
    type: 'all',
    created_at: new Date().toISOString(),
  }
  const updated = [newEntry, ...filtered].slice(0, 30)
  writeOfflineCache(getSearchHistoryKey(userId), updated)
  return newEntry
}

export async function addSearchHistory(userId: string, query: string) {
  const trimmed = query.trim()
  if (!trimmed) return null

  // Offline-first: immediately write to local cache so user's search history is instant
  const localEntry = writeCachedSearchHistory(userId, trimmed)

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('hearttune:recommendations-invalidate'))
  }

  // Guest, anonymous, or local users persist on device without Supabase foreign-key requirements
  if (isLocalOrAnonymousUser(userId) || !supabase) {
    return localEntry
  }

  try {
    const { data, error } = await supabase
      .from('search_history')
      .insert({
        user_id: userId,
        query: trimmed,
      })
      .select()
      .single()

    if (error) {
      if (!isOfflineError(error)) {
        console.warn('Supabase Error (addSearchHistory)', error)
      }
      return localEntry
    }

    return data
  } catch (err: unknown) {
    if (!isOfflineError(err)) {
      console.warn('Supabase Error (addSearchHistory catch)', err)
    }
    return localEntry
  }
}

export async function getRecentSearchHistory(userId: string, limit = 10) {
  // If user is guest/local or Supabase is unconfigured, return from device cache immediately
  if (isLocalOrAnonymousUser(userId) || !supabase) {
    return readCachedSearchHistory(userId, limit)
  }

  try {
    const { data, error } = await supabase
      .from('search_history')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit)

    if (error) {
      if (!isOfflineError(error)) {
        console.warn('Supabase Error (getRecentSearchHistory)', error)
      }
      return readCachedSearchHistory(userId, limit)
    }

    if (data && data.length > 0) {
      return data
    }
    return readCachedSearchHistory(userId, limit)
  } catch (err: unknown) {
    if (!isOfflineError(err)) {
      console.warn('Supabase Error (getRecentSearchHistory catch)', err)
    }
    return readCachedSearchHistory(userId, limit)
  }
}
