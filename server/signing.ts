/** EIP-712 score authorizations, signed by the existing trusted signer. The private key never leaves the server. */
import type { Hex } from 'viem'
import { GAME_MODE } from '../src/game/modes.js'
import { CHAIN_ID, getConfig } from './env.js'

export const AUTH_TTL_SECONDS = 3600

export interface Authorization {
  player: string
  sessionId: string
  score: string
  gameMode: number
  challengeId: number
  deadline: string
  signature: string
}

export const SCORE_AUTHORIZATION_TYPES = {
  ScoreAuthorization: [
    { name: 'player', type: 'address' },
    { name: 'sessionId', type: 'bytes32' },
    { name: 'score', type: 'uint256' },
    { name: 'gameMode', type: 'uint8' },
    { name: 'challengeId', type: 'uint32' },
    { name: 'deadline', type: 'uint64' },
  ],
} as const

export interface Signable {
  id: string
  player: string
  mode: number
  dayId: number
  score: number
}

export async function signAuthorization(s: Signable, nowMs = Date.now()): Promise<Authorization> {
  const { signer, contract } = getConfig()
  const challengeId = s.mode === GAME_MODE.DAILY ? s.dayId : 0
  const deadline = BigInt(Math.floor(nowMs / 1000) + AUTH_TTL_SECONDS)
  const message = {
    player: s.player as Hex,
    sessionId: s.id as Hex,
    score: BigInt(s.score),
    gameMode: s.mode,
    challengeId,
    deadline,
  }
  const signature = await signer.signTypedData({
    domain: { name: 'ArcMatch36Score', version: '1', chainId: CHAIN_ID, verifyingContract: contract },
    types: SCORE_AUTHORIZATION_TYPES,
    primaryType: 'ScoreAuthorization',
    message,
  })
  return {
    player: message.player,
    sessionId: message.sessionId,
    score: message.score.toString(),
    gameMode: message.gameMode,
    challengeId,
    deadline: deadline.toString(),
    signature,
  }
}
