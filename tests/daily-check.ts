/**
 * Daily Challenge rules against a running API and the real Arc contract, with a throwaway wallet:
 *  - a wallet can start only one Daily session per day (API, database index)
 *  - after its score is on-chain it cannot start another, and the contract itself refuses a second one
 *    (a second approval is signed locally with the signer key from .env, only to ask the contract; it is never broadcast)
 * Run: API=http://localhost:3001 KEYFILE=/path/to/throwaway.key bun run tests/daily-check.ts
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { CELLS, COLS, applyMove, createGame } from '../src/game/engine'
import { dailyMessage } from '../src/game/modes'
import { describeError, scoreAbi } from '../src/lib/contract'
import { SCORE_AUTHORIZATION_TYPES } from '../server/signing'

/** A throwaway wallet key kept in a file outside the repository. Never a personal wallet. */
function requiredKeyFile(): string {
  const f = process.env.KEYFILE
  if (!f) throw new Error('Set KEYFILE to a file holding a throwaway test wallet key (outside the repo).')
  return f
}
const API = process.env.API ?? 'http://localhost:3001'
const CONTRACT = '0x9a84014cf4fa85267486c714efe3e39afa142b06' as Hex
const player = privateKeyToAccount(readFileSync(requiredKeyFile(), 'utf8').trim() as Hex)
const pub = createPublicClient({ chain: arcTestnet, transport: http() })
const wallet = createWalletClient({ account: player, chain: arcTestnet, transport: http() })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let fails = 0
const check = (n: string, ok: boolean, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  ' + d : ''}`); if (!ok) fails++ }
const api = async (path: string, body?: unknown) => {
  const r = await fetch(`${API}/api${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: (await r.json()) as ReturnType<typeof JSON.parse> }
}

const health = await api('/health')
const dayId = health.json.dayId as number
const signature = await player.signMessage({ message: dailyMessage(dayId, player.address) })
const used = await pub.readContract({ address: CONTRACT, abi: scoreAbi, functionName: 'hasSubmittedDaily', args: [player.address, dayId] })
console.log(`day ${dayId}, wallet ${player.address}, already submitted today on-chain: ${used}`)

const first = await api('/session', { address: player.address, mode: 2, signature })
if (used || first.status === 409) {
  check('a second Daily start the same day is refused', first.status === 409, first.json.error)
  process.exit(fails ? 1 : 0)
}
check('first Daily start is accepted', first.status === 200)
const second = await api('/session', { address: player.address, mode: 2, signature })
check('a second Daily start the same day is refused (one scored run per wallet per day)', second.status === 409, second.json.error)
const other = privateKeyToAccount(`0x${'42'.repeat(32)}`)
const otherStart = await api('/session', { address: other.address, mode: 2, signature: await other.signMessage({ message: dailyMessage(dayId, other.address) }) })
check('another wallet can still start its own Daily run', otherStart.status === 200)

const { sessionId, seed } = first.json as { sessionId: Hex; seed: number }
let g = createGame(seed)
const moves: { a: number; b: number; t: number }[] = []
for (let n = 0; n < 60; n++) {
  let best: { a: number; b: number; gain: number } | null = null
  for (let i = 0; i < CELLS; i++) for (const j of [i + 1, i + COLS]) {
    if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
    const r = applyMove(g, i, j)
    if (r.valid && (!best || r.gained > best.gain)) best = { a: i, b: j, gain: r.gained }
  }
  g = applyMove(g, best!.a, best!.b).state
  moves.push({ a: best!.a, b: best!.b, t: 650 * (n + 1) })
}
await sleep(41_000)
const done = await api(`/session/${sessionId}/submit`, { moves })
check('server verifies the Daily run', done.status === 200 && done.json.score === g.score, `score ${done.json.score}`)
const a = done.json.authorization as { sessionId: Hex; score: string; gameMode: number; challengeId: number; deadline: string; signature: Hex }
check('Daily authorization carries today\'s challenge id', a.challengeId === dayId && a.gameMode === 2)
const args = [a.sessionId, BigInt(a.score), a.gameMode, a.challengeId, BigInt(a.deadline), a.signature] as const
const hash = await wallet.writeContract({ address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args })
const rc = await pub.waitForTransactionReceipt({ hash })
check('Daily score confirmed on-chain', rc.status === 'success', hash)
check('contract now records the day as submitted', await pub.readContract({ address: CONTRACT, abi: scoreAbi, functionName: 'hasSubmittedDaily', args: [player.address, dayId] }))
const third = await api('/session', { address: player.address, mode: 2, signature })
check('after submitting, starting another Daily is still refused', third.status === 409)

// Contract-level rule: even a valid-looking second approval for the same day is refused by the contract.
const signerKey = process.env.SCORE_SIGNER_PRIVATE_KEY as Hex | undefined
if (signerKey) {
  const signer = privateKeyToAccount(signerKey)
  const message = { player: player.address, sessionId: `0x${'ab'.repeat(32)}` as Hex, score: 1234n, gameMode: 2, challengeId: dayId, deadline: BigInt(Math.floor(Date.now() / 1000) + 3000) }
  const sig = await signer.signTypedData({ domain: { name: 'ArcMatch36Score', version: '1', chainId: arcTestnet.id, verifyingContract: CONTRACT }, types: SCORE_AUTHORIZATION_TYPES, primaryType: 'ScoreAuthorization', message })
  const err = await pub.simulateContract({ account: player, address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args: [message.sessionId, message.score, 2, dayId, message.deadline, sig] }).then(() => null, (e) => describeError(e))
  check('the contract refuses a second Daily score for the same wallet and day (simulated, nothing sent)', err?.kind === 'daily-used', err?.message)
}
console.log(fails === 0 ? 'ALL PASSED' : `${fails} FAILED`)
process.exit(fails ? 1 : 0)
