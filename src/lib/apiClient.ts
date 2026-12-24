const DEFAULT_TIMEOUT_MS = 10_000
const CIRCUIT_FAILURE_THRESHOLD = 20
const CIRCUIT_COOLDOWN_MS = 15_000
const MAX_CONCURRENT_REQUESTS = 30

let activeRequests = 0
const requestQueue: (() => void)[] = []

function acquireSlot(): Promise<void> {
  if (activeRequests < MAX_CONCURRENT_REQUESTS) {
    activeRequests += 1
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    requestQueue.push(() => {
      activeRequests += 1
      resolve()
    })
  })
}

function releaseSlot() {
  activeRequests = Math.max(0, activeRequests - 1)
  const next = requestQueue.shift()
  if (next) {
    next()
  }
}

interface CircuitState {
  failures: number
  openedAt: number
}

interface SecureFetchOptions<T> extends RequestInit {
  timeoutMs?: number
  retries?: number
  validate?: (value: unknown) => value is T
}

const circuits = new Map<string, CircuitState>()

export function getOriginBase(): string {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin
  }
  return process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000'
}

function circuitKey(url: string) {
  return new URL(url, getOriginBase()).origin
}

function assertAllowedUrl(url: string) {
  const base = getOriginBase()
  const target = new URL(url, base)
  const allowedOrigins = new Set([
    base,
    new URL(process.env.NEXT_PUBLIC_SAAVN_API_URL || 'https://saavn.sumit.co').origin,
    'https://jiosaavn-api-v4.vercel.app',
    'https://api.dicebear.com',
  ])

  if (!allowedOrigins.has(target.origin)) {
    throw new Error(`Blocked request to unauthorized origin: ${target.origin}`)
  }
}

function isCircuitOpen(key: string) {
  const state = circuits.get(key)
  if (!state || state.failures < CIRCUIT_FAILURE_THRESHOLD) return false
  if (Date.now() - state.openedAt > CIRCUIT_COOLDOWN_MS) {
    circuits.delete(key)
    return false
  }
  return true
}

function recordFailure(key: string) {
  const current = circuits.get(key) || { failures: 0, openedAt: 0 }
  const nextFailures = current.failures + 1
  circuits.set(key, {
    failures: nextFailures,
    openedAt: nextFailures >= CIRCUIT_FAILURE_THRESHOLD && !current.openedAt
      ? Date.now()
      : current.openedAt,
  })
}

function recordSuccess(key: string) {
  circuits.delete(key)
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function secureJsonFetch<T>(url: string, options: SecureFetchOptions<T> = {}): Promise<T> {
  assertAllowedUrl(url)

  const key = circuitKey(url)
  if (isCircuitOpen(key)) {
    throw new Error('External API is temporarily unavailable.')
  }

  await acquireSlot()
  try {
    const { timeoutMs = DEFAULT_TIMEOUT_MS, retries = 1, validate, signal: callerSignal, ...fetchOptions } = options

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      callerSignal?.throwIfAborted()
      const controller = new AbortController()
      const abort = () => controller.abort()
      callerSignal?.addEventListener('abort', abort)
      const timeout = setTimeout(abort, timeoutMs)

      try {
        const response = await fetch(url, {
          ...fetchOptions,
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            ...fetchOptions.headers,
          },
        })

        if (!response.ok) {
          if (response.status === 429 && attempt < retries) {
            await delay(600 * (attempt + 1) + Math.random() * 300)
            continue
          }
          throw new Error(`API error: ${response.status}`)
        }

        const json = (await response.json()) as unknown
        if (validate && !validate(json)) {
          throw new Error('API response validation failed.')
        }

        recordSuccess(key)
        return json as T
      } catch (error) {
        // The caller lost interest. Nothing is wrong with the API.
        callerSignal?.throwIfAborted()
        if (attempt >= retries) {
          recordFailure(key)
          throw error
        }
        await delay(250 * (attempt + 1))
      } finally {
        clearTimeout(timeout)
        callerSignal?.removeEventListener('abort', abort)
      }
    }

    throw new Error('API request failed.')
  } finally {
    releaseSlot()
  }
}
