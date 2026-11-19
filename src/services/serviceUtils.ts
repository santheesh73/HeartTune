export function getErrorMessage(error: unknown, fallback = 'Something went wrong'): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object') {
    const obj = error as Record<string, unknown>
    if (typeof obj.message === 'string' && obj.message) return obj.message
    if (typeof obj.details === 'string' && obj.details) return obj.details
    if (typeof obj.error === 'string' && obj.error) return obj.error
  }
  if (typeof error === 'string') return error
  return fallback
}

export function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

export function isOfflineError(error: unknown): boolean {
  if (isOffline()) return true
  if (!error) return false

  const message = getErrorMessage(error).toLowerCase()
  const details = (
    error && typeof error === 'object' && typeof (error as Record<string, unknown>).details === 'string'
      ? ((error as Record<string, unknown>).details as string)
      : ''
  ).toLowerCase()

  const name = (
    error && typeof error === 'object' && typeof (error as Record<string, unknown>).name === 'string'
      ? ((error as Record<string, unknown>).name as string)
      : ''
  ).toLowerCase()

  const combined = `${message} ${details} ${name}`
  return (
    combined.includes('failed to fetch') ||
    combined.includes('fetch failed') ||
    combined.includes('networkerror') ||
    combined.includes('network error') ||
    combined.includes('load failed') ||
    combined.includes('supabase is not configured') ||
    combined.includes('unable to reach supabase') ||
    combined.includes('connection refused') ||
    combined.includes('aborted') ||
    combined.includes('aborterror') ||
    combined.includes('err_internet_disconnected') ||
    combined.includes('err_name_not_resolved') ||
    combined.includes('typeerror: failed to fetch')
  )
}

export function isValidUuid(str?: string | null): boolean {
  if (!str || typeof str !== 'string') return false
  return (
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(str.trim()) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str.trim())
  )
}

export function isLocalOrAnonymousUser(userId?: string | null): boolean {
  if (!userId || typeof userId !== 'string') return true
  const trimmed = userId.trim()
  return (
    trimmed.startsWith('anon_') ||
    trimmed.startsWith('guest') ||
    trimmed.startsWith('local-') ||
    trimmed === 'null' ||
    trimmed === 'undefined' ||
    !isValidUuid(trimmed)
  )
}

export function requireSupabase<T>(value: T | null, fallback?: string): T {
  if (value) return value

  throw new Error(
    fallback ||
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in your environment file.'
  )
}

export function assertNoSupabaseError(
  error: { message?: string } | null,
  fallback = 'Supabase request failed'
) {
  if (error) {
    throw new Error(error.message || fallback)
  }
}
