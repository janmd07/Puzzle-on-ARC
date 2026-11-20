import { parseAbi, type Address } from 'viem'
import { arcTestnet } from 'viem/chains'

export const ARC_CHAIN = arcTestnet
export const ARC_CHAIN_ID = arcTestnet.id

const raw = import.meta.env.VITE_SCORE_CONTRACT_ADDRESS as string | undefined
export const SCORE_CONTRACT: Address | undefined = raw && /^0x[0-9a-fA-F]{40}$/.test(raw) ? (raw as Address) : undefined

export const scoreAbi = parseAbi([
  'function submitScore(bytes32 sessionId, uint256 score, uint8 gameMode, uint32 challengeId, uint64 deadline, bytes signature)',
  'function getTopScores(uint8 mode, uint32 period) view returns ((address player, uint256 score, bytes32 sessionId, uint64 timestamp)[])',
  'function getPersonalBest(address player, uint8 mode) view returns (uint256)',
  'function hasSubmittedDaily(address player, uint32 challengeId) view returns (bool)',
  'function submissionCount(address player) view returns (uint256)',
  'function currentDayId() view returns (uint256)',
  'event ScoreSubmitted(address indexed player, bytes32 indexed sessionId, uint256 score, uint8 gameMode, uint256 timestamp)',
])

export interface ScoreEntry {
  player: Address
  score: bigint
  sessionId: `0x${string}`
  timestamp: bigint
}

export const shortAddress = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`

/** Turn a wallet or RPC error into something a player can act on. */
export function friendlyError(error: unknown): string {
  const e = error as { code?: number; shortMessage?: string; message?: string } | undefined
  const msg = (e?.shortMessage ?? e?.message ?? '').toLowerCase()
  if (e?.code === 4001 || msg.includes('user rejected') || msg.includes('user denied')) return 'Request cancelled in your wallet.'
  if (msg.includes('insufficient funds') || msg.includes('exceeds balance')) return 'Not enough USDC for network fees. Use Get test USDC in the sidebar.'
  if (msg.includes('sessionalreadysubmitted')) return 'This score was already submitted.'
  if (msg.includes('dailyalreadysubmitted')) return 'You already submitted today\u2019s challenge.'
  if (msg.includes('authorizationexpired')) return 'The score approval expired. Request a new one and try again.'
  if (msg.includes('reverted')) return 'The contract rejected this score.'
  if (msg.includes('network') || msg.includes('timeout') || msg.includes('fetch')) return 'Network issue. Check your connection and retry.'
  return 'Something went wrong. Please try again.'
}
