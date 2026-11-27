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
  'function getRecord(bytes32 sessionId) view returns ((address player, uint256 score, uint8 gameMode, uint32 challengeId, uint64 timestamp))',
  'event ScoreSubmitted(address indexed player, bytes32 indexed sessionId, uint256 score, uint8 gameMode, uint256 timestamp)',
  // Custom errors, so a failed call decodes to a name instead of a raw selector.
  'error AuthorizationExpired()',
  'error DailyAlreadySubmitted()',
  'error DeadlineTooFar()',
  'error EnforcedPause()',
  'error InvalidAuthorization()',
  'error InvalidChallengeId()',
  'error InvalidGameMode(uint8 mode)',
  'error InvalidScore()',
  'error SessionAlreadySubmitted()',
])

export interface ScoreEntry {
  player: Address
  score: bigint
  sessionId: `0x${string}`
  timestamp: bigint
}

export const shortAddress = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`

export type ErrorKind = 'rejected' | 'funds' | 'already-submitted' | 'daily-used' | 'expired' | 'authorization' | 'score' | 'paused' | 'chain' | 'network' | 'reverted' | 'wallet'

export interface DescribedError {
  kind: ErrorKind
  /** What the player should read. */
  message: string
  /** Technical text from the wallet or RPC, for support. Never contains secrets. */
  detail: string
}

type Loose = { code?: number | string; name?: string; shortMessage?: string; message?: string; reason?: string; errorName?: string; data?: { errorName?: string }; cause?: unknown }

// Selector of SessionAlreadySubmitted(): wallets and RPCs often report only this.
const SESSION_USED_SELECTOR = '0x7a7e3dc6'

/**
 * Turn any wallet, RPC or contract error into a precise, actionable message. It walks the whole cause chain
 * (viem wraps the wallet's own error several layers deep), so the real reason is never lost.
 */
export function describeError(error: unknown): DescribedError {
  const chain: Loose[] = []
  for (let e = error as Loose | undefined, i = 0; e && typeof e === 'object' && i < 10; e = e.cause as Loose | undefined, i++) chain.push(e)
  const texts = chain.flatMap((c) => [c.shortMessage, c.message, c.reason]).filter((t): t is string => typeof t === 'string' && t.length > 0)
  const text = texts.join(' | ').toLowerCase()
  const errorName = chain.map((c) => c.data?.errorName ?? c.errorName).find(Boolean)
  const detail = [...new Set(chain.map((c) => c.shortMessage ?? c.message).filter((t): t is string => !!t))]
    .join(' > ')
    .replace(/https?:\/\/\S+/g, '[url]')
    .replace(/\s+/g, ' ')
    .slice(0, 360)
  const done = (kind: ErrorKind, message: string): DescribedError => ({ kind, message, detail })

  if (chain.some((c) => c.code === 4001 || c.code === 'ACTION_REJECTED' || c.name === 'UserRejectedRequestError') || /user rejected|user denied|rejected the request/.test(text)) {
    return done('rejected', 'You cancelled the request. Nothing was sent.')
  }
  if (errorName === 'SessionAlreadySubmitted' || text.includes('sessionalreadysubmitted') || text.includes(SESSION_USED_SELECTOR)) {
    return done('already-submitted', 'This score is already recorded on Arc.')
  }
  if (errorName === 'DailyAlreadySubmitted' || text.includes('dailyalreadysubmitted')) return done('daily-used', 'You already submitted today\u2019s Daily Challenge score.')
  if (errorName === 'AuthorizationExpired' || errorName === 'DeadlineTooFar') return done('expired', 'The score approval expired. It will be refreshed. Try again.')
  if (errorName === 'InvalidAuthorization' || errorName === 'InvalidChallengeId') {
    return done('authorization', 'The contract did not accept this score approval. Press try again to fetch a new one.')
  }
  if (errorName === 'InvalidScore' || errorName === 'InvalidGameMode') return done('score', 'The contract rejected this score as out of range.')
  if (errorName === 'EnforcedPause') return done('paused', 'Score submissions are paused right now. Your verified score is saved. Try again later.')
  if (/insufficient funds|exceeds the balance|exceeds balance|insufficient balance/.test(text)) {
    return done('funds', 'Not enough USDC for network fees. Use Get test USDC in the sidebar, then try again.')
  }
  if (/chain mismatch|does not match the target chain|unrecognized chain|unsupported chain|not configured|switch.*chain|4902/.test(text)) {
    return done('chain', 'Switch your wallet to Arc Testnet (chain 5042002) and try again.')
  }
  if (/timeout|timed out|failed to fetch|http request failed|network|fetch failed|rate limit|exceeds defined limit/.test(text)) {
    return done('network', 'Network issue while talking to Arc. Check your connection and try again.')
  }
  // viem words EVERY writeContract failure as "The contract function reverted with the following reason: <wallet text>",
  // so the word alone proves nothing. A real revert is an RPC "execution reverted" answer (code 3) from the chain.
  if (chain.some((c) => c.code === 3) || /execution reverted/.test(text)) return done('reverted', 'The contract rejected this score.')
  const short = (chain.map((c) => c.shortMessage ?? c.message).find((t): t is string => !!t) ?? '').replace(/\s+/g, ' ').slice(0, 140)
  return done('wallet', short ? `Your wallet could not send the transaction: ${short}` : 'Your wallet could not send the transaction. Try again, or reconnect your wallet.')
}

/** Short message only. Kept for existing callers. */
export const friendlyError = (error: unknown): string => describeError(error).message
