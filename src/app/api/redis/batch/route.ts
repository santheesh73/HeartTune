import { NextResponse } from 'next/server'
import { Redis } from '@upstash/redis'
import { createClient } from '../../../../../utils/supabase/server'
import {
  MAX_BATCH_ITEMS,
  clampTtl,
  escapeGlob,
  isValidCacheKey,
  isValidCacheValue,
  userCacheKey,
} from '../../../../lib/server/userCache'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const MAX_SCAN_ROUNDS = 50

function getRedis() {
  const url = process.env.UPSTASH_REDIS_REST_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN
  if (url && token) return new Redis({ url, token })
  return null
}

async function getVerifiedUserId() {
  try {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    return data.user?.id ?? null
  } catch {
    // Supabase is not configured or unreachable: treat as signed out.
    return null
  }
}

function badRequest(error: string) {
  return NextResponse.json({ success: false, error, data: {} }, { status: 400 })
}

/**
 * Per-user recommendation cache. The browser chooses the key names, so every key is
 * stored under the signed-in user's own namespace: nobody can reach another user's
 * entries, shared caches (artwork, imports) or the rate-limit counters.
 */
export async function POST(request: Request) {
  const userId = await getVerifiedUserId()
  if (!userId) {
    return NextResponse.json({ success: false, error: 'Sign in required', data: {} }, { status: 401 })
  }

  const body = (await request.json().catch(() => null)) as {
    action?: unknown
    keys?: unknown
    items?: unknown
    prefix?: unknown
  } | null
  if (!body) return badRequest('Invalid JSON')

  const redis = getRedis()
  if (!redis) return NextResponse.json({ success: false, data: {} }) // Fallback

  try {
    if (body.action === 'GET') {
      const { keys } = body
      if (!Array.isArray(keys) || keys.length > MAX_BATCH_ITEMS || !keys.every(isValidCacheKey)) {
        return badRequest('Invalid keys')
      }
      if (!keys.length) return NextResponse.json({ data: {} })

      // mget returns values in the exact same order as keys
      const values = await redis.mget<unknown[]>(...keys.map((key) => userCacheKey(userId, key)))
      return NextResponse.json({ data: Object.fromEntries(keys.map((key, i) => [key, values[i]])) })
    }

    if (body.action === 'SET') {
      const { items } = body
      if (
        !Array.isArray(items) ||
        items.length > MAX_BATCH_ITEMS ||
        !items.every((item) => isValidCacheKey(item?.key) && isValidCacheValue(item?.value))
      ) {
        return badRequest('Invalid items')
      }
      if (!items.length) return NextResponse.json({ success: true })

      const p = redis.pipeline()
      for (const item of items) {
        p.set(userCacheKey(userId, item.key), item.value, { ex: clampTtl(item.ttlSeconds) })
      }
      await p.exec()
      return NextResponse.json({ success: true })
    }

    if (body.action === 'DEL_PREFIX') {
      const { prefix } = body
      if (!isValidCacheKey(prefix)) return badRequest('Invalid prefix')

      const match = `${escapeGlob(userCacheKey(userId, ''))}*${escapeGlob(prefix)}*`
      let cursor = '0'
      for (let round = 0; round < MAX_SCAN_ROUNDS; round += 1) {
        const [next, keys] = await redis.scan(cursor, { match, count: 1000 })
        if (keys.length) await redis.del(...keys)
        cursor = String(next)
        if (cursor === '0') break
      }
      return NextResponse.json({ success: true })
    }

    return badRequest('Invalid action')
  } catch {
    return NextResponse.json({ success: false, data: {} })
  }
}
