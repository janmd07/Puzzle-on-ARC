/**
 * One real end-to-end submission on Arc Testnet with a throwaway wallet whose key lives in /tmp/testwallet/key.
 * Plays a full 60-move game, gets the server's signed approval, sends the transaction, checks the receipt,
 * the explorer page and the leaderboard index. Prints only public values.
 */
import { readFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, decodeEventLog, erc20Abi, formatUnits, http, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import artifact from '../contracts/out/ArcMatch36Score.sol/ArcMatch36Score.json'
import { CELLS, COLS, applyMove, createGame } from '../src/game/engine'
import type { MoveRecord } from '../src/game/replay'
import { buildTxExplorerUrl, getUsdc, requireChain } from '../src/onchain-facts'

const API = 'http://localhost:3001'
const CONTRACT = process.env.VITE_SCORE_CONTRACT_ADDRESS as Hex
const account = privateKeyToAccount(readFileSync('/tmp/testwallet/key', 'utf8').trim() as Hex)
const transport = http(requireChain(arcTestnet.id).rpcUrls[0])
const pub = createPublicClient({ chain: arcTestnet, transport })
const wallet = createWalletClient({ account, chain: arcTestnet, transport })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const out: Record<string, unknown> = { wallet: account.address }
const fail = (step: string, e: unknown): never => {
  console.log(JSON.stringify({ ...out, FAILED_STEP: step, error: e instanceof Error ? e.message.slice(0, 600) : String(e) }, null, 2))
  process.exit(1)
}

// 1. Faucet funds (USDC is also the gas token on Arc)
const usdc = getUsdc(arcTestnet.id)
if (!usdc) fail('usdc-address', 'USDC not in registry')
let bal = 0n
for (let i = 0; i < 20 && bal === 0n; i++) {
  bal = (await pub.readContract({ address: usdc!.address as Hex, abi: erc20Abi, functionName: 'balanceOf', args: [account.address] })) as bigint
  if (bal === 0n) await sleep(3000)
}
out.usdcBalance = `${formatUnits(bal, usdc!.decimals)} USDC`
if (bal === 0n) fail('faucet-funds', 'wallet still has 0 USDC after waiting')

// 2. Session + 60-move game
let session: { ok: boolean; sessionId: Hex; seed: number; error?: string }
try {
  session = await (await fetch(`${API}/session`, { method: 'POST', body: JSON.stringify({ address: account.address, mode: 0 }) })).json()
  if (!session.ok) throw new Error(session.error)
} catch (e) {
  fail('start-session', e)
  throw e
}
const t0 = Date.now()
let g = createGame(session.seed)
const moves: MoveRecord[] = []
for (let n = 0; n < 60; n++) {
  let best: { a: number; b: number; gain: number } | null = null
  for (let i = 0; i < CELLS; i++)
    for (const j of [i + 1, i + COLS]) {
      if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
      const r = applyMove(g, i, j)
      if (r.valid && (!best || r.gained > best.gain)) best = { a: i, b: j, gain: r.gained }
    }
  const pick = best as { a: number; b: number }
  g = applyMove(g, pick.a, pick.b).state
  moves.push({ a: pick.a, b: pick.b, t: 700 * (n + 1) })
}
out.localScore = g.score
out.movesPlayed = g.movesUsed
out.sessionId = session.sessionId
await sleep(Math.max(0, 700 * 60 - (Date.now() - t0) - 1500))

// 3. Backend validation
const sub = (await (await fetch(`${API}/session/${session.sessionId}/submit`, { method: 'POST', body: JSON.stringify({ moves }) })).json()) as {
  ok: boolean
  error?: string
  score: number
  authorization: { sessionId: Hex; score: string; gameMode: number; challengeId: number; deadline: string; signature: Hex }
}
if (!sub.ok) fail('server-validation', sub.error)
out.serverVerifiedScore = sub.score
if (sub.score !== g.score) fail('score-match', `local ${g.score} vs server ${sub.score}`)
const a = sub.authorization

// 4. Real transaction
let hash: Hex
try {
  hash = await wallet.writeContract({
    address: CONTRACT,
    abi: artifact.abi,
    functionName: 'submitScore',
    args: [a.sessionId, BigInt(a.score), a.gameMode, a.challengeId, BigInt(a.deadline), a.signature],
  })
} catch (e) {
  fail('send-transaction', e)
  throw e
}
out.txHash = hash
out.explorerUrl = buildTxExplorerUrl(arcTestnet.id, hash)
const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
out.receiptStatus = receipt.status
out.blockNumber = Number(receipt.blockNumber)
if (receipt.status !== 'success') fail('receipt', `status ${receipt.status}`)
const logs = receipt.logs.filter((l) => l.address.toLowerCase() === CONTRACT.toLowerCase())
try {
  const ev = decodeEventLog({ abi: artifact.abi, data: logs[0].data, topics: logs[0].topics }) as unknown as { eventName: string; args: { player: string; sessionId: string; score: bigint } }
  out.event = { name: ev.eventName, player: ev.args.player, score: Number(ev.args.score), sessionMatches: ev.args.sessionId === a.sessionId }
} catch (e) {
  out.eventDecodeError = (e as Error).message.slice(0, 120)
}
out.onchainPersonalBest = Number(
  (await pub.readContract({ address: CONTRACT, abi: artifact.abi, functionName: 'getPersonalBest', args: [account.address, 0] })) as bigint,
)

// 5. Explorer
try {
  const res = await fetch(out.explorerUrl as string)
  const html = await res.text()
  out.explorerHttp = res.status
  out.explorerPageMentionsHash = html.toLowerCase().includes(hash.toLowerCase().slice(2, 12))
  const api = await fetch(`${requireChain(arcTestnet.id).explorerBase}/api/v2/transactions/${hash}`)
  out.explorerApiHttp = api.status
  if (api.ok) {
    const j = (await api.json()) as { status?: string; result?: string; to?: { hash?: string } }
    out.explorerApiStatus = j.status ?? j.result
    out.explorerApiTo = j.to?.hash
  }
} catch (e) {
  out.explorerError = (e as Error).message.slice(0, 120)
}

// 6. Leaderboard index
await fetch(`${API}/index/refresh`, { method: 'POST' })
let row: { txHash: string; score: number; rank: number; player: string } | undefined
for (let i = 0; i < 15 && !row; i++) {
  const lb = (await (await fetch(`${API}/leaderboard?scope=global&mode=all&search=${account.address.slice(0, 10)}`)).json()) as { rows: { txHash: string; score: number; rank: number; player: string }[] }
  row = lb.rows.find((r) => r.txHash.toLowerCase() === hash.toLowerCase())
  if (!row) {
    await fetch(`${API}/index/refresh`, { method: 'POST' })
    await sleep(2000)
  }
}
out.leaderboardRow = row ?? 'NOT FOUND'
const daily = (await (await fetch(`${API}/leaderboard?scope=daily&mode=0`)).json()) as { rows: { txHash: string }[] }
out.inTodayClassic = daily.rows.some((r) => r.txHash.toLowerCase() === hash.toLowerCase())
const prof = (await (await fetch(`${API}/profile/${account.address}`)).json()) as { profile: { acceptedSubmissions: number; highestScore: number; globalRank: number | null; achievements: { id: string; unlocked: boolean }[] } }
out.profile = { accepted: prof.profile.acceptedSubmissions, highest: prof.profile.highestScore, rank: prof.profile.globalRank, unlocked: prof.profile.achievements.filter((x) => x.unlocked).map((x) => x.id) }
console.log(JSON.stringify(out, null, 2))
process.exit(row ? 0 : 1)
