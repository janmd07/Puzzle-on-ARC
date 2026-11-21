/** Fixed-window rate limiting kept in PostgreSQL so every function instance shares the same counters. */
import { createHash } from 'node:crypto'
import { getPool } from './db.js'

export interface LimitResult {
  ok: boolean
  retryAfterSec: number
}

export const LIMITS = {
  session: { limit: 10, windowMs: 60_000 },
  submit: { limit: 20, windowMs: 60_000 },
  read: { limit: 120, windowMs: 60_000 },
  refresh: { limit: 6, windowMs: 60_000 },
} as const
export type Bucket = keyof typeof LIMITS

/** Count one hit for `subject` in `bucket`. The upsert is atomic, so concurrent requests cannot undercount. */
export async function hit(bucket: Bucket, subject: string, now = Date.now()): Promise<LimitResult> {
  const { limit, windowMs } = LIMITS[bucket]
  // Hash the subject so raw IP addresses are not stored.
  const key = `${bucket}:${createHash('sha256').update(subject).digest('hex').slice(0, 32)}`
  const { rows } = await getPool().query<{ count: number; reset_at_ms: string }>(
    `INSERT INTO rate_limits (key, count, reset_at_ms) VALUES ($1, 1, $2)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.reset_at_ms <= $3 THEN 1 ELSE rate_limits.count + 1 END,
       reset_at_ms = CASE WHEN rate_limits.reset_at_ms <= $3 THEN $2 ELSE rate_limits.reset_at_ms END
     RETURNING count, reset_at_ms`,
    [key, now + windowMs, now],
  )
  const { count, reset_at_ms } = rows[0]
  if (Math.random() < 0.01) void getPool().query('DELETE FROM rate_limits WHERE reset_at_ms < $1', [now - 3_600_000]).catch(() => undefined)
  return count <= limit ? { ok: true, retryAfterSec: 0 } : { ok: false, retryAfterSec: Math.max(1, Math.ceil((Number(reset_at_ms) - now) / 1000)) }
}
