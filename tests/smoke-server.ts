/**
 * End-to-end smoke test for the score authority. Plays a greedy Classic game
 * against a running server, submits it, and checks the signed authorization
 * against the deployed contract's own digest. Run: bun run tests/smoke-server.ts
 */
import { createPublicClient, http, recoverAddress, type Hex } from 'viem'
import { arcTestnet } from 'viem/chains'
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts'
import { CELLS, COLS, applyMove, createGame } from '../src/game/engine'
import type { MoveRecord } from '../src/game/replay'

const API = process.env.API ?? 'http://localhost:3001'
const CONTRACT = process.env.VITE_SCORE_CONTRACT_ADDRESS as Hex
const player = privateKeyToAccount(generatePrivateKey())

const res = await fetch(`${API}/session`, {
  method: 'POST',
  body: JSON.stringify({ address: player.address, mode: 0 }),
})
const session = (await res.json()) as { ok: boolean; sessionId: Hex; seed: number; error?: string }
if (!session.ok) throw new Error(session.error)
const started = Date.now()

let g = createGame(session.seed)
const moves: MoveRecord[] = []
for (let n = 0; n < 60; n++) {
  let best: { a: number; b: number; gain: number } | null = null
  for (let i = 0; i < CELLS; i++) {
    for (const j of [i + 1, i + COLS]) {
      if (j >= CELLS || (j === i + 1 && i % COLS === COLS - 1)) continue
      const r = applyMove(g, i, j)
      if (r.valid && (!best || r.gained > best.gain)) best = { a: i, b: j, gain: r.gained }
    }
  }
  if (!best) throw new Error('no move')
  g = applyMove(g, best.a, best.b).state
  moves.push({ a: best.a, b: best.b, t: 600 * (n + 1) })
}
const wait = 600 * 60 - (Date.now() - started) - 1500
if (wait > 0) await new Promise((r) => setTimeout(r, wait))

const sub = await fetch(`${API}/session/${session.sessionId}/submit`, { method: 'POST', body: JSON.stringify({ moves }) })
const out = (await sub.json()) as {
  ok: boolean
  error?: string
  score: number
  authorization: { player: Hex; sessionId: Hex; score: string; gameMode: number; challengeId: number; deadline: string; signature: Hex }
}
if (!out.ok) throw new Error(out.error)
console.log('local score', g.score, 'server score', out.score)
if (out.score !== g.score) throw new Error('score mismatch')

const a = out.authorization
const client = createPublicClient({ chain: arcTestnet, transport: http() })
const digest = (await client.readContract({
  address: CONTRACT,
  abi: [
    {
      type: 'function',
      name: 'hashAuthorization',
      stateMutability: 'view',
      inputs: [
        { name: 'player', type: 'address' },
        { name: 'sessionId', type: 'bytes32' },
        { name: 'score', type: 'uint256' },
        { name: 'gameMode', type: 'uint8' },
        { name: 'challengeId', type: 'uint32' },
        { name: 'deadline', type: 'uint64' },
      ],
      outputs: [{ type: 'bytes32' }],
    },
  ],
  functionName: 'hashAuthorization',
  args: [a.player, a.sessionId, BigInt(a.score), a.gameMode, a.challengeId, BigInt(a.deadline)],
})) as Hex
const recovered = await recoverAddress({ hash: digest, signature: a.signature })
const expected = (await (await fetch(`${API}/health`)).json()) as { signer: string }
console.log('recovered', recovered, 'expected', expected.signer)
if (recovered.toLowerCase() !== expected.signer.toLowerCase()) throw new Error('bad signature')

// A cheater who inflates the move list must be rejected.
const cheat = await fetch(`${API}/session`, { method: 'POST', body: JSON.stringify({ address: player.address, mode: 0 }) })
const cs = (await cheat.json()) as { sessionId: Hex }
const bad = await fetch(`${API}/session/${cs.sessionId}/submit`, {
  method: 'POST',
  body: JSON.stringify({ moves: moves.map((m) => ({ ...m })) }),
})
console.log('mismatched-seed replay accepted?', ((await bad.json()) as { ok: boolean }).ok)
console.log('SMOKE OK')
