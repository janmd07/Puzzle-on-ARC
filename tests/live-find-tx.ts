/**
 * Live check (Arc Testnet): for real submissions, the transaction found from the chain alone must equal the
 * transaction that recorded the session. Run: WALLET=0x... bun run tests/live-find-tx.ts
 */
import { createPublicClient, decodeFunctionData, http, type Hex } from 'viem'
import { arcTestnet } from 'viem/chains'
import { findSubmissionTx } from '../src/blockchain/findSubmissionTx'
import { scoreAbi } from '../src/lib/contract'

const CONTRACT = '0x9a84014cf4fa85267486c714efe3e39afa142b06' as Hex
const client = createPublicClient({ chain: arcTestnet, transport: http() })
const wallet = process.env.WALLET
if (!wallet) throw new Error('Set WALLET to the address whose submissions should be checked.')
const list = (await (await fetch(`https://explorer.testnet.arc.io/api/v2/addresses/${wallet}/transactions`)).json()) as { items: { hash: Hex; status: string; to?: { hash: string } }[] }
const wanted = list.items.filter((t) => t.status === 'ok' && t.to?.hash.toLowerCase() === CONTRACT).slice(0, 4)
let bad = 0
for (const t of wanted) {
  const tx = await client.getTransaction({ hash: t.hash })
  const sessionId = (decodeFunctionData({ abi: scoreAbi, data: tx.input }).args as readonly unknown[])[0] as Hex
  const found = await findSubmissionTx(client, CONTRACT, sessionId)
  const ok = found?.toLowerCase() === t.hash.toLowerCase()
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  session ${sessionId.slice(0, 12)}... -> ${found?.slice(0, 12) ?? 'not found'} (expected ${t.hash.slice(0, 12)})`)
}
console.log(bad === 0 ? `ALL PASSED (${wanted.length})` : `${bad} FAILED`)
process.exit(bad === 0 ? 0 : 1)
