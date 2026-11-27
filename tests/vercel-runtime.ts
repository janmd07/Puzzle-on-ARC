/**
 * Runs the API the way Vercel's Node runtime does: every TypeScript file is compiled to plain ES
 * modules (no bundling, no Bun), loaded by Node, and called through the same Web `fetch` export that
 * api/index.ts exposes. Two separate Node processes share only the PostgreSQL database, which proves
 * state persists across function invocations. Indexing reads the REAL Arc Testnet contract.
 *
 * Run: bun run tests/vercel-runtime.ts   (needs local Postgres, network access to the Arc RPC)
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { getPool } from '../server/db'
import { createTestDb, testSignerKey } from './helpers/db'
import { playGreedy } from './helpers/play'

const OUT = '.vtest'
let failed = 0
const check = (name: string, pass: boolean, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`)
  if (!pass) failed++
}

rmSync(OUT, { recursive: true, force: true })
const build = spawnSync(
  'node_modules/.bin/esbuild',
  ['api/index.ts', 'server/handler.ts', 'server/db.ts', 'server/env.ts', 'server/indexer.ts', 'server/leaderboard.ts', 'server/rateLimit.ts', 'server/sessions.ts', 'server/signing.ts', 'db/migrations/index.ts',
    'src/game/engine.ts', 'src/game/modes.ts', 'src/game/replay.ts', 'src/game/rng.ts', 'src/onchain-facts.ts', 'src/lib/indexTypes.ts',
    `--outdir=${OUT}`, '--outbase=.', '--format=esm', '--platform=node', '--target=node20'],
  { encoding: 'utf8' },
)
check('TypeScript compiles to Node ES modules', build.status === 0, build.stderr.slice(0, 200))

writeFileSync(
  `${OUT}/harness.mjs`,
  `import { createServer } from 'node:http'
import fn from './api/index.js'
const server = createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = chunks.length ? Buffer.concat(chunks) : undefined
  const request = new Request('http://localhost' + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body })
  const response = await fn.fetch(request)
  res.writeHead(response.status, Object.fromEntries(response.headers))
  res.end(Buffer.from(await response.arrayBuffer()))
})
server.listen(Number(process.env.PORT), () => console.log('ready'))
`,
)
mkdirSync(OUT, { recursive: true })

const db = await createTestDb()
const deployBlock = '73128067' // block of the contract's deployment transaction
const procs: ChildProcess[] = []
function start(port: number): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const p = spawn('node', [`${OUT}/harness.mjs`], {
      env: {
        PATH: process.env.PATH,
        PORT: String(port),
        DATABASE_URL: process.env.DATABASE_URL,
        SCORE_SIGNER_PRIVATE_KEY: testSignerKey,
        VITE_SCORE_CONTRACT_ADDRESS: process.env.VITE_SCORE_CONTRACT_ADDRESS,
        CRON_SECRET: 'runtime-test-secret',
        INDEX_START_BLOCK: deployBlock,
      },
    })
    procs.push(p)
    let errOut = ''
    p.stderr?.on('data', (d) => (errOut += d))
    p.stdout?.on('data', (d) => String(d).includes('ready') && resolve(p))
    p.on('exit', (c) => reject(new Error(`exited ${c}: ${errOut.slice(0, 300)}`)))
  })
}
const api = (port: number, path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, init).then(async (r) => ({ status: r.status, json: (await r.json()) as ReturnType<typeof JSON.parse> }))

try {
  const a = await start(3101)
  const health = await api(3101, '/api/health')
  check('Node process A answers /api/health', health.status === 200 && health.json.chainId === 5042002, JSON.stringify(health.json).slice(0, 120))

  const player = privateKeyToAccount(generatePrivateKey())
  const created = await api(3101, '/api/session', { method: 'POST', body: JSON.stringify({ address: player.address, mode: 0 }) })
  check('A creates a session', created.status === 200 && !!created.json.sessionId)
  a.kill('SIGKILL') // the function instance disappears
  await new Promise((r) => setTimeout(r, 300))

  await getPool().query('UPDATE sessions SET started_at_ms = started_at_ms - 120000 WHERE id = $1', [created.json.sessionId])
  await start(3102)
  const { moves, score } = playGreedy(created.json.seed, 60)
  const submitted = await api(3102, `/api/session/${created.json.sessionId}/submit`, { method: 'POST', body: JSON.stringify({ moves, score: 99999 }) })
  check('A fresh process B validates the session A created (state persisted in PostgreSQL)', submitted.status === 200 && submitted.json.score === score, `score ${submitted.json.score}`)
  check('B returns a signed authorization bound to the wallet', submitted.json.authorization?.player === player.address.toLowerCase() && /^0x[0-9a-f]{130}$/i.test(submitted.json.authorization?.signature))
  const again = await api(3102, `/api/session/${created.json.sessionId}/submit`, { method: 'POST', body: JSON.stringify({ moves: [] }) })
  check('The consumed session returns the stored score, not a new one', again.status === 200 && again.json.score === score)

  const lb = await api(3102, '/api/leaderboard?scope=global&mode=all')
  const top = lb.json.rows?.[0]
  check('Leaderboard reads the real contract event from its deployment block, reporting catch-up honestly', lb.status === 200 && top?.score === 9085 && /^0x[0-9a-f]{64}$/.test(top?.txHash), JSON.stringify({ top, status: lb.json.status }).slice(0, 260))

  const noAuth = await api(3102, '/api/cron/index')
  // A fresh database has to read every block since deployment. One cron run is time-bounded, so a long chain may need a few runs.
let withAuth = await api(3102, '/api/cron/index', { headers: { authorization: 'Bearer runtime-test-secret' } })
for (let i = 0; i < 3 && withAuth.json.run?.caughtUp !== true && !withAuth.json.run?.error; i++) {
  withAuth = await api(3102, '/api/cron/index', { headers: { authorization: 'Bearer runtime-test-secret' } })
}
check('Cron endpoint refuses callers without the secret', noAuth.status === 401)
  check('Cron endpoint runs with the secret, advances the cursor, and stops cleanly if the public RPC throttles it', withAuth.json.run?.ran === true && withAuth.json.run?.lastBlock > 73128066 && (withAuth.json.run?.caughtUp === true || /exceeds defined limit|rate/i.test(withAuth.json.run?.error ?? '')), JSON.stringify(withAuth.json.run))

  const leaked = JSON.stringify([health.json, submitted.json, lb.json, withAuth.json])
  check('No secret material appears in any response', !leaked.includes(testSignerKey.slice(2)) && !leaked.includes('runtime-test-secret'))
} finally {
  for (const p of procs) p.kill('SIGKILL')
  await db.drop()
  rmSync(OUT, { recursive: true, force: true })
}
console.log(failed === 0 ? 'ALL PASSED' : `${failed} FAILED`)
process.exit(failed === 0 ? 0 : 1)
