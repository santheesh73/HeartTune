/** Only paths on this site. Browsers read `//host` and `/\host` as other sites, and skip tabs and line breaks. */
function isSitePath(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith('/')) return false
  return !/^\/[/\\]/.test(value.replace(/[\t\n\r]/g, ''))
}

/**
 * Where to go after signing in: the page that asked for it, passed on by the router's state or,
 * after a redirect from the server, by `?from=`.
 */
export function getReturnPath(location: { search: string; state?: unknown }): string {
  const { state } = location
  const fromState = state && typeof state === 'object' && 'from' in state ? state.from : undefined
  const from = [fromState, new URLSearchParams(location.search).get('from')].find(isSitePath)
  return from && !/^\/login(?![\w-])/.test(from) ? from : '/'
}
