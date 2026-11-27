/**
 * Plays real games against a live Puzzle on ARC API and submits the verified scores to Arc Testnet
 * from a throwaway wallet whose key is read from a temp file (never printed).
 *
 *   API=https://puzzle-on-arc.vercel.app KEYFILE=/path/to/throwaway.key MODE=0 SEND=1 bun run tests/prod-submit.ts
 *
 * MODE 0 = Classic (60 moves), 1 = Time Attack (90 s). SEND=0 only simulates and prints fee diagnostics.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, formatGwei, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { CELLS, COLS, applyMove, createGame } from '../src/game/engine'
import type { MoveRecord } from '../src/game/replay'
import { scoreAbi } from '../src/lib/contract'
import { buildTxExplorerUrl } from '../src/onchain-facts'

/** A throwaway wallet key kept in a file outside the repository. Never a personal wallet. */
function requiredKeyFile(): string {
  const f = process.env.KEYFILE
  if (!f) throw new Error('Set KEYFILE to a file holding a throwaway test wallet key (outside the repo).')
  return f
}
const API = process.env.API ?? 'https://puzzle-on-arc.vercel.app'
const CONTRACT = (process.env.CONTRACT ?? '0x9a84014cf4fa85267486c714efe3e39afa142b06') as Hex
const MODE = Number(process.env.MODE ?? 0)
const SEND = process.env.SEND === '1'
const account = privateKeyToAccount(readFileSync(requiredKeyFile(), 'utf8').trim() as Hex)
const client = createPublicClient({ chain: arcTestnet, transport: http(arcTestnet.rpcUrls.default.http[0]) })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const api = async (path: string, body?: unknown) => {
  const r = await fetch(`${API}/api${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, json: (await r.json()) as ReturnType<typeof JSON.parse> }
}

console.log(`wallet ${account.address}  mode ${MODE}  api ${API}`)
const start = await api('/session', { address: account.address, mode: MODE })
if (!start.json.ok) throw new Error(`session: ${start.json.error}`)
const { sessionId, seed } = start.json as { sessionId: Hex; seed: number }
const t0 = Date.now()
let g = createGame(seed)
const moves: MoveRecord[] = []
const limit = MODE === 1 ? 90_000 : Infinity
for (let n = 0; n < 60 || MODE === 1; n++) {
  const t = 650 * (n + 1)
  if (MODE === 1 && t > limit - 1000) break
  let best: { a: number; b: number; gain: number } | null = null
  for (let i = 0; i < CELLS; i++) for (const j of [i + 1, i + COLS]) {
    if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
    const r = applyMove(g, i, j)
    if (r.valid && (!best || r.gained > best.gain)) best = { a: i, b: j, gain: r.gained }
  }
  if (!best) break
  g = applyMove(g, best.a, best.b).state
  moves.push({ a: best.a, b: best.b, t })
}
const waitMs = (MODE === 1 ? 90_500 : moves[moves.length - 1].t + 500) - (Date.now() - t0)
console.log(`played ${moves.length} moves, local score ${g.score}; waiting ${Math.max(0, Math.round(waitMs / 1000))}s for the session clock`)
if (waitMs > 0) await sleep(waitMs)

const done = await api(`/session/${sessionId}/submit`, { moves })
console.log('server validation:', done.status, done.json.ok ? `score ${done.json.score}` : done.json.error)
if (!done.json.ok) process.exit(1)
const a = done.json.authorization as { sessionId: Hex; score: string; gameMode: number; challengeId: number; deadline: string; signature: Hex }
const args = [a.sessionId, BigInt(a.score), a.gameMode, a.challengeId, BigInt(a.deadline), a.signature] as const

const [block, gasPrice, tip, bal] = await Promise.all([client.getBlock(), client.getGasPrice(), client.estimateMaxPriorityFeePerGas().catch((e) => `ERR ${String(e.shortMessage ?? e.message).slice(0, 80)}`), client.getBalance({ address: account.address })])
console.log('diagnostics:', { baseFeeGwei: block.baseFeePerGas ? formatGwei(block.baseFeePerGas) : null, gasPriceGwei: formatGwei(gasPrice), tipGwei: typeof tip === 'bigint' ? formatGwei(tip) : tip, nativeBalanceRaw: bal.toString(), deadlineInS: Number(a.deadline) - Math.floor(Date.now() / 1000) })
const sim = await client.simulateContract({ account, address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args }).then(() => 'ok', (e) => `REVERT ${e.shortMessage ?? e.message}`)
const gas = await client.estimateContractGas({ account, address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args }).then((x) => x.toString(), (e) => `ERR ${e.shortMessage ?? e.message}`)
console.log('simulate:', sim, ' estimateGas:', gas)
if (!SEND) process.exit(0)

const hash = await (await import('viem')).createWalletClient({ account, chain: arcTestnet, transport: http(arcTestnet.rpcUrls.default.http[0]) }).writeContract({ address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args })
console.log('tx hash', hash)
const rc = await client.waitForTransactionReceipt({ hash })
console.log('receipt status', rc.status, 'block', rc.blockNumber.toString(), 'gasUsed', rc.gasUsed.toString())
console.log('explorer', buildTxExplorerUrl(arcTestnet.id, hash))
