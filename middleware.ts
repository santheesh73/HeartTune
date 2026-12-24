import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { applySecurityHeaders } from './securityHeaders'
import { getReturnPath } from './src/utils/returnPath'
import { enforceRateLimit } from './utils/rate-limit'
import { updateSession } from './utils/supabase/middleware'

const PROTECTED_ROUTES = ['/profile', '/library', '/downloads', '/playlists', '/settings']
const PUBLIC_AUTH_ROUTES = ['/login', '/forgot-password']

function isProtectedRoute(pathname: string) {
  return PROTECTED_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}

function redirectToLogin(request: NextRequest) {
  const url = request.nextUrl.clone()
  url.pathname = '/login'
  // The page's own query travels inside `from`.
  url.search = ''
  url.searchParams.set('from', request.nextUrl.pathname + request.nextUrl.search)
  return NextResponse.redirect(url)
}

export async function middleware(request: NextRequest) {
  let session: ReturnType<typeof updateSession> | undefined
  const getSession = () => (session ??= updateSession(request))

  // Supabase may have refreshed the session. Those cookies must reach the browser on
  // every kind of response, otherwise the user is signed out.
  const finish = async (response: NextResponse) => {
    if (session) {
      const { response: sessionResponse } = await session
      if (sessionResponse !== response) {
        sessionResponse.cookies.getAll().forEach((cookie) => response.cookies.set(cookie))
      }
    }
    return applySecurityHeaders(response)
  }

  const rateLimitResponse = await enforceRateLimit(request, async () => (await getSession()).user)

  if (rateLimitResponse && rateLimitResponse.status !== 200) {
    return finish(rateLimitResponse)
  }

  const { pathname } = request.nextUrl
  const { response, user } = await getSession()
  const hasLocalSessionCookie = request.cookies.get('hearttune-session')?.value === '1'
  const isAuth = Boolean(user || hasLocalSessionCookie)

  if (isProtectedRoute(pathname) && !isAuth) {
    return finish(redirectToLogin(request))
  }

  if (isProtectedRoute(pathname) && user && !user.email_confirmed_at) {
    const url = request.nextUrl.clone()
    url.pathname = '/verify-email'
    url.search = ''
    url.searchParams.set('from', pathname + request.nextUrl.search)
    return finish(NextResponse.redirect(url))
  }

  if (PUBLIC_AUTH_ROUTES.includes(pathname) && (user?.email_confirmed_at || hasLocalSessionCookie)) {
    return finish(NextResponse.redirect(new URL(getReturnPath(request.nextUrl), request.url)))
  }

  if (rateLimitResponse) {
    for (const [key, value] of rateLimitResponse.headers) {
      if (key.toLowerCase().startsWith('x-ratelimit')) {
        response.headers.set(key, value)
      }
    }
  }

  return finish(response)
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|monitoring|api/artwork|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|woff|woff2|ttf|eot)).*)'],
}
