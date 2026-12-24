import type { Profile } from '../types'
import type { ProfileInsert, ProfileUpdate } from '../types/database'
import { supabase } from '../lib/supabase'
import { auditLog } from '../lib/monitoring'
import { assertNoSupabaseError, requireSupabase } from './serviceUtils'

interface ProfileInput {
  username?: string | null
  full_name?: string | null
  avatar_url?: string | null
}

export async function createUserProfile(userId: string, profile: ProfileInput) {
  const client = requireSupabase(supabase)
  const payload: ProfileInsert = {
    id: userId,
    username: profile.username || null,
    full_name: profile.full_name || null,
    avatar_url: profile.avatar_url || null,
  }

  const { data, error } = await client
    .from('profiles')
    .upsert(payload, { onConflict: 'id' })
    .select('*')
    .single()

  assertNoSupabaseError(error, 'Unable to create profile')
  await auditLog('profile_update', { action: 'create', userId })
  return data as Profile
}

export async function getProfile(userId: string) {
  const client = requireSupabase(supabase)
  const { data, error } = await client
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle()

  assertNoSupabaseError(error, 'Unable to load profile')
  return data as Profile | null
}

/**
 * Whether the signed-in user is banned. Takes the access token because a ban ends the
 * session, and the client drops its own copy of the token when it finds out.
 */
export async function isUserBanned(userId: string, accessToken: string) {
  try {
    const { data } = await requireSupabase(supabase)
      .from('profiles')
      .select('is_banned')
      .eq('id', userId)
      .setHeader('Authorization', `Bearer ${accessToken}`)
      .maybeSingle()
    return Boolean(data?.is_banned)
  } catch {
    return false
  }
}

export async function updateProfile(userId: string, updates: ProfileInput) {
  const client = requireSupabase(supabase)
  const payload: ProfileUpdate = {
    username: updates.username,
    full_name: updates.full_name,
    avatar_url: updates.avatar_url,
  }

  const { data, error } = await client
    .from('profiles')
    .update(payload)
    .eq('id', userId)
    .select('*')
    .single()

  assertNoSupabaseError(error, 'Unable to update profile')
  await auditLog('profile_update', { action: 'update', userId })
  return data as Profile
}

export const getUserProfile = getProfile
