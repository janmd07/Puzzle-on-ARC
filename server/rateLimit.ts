/** Fixed-window rate limiter keyed by caller. In memory: resets on restart, which is fine for abuse control. */
export interface LimitResult {
  ok: boolean
  retryAfterSec: number
}

export function createLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>()
  return {
    check(key: string, now = Date.now()): LimitResult {
      if (hits.size > 10_000) {
        for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k)
      }
      const entry = hits.get(key)
      if (!entry || entry.resetAt <= now) {
        hits.set(key, { count: 1, resetAt: now + windowMs })
        return { ok: true, retryAfterSec: 0 }
      }
      entry.count++
      if (entry.count > limit) return { ok: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) }
      return { ok: true, retryAfterSec: 0 }
    },
  }
}
