/**
 * Plays several Classic sessions in parallel on a live API, then submits the verified scores from a
 * throwaway wallet so the improvement path (a better score replacing the wallet's own board entry) is
 * exercised on Arc Testnet. Key from a temp file, never printed.
 *   API=... KEYFILE=... N=4 bun run tests/prod-improve.ts
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { CELLS, COLS, applyMove, createGame } from '../src/game/engine'
import { scoreAbi } from '../src/lib/contract'

/** A throwaway wallet key kept in a file outside the repository. Never a personal wallet. */
function requiredKeyFile(): string {
  const f = process.env.KEYFILE
  if (!f) throw new Error('Set KEYFILE to a file holding a throwaway test wallet key (outside the repo).')
  return f
}
const API = process.env.API ?? 'https://puzzle-on-arc.vercel.app'
const CONTRACT = '0x9a84014cf4fa85267486c714efe3e39afa142b06' as Hex
const N = Number(process.env.N ?? 4)
const account = privateKeyToAccount(readFileSync(requiredKeyFile(), 'utf8').trim() as Hex)
const pub = createPublicClient({ chain: arcTestnet, transport: http() })
const wallet = createWalletClient({ account, chain: arcTestnet, transport: http() })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const post = async (p: string, b: unknown) => (await fetch(`${API}/api${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json() as Promise<ReturnType<typeof JSON.parse>>

async function play(): Promise<{ sessionId: Hex; moves: { a: number; b: number; t: number }[]; score: number }> {
  const s = await post('/session', { address: account.address, mode: 0 })
  let g = createGame(s.seed)
  const moves: { a: number; b: number; t: number }[] = []
  // A different tie-break per session so the scores differ: pick the k-th best move sometimes.
  const flavor = Math.floor(Math.random() * 3)
  for (let n = 0; n < 60; n++) {
    const options: { a: number; b: number; gain: number }[] = []
    for (let i = 0; i < CELLS; i++) for (const j of [i + 1, i + COLS]) {
      if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
      const r = applyMove(g, i, j)
      if (r.valid) options.push({ a: i, b: j, gain: r.gained })
    }
    options.sort((x, y) => y.gain - x.gain)
    const pick = options[Math.min(options.length - 1, n % 7 === 0 ? flavor : 0)]
    g = applyMove(g, pick.a, pick.b).state
    moves.push({ a: pick.a, b: pick.b, t: 650 * (n + 1) })
  }
  return { sessionId: s.sessionId, moves, score: g.score }
}
const games = await Promise.all(Array.from({ length: N }, play))
await sleep(41_000)
const verified: { sessionId: Hex; score: number; auth: ReturnType<typeof JSON.parse> }[] = []
for (const g of games) {
  const r = await post(`/session/${g.sessionId}/submit`, { moves: g.moves })
  if (!r.ok) throw new Error(r.error)
  verified.push({ sessionId: g.sessionId, score: r.score, auth: r.authorization })
}
verified.sort((a, b) => a.score - b.score)
console.log('verified scores (low to high):', verified.map((v) => v.score).join(', '))
const best = await pub.readContract({ address: CONTRACT, abi: scoreAbi, functionName: 'getPersonalBest', args: [account.address, 0] })
console.log('wallet onchain best before:', best.toString())
// Submit the lowest first, then the highest: the highest is the improvement path.
for (const v of [verified[0], verified[verified.length - 1]]) {
  const a = v.auth
  const args = [a.sessionId, BigInt(a.score), a.gameMode, a.challengeId, BigInt(a.deadline), a.signature] as const
  const gas = await pub.estimateContractGas({ account, address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args }).then(String, (e) => `ERR ${e.shortMessage}`)
  const hash = await wallet.writeContract({ address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args })
  const rc = await pub.waitForTransactionReceipt({ hash })
  console.log(`score ${v.score}: estimateGas ${gas}, status ${rc.status}, gasUsed ${rc.gasUsed}, tx ${hash}`)
}
const after = await pub.readContract({ address: CONTRACT, abi: scoreAbi, functionName: 'getPersonalBest', args: [account.address, 0] })
console.log('wallet onchain best after:', after.toString())
