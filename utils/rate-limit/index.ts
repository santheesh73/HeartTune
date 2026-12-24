import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { assessRequest } from './bot'
import { BURST_RATE_LIMIT, classifyRateLimitRoute, getGlobalRule } from './config'
import { getAccountIdentity, getRequestIdentity, type VerifiedUser } from './identity'
import { applyRateLimitHeaders, createBlockedResponse, createRateLimitResponse } from './response'
import { checkSlidingWindowLimit } from './store'

function shouldRateLimit(pathname: string) {
  return pathname.startsWith('/api') || pathname.startsWith('/auth')
}

function logSecurityEvent(type: string, details: Record<string, unknown>) {
  console.warn(
    JSON.stringify({
      type,
      at: new Date().toISOString(),
      ...details,
    })
  )
}

/**
 * `getUser` must return a user verified by Supabase. It is only called once the cheap
 * bot and burst checks pass, so floods are rejected without a call to Supabase.
 */
export async function enforceRateLimit(
  request: NextRequest,
  getUser: () => Promise<VerifiedUser | null>
): Promise<NextResponse | null> {
  if (process.env.NODE_ENV !== 'production' && process.env.ENABLE_RATE_LIMIT_IN_DEV !== 'true') {
    return null
  }

  const { pathname, searchParams } = request.nextUrl

  if (!shouldRateLimit(pathname)) return null

  const requestIdentity = getRequestIdentity(request)
  const botAssessment = assessRequest(request.headers, pathname)

  if (botAssessment.blocked) {
    logSecurityEvent('request_blocked', {
      ...requestIdentity,
      pathname,
      score: botAssessment.score,
      reasons: botAssessment.reasons,
    })
    return createBlockedResponse(botAssessment.reasons.join(',') || 'suspicious_request')
  }

  const burstResult = await checkSlidingWindowLimit(
    'burst',
    `fp:${requestIdentity.fingerprint}`,
    BURST_RATE_LIMIT.limit,
    BURST_RATE_LIMIT.windowSeconds
  )

  if (!burstResult.allowed) {
    logSecurityEvent('rate_limit_exceeded', {
      category: 'burst',
      ...requestIdentity,
      pathname,
    })
    return createRateLimitResponse(burstResult, 'burst_limit_exceeded')
  }

  const identity = { ...requestIdentity, ...getAccountIdentity(await getUser()) }

  if (identity.role === 'admin') return null

  const globalRule = getGlobalRule(identity.role)
  const globalIdentifier = identity.userId ? `user:${identity.userId}` : `ip:${identity.ip}`
  let lastResult = burstResult

  if (globalRule) {
    const globalResult = await checkSlidingWindowLimit(
      'global',
      globalIdentifier,
      globalRule.limit,
      globalRule.windowSeconds
    )

    lastResult = globalResult

    if (!globalResult.allowed) {
      logSecurityEvent('rate_limit_exceeded', {
        category: 'global',
        role: identity.role,
        ip: identity.ip,
        userId: identity.userId,
        pathname,
      })
      return createRateLimitResponse(globalResult, 'global_limit_exceeded')
    }
  }

  const routePolicy = classifyRateLimitRoute(pathname, searchParams)

  if (routePolicy) {
    const routeIdentifier =
      routePolicy.keyScope === 'userOrIp' && identity.userId
        ? `user:${identity.userId}`
        : `ip:${identity.ip}`
    const routeResult = await checkSlidingWindowLimit(
      routePolicy.category,
      routeIdentifier,
      routePolicy.limit,
      routePolicy.windowSeconds
    )

    lastResult = routeResult

    if (!routeResult.allowed) {
      logSecurityEvent('rate_limit_exceeded', {
        category: routePolicy.category,
        role: identity.role,
        ip: identity.ip,
        userId: identity.userId,
        pathname,
      })
      return createRateLimitResponse(routeResult, `${routePolicy.category}_limit_exceeded`)
    }
  }

  return applyRateLimitHeaders(NextResponse.next(), lastResult)
}

