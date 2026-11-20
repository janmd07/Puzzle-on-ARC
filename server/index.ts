/**
 * Puzzle on ARC score authority.
 *
 * Starts game sessions, replays submitted move lists with the shared game
 * engine, and signs an EIP-712 ScoreAuthorization for the validated score. The
 * ArcMatch36Score contract only accepts scores that carry this signature.
 *
 * Run with: bun run server
 */
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { isAddress, keccak256, toHex, recoverMessageAddress, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { GAME_MODE, MODES, dailyMessage, TIME_ATTACK_GRACE_MS, dayEndsAt, dayIdFor, isGameMode, type GameMode } from '../src/game/modes'
import { parseMoves, replay } from '../src/game/replay'
import { countKinds } from '../src/game/engine'
import { requireChain } from '../src/onchain-facts'
import type { Scope, ModeFilter } from '../src/lib/indexTypes'
import { createIndexer } from './indexer'
import { buildLeaderboard, buildProfile, recentSubmissions } from './leaderboard'
import { createLimiter } from './rateLimit'
import { debouncedSaver, emptyPlayer, loadJson, type PlayerRecord } from './store'

const PORT = Number(process.env.PORT ?? 3001)
const SIGNER_KEY = process.env.SCORE_SIGNER_PRIVATE_KEY as Hex | undefined
const CONTRACT = process.env.VITE_SCORE_CONTRACT_ADDRESS as Hex | undefined
const CHAIN_ID = arcTestnet.id
const MAX_SCORE = 100_000
const AUTH_TTL_SECONDS = 3600
const SESSION_TTL_MS = 2 * 60 * 60 * 1000
const MAX_SESSIONS = 5000
const DATA_FILE = new URL('./data/sessions.json', import.meta.url).pathname

if (!SIGNER_KEY || !CONTRACT || !isAddress(CONTRACT)) {
  console.error('Missing SCORE_SIGNER_PRIVATE_KEY or VITE_SCORE_CONTRACT_ADDRESS in .env')
  process.exit(1)
}
const signer = privateKeyToAccount(SIGNER_KEY)

interface Authorization {
  player: string
  sessionId: string
  score: string
  gameMode: number
  challengeId: number
  deadline: string
  signature: string
}
interface Session {
  id: string
  player: string
  mode: GameMode
  seed: number
  dayId: number
  startedAt: number
  status: 'active' | 'validated' | 'rejected'
  score?: number
  error?: string
  authorization?: Authorization
}

const sessions = new Map<string, Session>()
for (const sess of loadJson<Session[]>(DATA_FILE, [])) sessions.set(sess.id, sess)
const persist = debouncedSaver(DATA_FILE, () => [...sessions.values()])

const PLAYERS_FILE = new URL('./data/players.json', import.meta.url).pathname
const players = new Map<string, PlayerRecord>(Object.entries(loadJson<Record<string, PlayerRecord>>(PLAYERS_FILE, {})))
const persistPlayers = debouncedSaver(PLAYERS_FILE, () => Object.fromEntries(players))

function recordVerifiedGame(address: string, stats: { matches: number; bestChain: number; combos: number; kindsMask: number }) {
  const rec = players.get(address) ?? emptyPlayer()
  rec.verifiedGames++
  rec.everMatched ||= stats.matches > 0
  rec.everCombo ||= stats.combos > 0
  rec.bestChain = Math.max(rec.bestChain, stats.bestChain)
  rec.bestKindCount = Math.max(rec.bestKindCount, countKinds(stats.kindsMask))
  players.set(address, rec)
  persistPlayers()
}

/** RPC for log reads: the sandbox proxy when it covers this chain, else a public URL from the chain registry. */
function resolveRpcUrl(): string {
  const chainKey = 'Arc_Testnet'
  const direct = process.env[`RPC_URL_${chainKey}`]
  if (direct) return direct
  const covered = (process.env.RPC_PROXY_CHAINS ?? '').split(',').includes(chainKey)
  if (process.env.RPC_PROXY_BASE_URL && process.env.RPC_PROXY_TOKEN && covered) {
    return `${process.env.RPC_PROXY_BASE_URL}/api/rpc/${chainKey}?_rpc_token=${process.env.RPC_PROXY_TOKEN}`
  }
  console.warn('Arc RPC proxy not available; indexing over the public RPC, which may rate-limit.')
  return requireChain(CHAIN_ID).rpcUrls[0]
}

function deployTx(): Hex | undefined {
  try {
    const meta = JSON.parse(readFileSync(new URL('../contracts/contract-metadata/ArcMatch36Score.json', import.meta.url).pathname, 'utf8')) as {
      contract_deployments?: { address: string; txHash?: string }[]
    }
    const d = meta.contract_deployments?.find((x) => x.address.toLowerCase() === CONTRACT?.toLowerCase())
    return d?.txHash && d.txHash.length === 66 ? (d.txHash as Hex) : undefined
  } catch {
    return undefined
  }
}

const indexer = createIndexer({
  contract: CONTRACT,
  chainId: CHAIN_ID,
  rpcUrl: resolveRpcUrl(),
  file: new URL('./data/index.json', import.meta.url).pathname,
  deployTxHash: deployTx(),
  startBlock: process.env.INDEX_START_BLOCK ? Number(process.env.INDEX_START_BLOCK) : undefined,
})
indexer.start()

function prune(now: number) {
  for (const [id, s] of sessions) {
    // Daily records are kept for the day so the one-run rule survives restarts.
    const keep = s.mode === GAME_MODE.DAILY && s.dayId >= dayIdFor(now) - 1
    if (!keep && now - s.startedAt > SESSION_TTL_MS) sessions.delete(id)
  }
}

function dailySeed(dayId: number): number {
  const hash = keccak256(toHex(`${SIGNER_KEY}:daily:${dayId}`))
  return Number(BigInt(hash.slice(0, 10)) & 0xffffffffn)
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fail = (status: number, error: string) => json({ ok: false, error }, status)

async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text()
  if (text.length > 64_000) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

async function signAuthorization(s: Session): Promise<Authorization> {
  const challengeId = s.mode === GAME_MODE.DAILY ? s.dayId : 0
  const deadline = BigInt(Math.floor(Date.now() / 1000) + AUTH_TTL_SECONDS)
  const message = {
    player: s.player as Hex,
    sessionId: s.id as Hex,
    score: BigInt(s.score ?? 0),
    gameMode: s.mode,
    challengeId,
    deadline,
  }
  const signature = await signer.signTypedData({
    domain: { name: 'ArcMatch36Score', version: '1', chainId: CHAIN_ID, verifyingContract: CONTRACT as Hex },
    types: {
      ScoreAuthorization: [
        { name: 'player', type: 'address' },
        { name: 'sessionId', type: 'bytes32' },
        { name: 'score', type: 'uint256' },
        { name: 'gameMode', type: 'uint8' },
        { name: 'challengeId', type: 'uint32' },
        { name: 'deadline', type: 'uint64' },
      ],
    },
    primaryType: 'ScoreAuthorization',
    message,
  })
  return {
    player: message.player,
    sessionId: message.sessionId,
    score: message.score.toString(),
    gameMode: message.gameMode,
    challengeId,
    deadline: deadline.toString(),
    signature,
  }
}

async function createSession(req: Request): Promise<Response> {
  const body = await readBody(req)
  if (!body) return fail(400, 'Invalid request body.')
  const { address, mode, signature } = body
  if (typeof address !== 'string' || !isAddress(address)) return fail(400, 'A valid wallet address is required.')
  if (!isGameMode(mode)) return fail(400, 'Unknown game mode.')
  const player = address.toLowerCase()
  const now = Date.now()
  prune(now)
  if (sessions.size >= MAX_SESSIONS) return fail(503, 'The server is busy. Try again shortly.')

  const dayId = dayIdFor(now)
  let seed = randomBytes(4).readUInt32BE(0)

  if (mode === GAME_MODE.DAILY) {
    if (typeof signature !== 'string') return fail(400, 'Sign the daily challenge message to start.')
    try {
      const recovered = await recoverMessageAddress({ message: dailyMessage(dayId, address), signature: signature as Hex })
      if (recovered.toLowerCase() !== player) return fail(401, 'That signature is not from this wallet.')
    } catch {
      return fail(401, 'Could not verify the wallet signature.')
    }
    const existing = [...sessions.values()].find((s) => s.mode === GAME_MODE.DAILY && s.dayId === dayId && s.player === player)
    if (existing) return fail(409, 'You already started today\u2019s challenge. Come back tomorrow.')
    seed = dailySeed(dayId)
  }

  const session: Session = {
    id: toHex(randomBytes(32)),
    player,
    mode,
    seed,
    dayId,
    startedAt: now,
    status: 'active',
  }
  sessions.set(session.id, session)
  persist()
  const config = MODES[mode]
  return json({
    ok: true,
    sessionId: session.id,
    seed,
    mode,
    dayId,
    maxMoves: config.maxMoves,
    durationMs: config.durationMs,
    startedAt: now,
    endsAt: mode === GAME_MODE.DAILY ? dayEndsAt(dayId) : null,
  })
}

async function submitSession(req: Request, id: string): Promise<Response> {
  const s = sessions.get(id)
  if (!s) return fail(404, 'Session not found or expired.')
  if (s.status === 'validated') return json({ ok: true, score: s.score, authorization: await signAuthorization(s) })
  if (s.status === 'rejected') return fail(409, s.error ?? 'This session was rejected.')

  const body = await readBody(req)
  const moves = body ? parseMoves(body.moves) : null
  if (!moves) return fail(400, 'Invalid move list.')

  const elapsed = Date.now() - s.startedAt
  const config = MODES[s.mode]
  const reject = (error: string) => {
    s.status = 'rejected'
    s.error = error
    persist()
    return fail(422, error)
  }

  const lastT = moves.length > 0 ? moves[moves.length - 1].t : 0
  if (lastT > elapsed + TIME_ATTACK_GRACE_MS) return reject('Move timing does not match the session clock.')
  if (s.mode === GAME_MODE.TIME_ATTACK && elapsed < config.durationMs - TIME_ATTACK_GRACE_MS) {
    return reject('The Time Attack clock had not finished yet.')
  }
  if (elapsed > SESSION_TTL_MS) return reject('This session expired.')

  const result = replay(s.mode, s.seed, moves)
  if (!result.ok) return reject(result.error)
  if (result.score <= 0 || result.score > MAX_SCORE) return reject('Score is outside the accepted range.')

  s.status = 'validated'
  s.score = result.score
  recordVerifiedGame(s.player, result.state)
  persist()
  return json({ ok: true, score: result.score, authorization: await signAuthorization(s) })
}

const limits = {
  session: createLimiter(10, 60_000),
  submit: createLimiter(20, 60_000),
  read: createLimiter(120, 60_000),
  refresh: createLimiter(6, 60_000),
}

function clientKey(req: Request, ip: string | undefined): string {
  // Behind the preview proxy every request shares one socket address, so prefer the forwarded client.
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return fwd || ip || 'unknown'
}

const SCOPES: Scope[] = ['global', 'daily', 'weekly', 'monthly']
const intParam = (v: string | null, d: number) => (v !== null && /^\d{1,6}$/.test(v) ? Number(v) : d)

function leaderboardRoute(url: URL): Response {
  const scope = url.searchParams.get('scope') as Scope
  const modeRaw = url.searchParams.get('mode') ?? 'all'
  if (!SCOPES.includes(scope)) return fail(400, 'Unknown scope.')
  const mode: ModeFilter = modeRaw === 'all' ? 'all' : modeRaw === '0' ? 0 : modeRaw === '1' ? 1 : modeRaw === '2' ? 2 : 'all'
  const me = url.searchParams.get('me') ?? undefined
  const search = (url.searchParams.get('search') ?? '').slice(0, 42)
  const page = buildLeaderboard(
    indexer.events(),
    { scope, mode, page: intParam(url.searchParams.get('page'), 1), pageSize: intParam(url.searchParams.get('pageSize'), 10), search, me: me && isAddress(me) ? me : undefined },
    Date.now(),
  )
  return json({ ok: true, ...page, status: indexer.status() })
}

Bun.serve({
  port: PORT,
  async fetch(req, srv) {
    const url = new URL(req.url)
    const path = url.pathname
    const key = clientKey(req, srv.requestIP(req)?.address)
    const gate = (limiter: ReturnType<typeof createLimiter>) => {
      const r = limiter.check(key)
      return r.ok ? null : new Response(JSON.stringify({ ok: false, error: 'Too many requests. Slow down a little.' }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': String(r.retryAfterSec) } })
    }
    try {
      if (req.method === 'GET') {
        const limited = gate(limits.read)
        if (limited) return limited
        if (path === '/health') {
          const dayId = dayIdFor(Date.now())
          return json({ ok: true, signer: signer.address, contract: CONTRACT, chainId: CHAIN_ID, dayId, dayEndsAt: dayEndsAt(dayId) })
        }
        if (path === '/status') return json({ ok: true, ...indexer.status() })
        if (path === '/leaderboard') return leaderboardRoute(url)
        if (path === '/recent') return json({ ok: true, rows: recentSubmissions(indexer.events(), 10), status: indexer.status() })
        const prof = /^\/profile\/(0x[0-9a-fA-F]{40})$/.exec(path)
        if (prof) {
          const addr = prof[1]
          const rec = players.get(addr.toLowerCase()) ?? emptyPlayer()
          return json({ ok: true, profile: buildProfile(addr, indexer.events(), rec, Date.now()), status: indexer.status() })
        }
      }
      if (req.method === 'POST' && path === '/session') {
        const limited = gate(limits.session)
        return limited ?? (await createSession(req))
      }
      const match = /^\/session\/(0x[0-9a-f]{64})\/submit$/.exec(path)
      if (req.method === 'POST' && match) {
        const limited = gate(limits.submit)
        return limited ?? (await submitSession(req, match[1]))
      }
      if (req.method === 'POST' && path === '/index/refresh') {
        const limited = gate(limits.refresh)
        if (limited) return limited
        await indexer.refresh()
        return json({ ok: true, status: indexer.status() })
      }
      return fail(404, 'Not found.')
    } catch (e) {
      console.error(e)
      return fail(500, 'Server error.')
    }
  },
})

console.log(`Puzzle on ARC score authority listening on :${PORT} (signer ${signer.address})`)
