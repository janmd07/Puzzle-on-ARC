import type { Validation } from '@/hooks/useGame'

export type SubmissionState = 'validating' | 'rejected' | 'ready' | 'preparing' | 'awaiting-wallet' | 'pending' | 'confirmed' | 'failed'

export interface SubmissionInputs {
  validation: Validation
  /** The wallet prompt is open. */
  walletPending: boolean
  hash: string | undefined
  /** Status from the mined receipt. Undefined until the receipt exists. */
  receiptStatus: 'success' | 'reverted' | undefined
  /** The wallet or RPC refused before a hash existed. */
  sendFailed: boolean
  /** Checking the score against the contract and the wallet balance, before the wallet opens. */
  preparing?: boolean
  /** The contract already holds this session: it is on-chain even without a receipt in this page. */
  alreadyRecorded?: boolean
}

/**
 * Single source of truth for what the player sees. "confirmed" requires a mined receipt
 * with status success: a hash alone, or a reverted receipt, is never shown as success.
 */
export function deriveSubmissionState(i: SubmissionInputs): SubmissionState {
  if (i.validation === 'rejected') return 'rejected'
  if (i.validation !== 'authorized') return 'validating'
  if (i.alreadyRecorded) return 'confirmed'
  // A retry in progress wins over the previous attempt's reverted receipt, which is still on screen until it is reset.
  if (i.preparing && !i.walletPending) return 'preparing'
  if (i.hash) {
    if (i.receiptStatus === 'success') return 'confirmed'
    if (i.receiptStatus === 'reverted') return 'failed'
    return 'pending'
  }
  if (i.walletPending) return 'awaiting-wallet'
  if (i.preparing) return 'preparing'
  if (i.sendFailed) return 'failed'
  return 'ready'
}

export const STATE_LABEL: Record<SubmissionState, string> = {
  validating: 'Validating game session',
  rejected: 'Validation failed',
  ready: 'Ready to submit',
  preparing: 'Checking your score with Arc',
  'awaiting-wallet': 'Awaiting wallet approval',
  pending: 'Transaction pending',
  confirmed: 'Transaction confirmed',
  failed: 'Transaction failed',
}
