/**
 * Normalizes an array of numbers to the [0, 1] range using Min-Max scaling.
 * If all values are identical, returns an array of 0.5 (or fallback value).
 */
export function minMaxNormalize(values: number[], fallback = 0.5): number[] {
  if (!values.length) return []
  let min = values[0]
  let max = values[0]

  for (let i = 1; i < values.length; i++) {
    if (values[i] < min) min = values[i]
    if (values[i] > max) max = values[i]
  }

  const range = max - min
  if (range <= 1e-7) {
    return values.map(() => fallback)
  }

  return values.map((val) => Math.max(0, Math.min(1, (val - min) / range)))
}

/**
 * Normalizes a single value given known min and max bounds.
 */
export function clampNormalize(val: number, min = 0, max = 1): number {
  if (max <= min) return 0.5
  return Math.max(0, Math.min(1, (val - min) / (max - min)))
}
