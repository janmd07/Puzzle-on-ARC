/**
 * Puzzle on ARC score API as one Web-standard request handler.
 * Vercel runs it as a serverless function (api/index.ts); scripts/dev-api.ts wraps the same
 * handler for local development. All state lives in PostgreSQL.
 */
import { timingSafeEqual } from 'node:crypto'
import { isAddress } from 'viem'
import { dayEndsAt, dayIdFor } from '../src/game/modes.js'
import type { ModeFilter, Scope } from '../src/lib/indexTypes.js'
import { ConfigError, ensureSchema, getPool } from './db.js'
import { CHAIN_ID, corsRules, getConfig, missingConfig } from './env.js'
import { getIndexerStatus, loadEvents, runIndexer, syncOnRead } from './indexer.js'
import { buildLeaderboard, buildProfile, recentSubmissions } from './leaderboard.js'
import { hit, type Bucket } from './rateLimit.js'
import { createSession, getPlayer, listPending, maintenance, recordAchievements, sessionStatus, submitSession, type ApiResult } from './sessions.js'

const SCOPES: Scope[] = ['global', 'daily', 'weekly', 'monthly']
const intParam = (v: string | null, d: number) => (v !== null && /^\d{1,6}$/.test(v) ? Number(v) : d)

const toResponse = (r: ApiResult, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } })
const ok = (body: Record<string, unknown>) => ({ status: 200, body: { ok: true, ...body } })
const fail = (status: number, error: string): ApiResult => ({ status, body: { ok: false, error } })

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text()
  if (text.length > 64_000) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Vercel overwrites x-forwarded-for with the real client address, so its first entry is trustworthy there. */
function clientKey(req: Request): string {
  return req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown'
}

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin')
  if (!origin || !corsRules().some((r) => r.test(origin))) return {}
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-max-age': '600',
    vary: 'Origin',
  }
}

function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false // never open when the secret is not configured
  const given = Buffer.from(req.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

async function leaderboardRoute(url: URL): Promise<ApiResult> {
  const scope = url.searchParams.get('scope') as Scope
  if (!SCOPES.includes(scope)) return fail(400, 'Unknown scope.')
  const modeRaw = url.searchParams.get('mode') ?? 'all'
  const mode: ModeFilter = modeRaw === '0' ? 0 : modeRaw === '1' ? 1 : modeRaw === '2' ? 2 : 'all'
  const me = url.searchParams.get('me') ?? undefined
  await syncOnRead()
  const page = buildLeaderboard(
    await loadEvents(),
    {
      scope,
      mode,
      page: intParam(url.searchParams.get('page'), 1),
      pageSize: intParam(url.searchParams.get('pageSize'), 10),
      search: (url.searchParams.get('search') ?? '').slice(0, 42),
      me: me && isAddress(me) ? me : undefined,
    },
    Date.now(),
  )
  return ok({ ...page, status: await getIndexerStatus() })
}

async function route(req: Request, path: string, url: URL): Promise<ApiResult> {
  if (path === '/cron/index' && (req.method === 'GET' || req.method === 'POST')) {
    if (!cronAuthorized(req)) return fail(401, 'Unauthorized.')
    await ensureSchema()
    const run = await runIndexer({ maxMs: 50_000 })
    const cleanup = await maintenance()
    return { status: run.error && !run.locked ? 502 : 200, body: { ok: !run.error, run, cleanup, status: await getIndexerStatus() } }
  }

  if (req.method === 'GET' && path === '/health') {
    const dayId = dayIdFor(Date.now())
    const { signer, contract } = getConfig()
    await getPool().query('SELECT 1')
    return ok({ signer: signer.address, contract, chainId: CHAIN_ID, dayId, dayEndsAt: dayEndsAt(dayId), db: 'ok' })
  }

  const gate = async (bucket: Bucket): Promise<ApiResult | null> => {
    const r = await hit(bucket, clientKey(req))
    return r.ok ? null : { status: 429, body: { ok: false, error: 'Too many requests. Slow down a little.', retryAfterSec: r.retryAfterSec } }
  }

  if (req.method === 'GET') {
    const limited = await gate('read')
    if (limited) return limited
    if (path === '/status') return ok({ ...(await getIndexerStatus()) })
    if (path === '/leaderboard') return leaderboardRoute(url)
    if (path === '/recent') {
      await syncOnRead()
      return ok({ rows: recentSubmissions(await loadEvents(), 10), status: await getIndexerStatus() })
    }
    const pend = /^\/pending\/(0x[0-9a-fA-F]{40})$/.exec(path)
    if (pend) return listPending(pend[1])
    const sess = /^\/session\/(0x[0-9a-f]{64})$/.exec(path)
    if (sess) return sessionStatus(sess[1])
    const prof = /^\/profile\/(0x[0-9a-fA-F]{40})$/.exec(path)
    if (prof) {
      await syncOnRead()
      const profile = buildProfile(prof[1], await loadEvents(), await getPlayer(prof[1]), Date.now())
      await recordAchievements(prof[1], profile.achievements.filter((a) => a.unlocked).map((a) => a.id))
      return ok({ profile, status: await getIndexerStatus() })
    }
  }
  if (req.method === 'POST' && path === '/session') {
    const limited = await gate('session')
    if (limited) return limited
    const body = await readBody(req)
    return body ? createSession(body) : fail(400, 'Invalid request body.')
  }
  const match = /^\/session\/(0x[0-9a-f]{64})\/submit$/.exec(path)
  if (req.method === 'POST' && match) {
    const limited = await gate('submit')
    return limited ?? submitSession(match[1], await readBody(req))
  }
  if (req.method === 'POST' && path === '/index/refresh') {
    const limited = await gate('refresh')
    if (limited) return limited
    await runIndexer({ maxMs: 8_000, maxRanges: 5 })
    return ok({ status: await getIndexerStatus() })
  }
  return fail(404, 'Not found.')
}

export async function handle(req: Request): Promise<Response> {
  const cors = corsHeaders(req)
  if (req.method === 'OPTIONS') return new Response(null, { status: cors['access-control-allow-origin'] ? 204 : 403, headers: cors })
  const url = new URL(req.url)
  const path = url.pathname.replace(/^\/api(?=\/|$)/, '').replace(/\/+$/, '') || '/'
  try {
    // The cron route checks its own secret first so a misconfigured database still answers 401, not 503.
    if (path !== '/cron/index') {
      const missing = missingConfig()
      if (missing.length) return toResponse({ status: 503, body: { ok: false, error: 'The score server is not configured.', missing } }, cors)
    }
    if (path !== '/cron/index' || cronAuthorized(req)) await ensureSchema()
    return toResponse(await route(req, path, url), cors)
  } catch (e) {
    if (e instanceof ConfigError) return toResponse(fail(503, 'The score server is not configured.'), cors)
    console.error('API error:', e instanceof Error ? e.message : e)
    return toResponse(fail(500, 'Server error.'), cors)
  }
}
