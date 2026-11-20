/**
 * Deterministic PRNG (mulberry32). The same seed always yields the same board
 * and the same refills, so a server can replay a recorded game exactly.
 */
export interface RngResult {
  value: number
  state: number
}

export function nextUint(state: number): RngResult {
  const a = (state + 0x6d2b79f5) >>> 0
  let t = Math.imul(a ^ (a >>> 15), a | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return { value: (t ^ (t >>> 14)) >>> 0, state: a }
}

/** Uniform-enough integer in [0, max). */
export function randInt(state: number, max: number): RngResult {
  const r = nextUint(state)
  return { value: r.value % max, state: r.state }
}
