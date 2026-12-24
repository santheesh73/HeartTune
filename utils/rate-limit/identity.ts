import type { NextRequest } from 'next/server'
import type { RateLimitRole } from './config'

export interface RequestIdentity {
  ip: string
  fingerprint: string
}

/** A user confirmed by Supabase Auth, never one read from an unverified cookie. */
export interface VerifiedUser {
  id: string
  app_metadata?: Record<string, unknown>
}

function normalizeIp(value: string | null) {
  if (!value) return 'unknown'
  return value.split(',')[0]?.trim() || 'unknown'
}

function roleFromUser(user: VerifiedUser): RateLimitRole {
  // Only app_metadata counts: users can edit their own user_metadata.
  if (user.app_metadata?.role === 'admin') return 'admin'
  if (user.app_metadata?.plan === 'premium') return 'premium'
  return 'authenticated'
}

function hashString(value: string) {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)
  }

  return (hash >>> 0).toString(36)
}

export function getRequestIdentity(request: NextRequest): RequestIdentity {
  const ip = normalizeIp(
    request.headers.get('x-forwarded-for') ||
      request.headers.get('x-real-ip') ||
      request.headers.get('cf-connecting-ip')
  )
  const userAgent = request.headers.get('user-agent') || ''
  const acceptLanguage = request.headers.get('accept-language') || ''
  const fingerprint = hashString(`${ip}|${userAgent}|${acceptLanguage}`)

  return {
    ip,
    fingerprint,
  }
}

export function getAccountIdentity(user: VerifiedUser | null) {
  return user
    ? { userId: user.id, role: roleFromUser(user) }
    : { userId: null, role: 'anonymous' as RateLimitRole }
}

