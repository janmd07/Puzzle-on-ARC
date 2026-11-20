/**
 * Live check of the Arc Testnet integration. Sends NO transaction.
 * It plays a real session against the running score server, then asks the deployed contract
 * (eth_call) whether it would accept the signed score, and whether it rejects tampered ones.
 * Run: bun run tests/verify-onchain.ts
 */
import { createPublicClient, http, type Hex } from 'viem'
import { arcTestnet } from 'viem/chains'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { CELLS, COLS, applyMove, createGame } from '../src/game/engine'
import type { MoveRecord } from '../src/game/replay'
import artifact from '../contracts/out/ArcMatch36Score.sol/ArcMatch36Score.json'
import { buildTxExplorerUrl, requireChain } from '../src/onchain-facts'

const API = process.env.API ?? 'http://localhost:3001'
const CONTRACT = process.env.VITE_SCORE_CONTRACT_ADDRESS as Hex
const chain = requireChain(arcTestnet.id)
const client = createPublicClient({ chain: arcTestnet, transport: http(chain.rpcUrls[0]) })
const results: [string, boolean, string][] = []
const check = (name: string, ok: boolean, detail = '') => {
  results.push([name, ok, detail])
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
}

check('RPC reports Arc Testnet chain id', (await client.getChainId()) === arcTestnet.id, String(arcTestnet.id))
check('Contract has code at the deployed address', ((await client.getCode({ address: CONTRACT })) ?? '0x').length > 2)
const health = (await (await fetch(`${API}/health`)).json()) as { signer: Hex; contract: string }
const onchainSigner = (await client.readContract({ address: CONTRACT, abi: [{ type: 'function', name: 'authorizedSigner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] }], functionName: 'authorizedSigner' })) as string
check('Server signer equals the contract authorizedSigner', onchainSigner.toLowerCase() === health.signer.toLowerCase(), onchainSigner)

const player = privateKeyToAccount(generatePrivateKey())
const started = await (await fetch(`${API}/session`, { method: 'POST', body: JSON.stringify({ address: player.address, mode: 0 }) })).json() as { ok: boolean; sessionId: Hex; seed: number }
const t0 = Date.now()
let g = createGame(started.seed)
const moves: MoveRecord[] = []
for (let n = 0; n < 60; n++) {
  let best: { a: number; b: number; gain: number } | null = null
  for (let i = 0; i < CELLS; i++)
    for (const j of [i + 1, i + COLS]) {
      if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
      const r = applyMove(g, i, j)
      if (r.valid && (!best || r.gained > best.gain)) best = { a: i, b: j, gain: r.gained }
    }
  g = applyMove(g, (best as { a: number; b: number }).a, (best as { a: number; b: number }).b).state
  moves.push({ a: (best as { a: number }).a, b: (best as { b: number }).b, t: 600 * (n + 1) })
}
const wait = 600 * 60 - (Date.now() - t0) - 1500
if (wait > 0) await new Promise((r) => setTimeout(r, wait))
const sub = (await (await fetch(`${API}/session/${started.sessionId}/submit`, { method: 'POST', body: JSON.stringify({ moves }) })).json()) as {
  ok: boolean
  score: number
  authorization: { player: Hex; sessionId: Hex; score: string; gameMode: number; challengeId: number; deadline: string; signature: Hex }
}
check('Server replays the game and returns the same score', sub.ok && sub.score === g.score, String(sub.score))

const a = sub.authorization
const args = (score: string, sig: Hex = a.signature) => [a.sessionId, BigInt(score), a.gameMode, a.challengeId, BigInt(a.deadline), sig] as const
const sim = async (account: Hex, score: string) => {
  try {
    await client.simulateContract({ address: CONTRACT, abi: artifact.abi, functionName: 'submitScore', args: args(score), account })
    return 'accepted'
  } catch (e) {
    return (e as Error).message.includes('InvalidAuthorization') ? 'InvalidAuthorization' : `other-error: ${(e as Error).message.slice(0, 120)}`
  }
}
check('Contract simulation ACCEPTS the signed score from the right wallet', (await sim(player.address, a.score)) === 'accepted')
const inflated = await sim(player.address, String(Number(a.score) + 1)); console.log('inflated ->', inflated); check('Contract simulation rejects an inflated score', inflated === 'InvalidAuthorization')
check('Contract simulation rejects the signature from another wallet', (await sim('0x000000000000000000000000000000000000dEaD', a.score)) === 'InvalidAuthorization')

const status = (await (await fetch(`${API}/status`)).json()) as { ready: boolean; blocksRemaining: number; events: number }
check('Indexer is caught up with the chain head', status.ready && status.blocksRemaining <= 5, `${status.events} accepted scores indexed`)
console.log('Explorer link format:', buildTxExplorerUrl(arcTestnet.id, '0x' + '00'.repeat(32)))
console.log('NOTE: no transaction was sent; nothing was written onchain.')
process.exit(results.every(([, ok]) => ok) ? 0 : 1)
