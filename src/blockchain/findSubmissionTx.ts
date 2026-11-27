import { parseAbiItem, type Address, type Hex, type PublicClient } from 'viem'
import { scoreAbi } from '@/lib/contract'

const SCORE_SUBMITTED = parseAbiItem(
  'event ScoreSubmitted(address indexed player, bytes32 indexed sessionId, uint256 score, uint8 gameMode, uint256 timestamp)',
)

/**
 * Finds the transaction that recorded a session, straight from the chain, without the leaderboard index.
 * The contract stores the block time of every record, so a binary search over block times lands near the
 * block, and a topic-filtered log query over a small window returns the exact transaction.
 */
export async function findSubmissionTx(client: PublicClient, contract: Address, sessionId: Hex): Promise<Hex | null> {
  const record = await client.readContract({ address: contract, abi: scoreAbi, functionName: 'getRecord', args: [sessionId] })
  const at = record.timestamp
  if (at === 0n) return null
  let lo = 1n
  let hi = await client.getBlockNumber()
  // First block whose time is at or after the record time.
  while (lo < hi) {
    const mid = (lo + hi) / 2n
    const block = await client.getBlock({ blockNumber: mid })
    if (block.timestamp < at) lo = mid + 1n
    else hi = mid
  }
  // Blocks are about a second apart or less, so the record sits within a few dozen blocks of `lo`.
  for (const window of [60n, 600n]) {
    const logs = await client.getLogs({ address: contract, event: SCORE_SUBMITTED, args: { sessionId }, fromBlock: lo > 5n ? lo - 5n : 0n, toBlock: lo + window })
    if (logs[0]) return logs[0].transactionHash
  }
  return null
}
