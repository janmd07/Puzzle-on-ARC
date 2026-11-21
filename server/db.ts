/** PostgreSQL access for the serverless API: one small pool per function instance. */
import pg from 'pg'
import { MIGRATIONS } from '../db/migrations/index.js'

export class ConfigError extends Error {}

let pool: pg.Pool | undefined

export function getPool(): pg.Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL
    if (!url) throw new ConfigError('DATABASE_URL is not set')
    pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8_000 })
    pool.on('error', (e) => console.error('Idle database client error', e.message))
  }
  return pool
}

export async function closePool(): Promise<void> {
  const p = pool
  pool = undefined
  migrated = undefined
  if (p) await p.end()
}

/** Run `fn` in one transaction. Rolls back on any error. */
export async function withTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    const out = await fn(client)
    await client.query('COMMIT')
    return out
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw e
  } finally {
    client.release()
  }
}

/**
 * Apply pending migrations under an advisory lock so concurrent cold starts cannot race.
 * Each migration commits together with its schema_migrations row.
 */
export async function migrate(p: pg.Pool = getPool()): Promise<string[]> {
  const client = await p.connect()
  const applied: string[] = []
  try {
    await client.query('SELECT pg_advisory_lock(727001)')
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
    const done = new Set((await client.query<{ version: string }>('SELECT version FROM schema_migrations')).rows.map((r) => r.version))
    for (const m of MIGRATIONS) {
      if (done.has(m.version)) continue
      try {
        await client.query('BEGIN')
        await client.query(m.sql)
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [m.version])
        await client.query('COMMIT')
        applied.push(m.version)
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw e
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => undefined)
    client.release()
  }
  return applied
}

let migrated: Promise<void> | undefined
/** Make sure the schema is current once per function instance. */
export function ensureSchema(): Promise<void> {
  migrated ??= migrate().then(
    () => undefined,
    (e) => {
      migrated = undefined
      throw e
    },
  )
  return migrated
}
