// Lets tests import and run the app's real TypeScript modules.
// Node strips the types; this hook only resolves the extensionless imports the app uses.
import { registerHooks } from 'node:module'

const stubs = new Map()

/** Replaces any import whose specifier ends with `suffix` by the given module source. */
export function stubModule(suffix, source) {
  stubs.set(suffix, `data:text/javascript,${encodeURIComponent(source)}`)
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    for (const [suffix, url] of stubs) {
      if (specifier.endsWith(suffix)) return { url, shortCircuit: true }
    }
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      for (const extension of ['.ts', '/index.ts', '.js']) {
        try {
          return nextResolve(specifier + extension, context)
        } catch {
          // Try the next extension
        }
      }
      throw error
    }
  },
})

/** In-memory stand-in for the Upstash REST API, covering the commands the app uses. */
export function createFakeUpstash() {
  const values = new Map()
  const sets = new Map()
  const globToRegex = (glob) =>
    new RegExp(
      `^${glob.replace(/\\(.)|([*])|([.+^${}()|[\]?])/g, (_, escaped, star, special) =>
        star ? '.*' : `\\${escaped ?? special}`
      )}$`
    )

  const run = ([name, ...args]) => {
    switch (String(name).toUpperCase()) {
      case 'MGET':
        return args.map((key) => values.get(key) ?? null)
      case 'SET':
        values.set(args[0], args[1])
        return 'OK'
      case 'DEL':
        return args.filter((key) => values.delete(key) || sets.delete(key)).length
      case 'SCAN': {
        const pattern = globToRegex(args[args.findIndex((a) => String(a).toUpperCase() === 'MATCH') + 1])
        return ['0', [...values.keys(), ...sets.keys()].filter((key) => pattern.test(key))]
      }
      case 'ZADD':
        sets.set(args[0], (sets.get(args[0]) || 0) + 1)
        return 1
      case 'ZCARD':
        return sets.get(args[0]) || 0
      default:
        return 0
    }
  }

  const handle = (body) => {
    const parsed = JSON.parse(body)
    return Array.isArray(parsed[0])
      ? parsed.map((command) => ({ result: run(command) }))
      : { result: run(parsed) }
  }

  return { values, sets, handle }
}
