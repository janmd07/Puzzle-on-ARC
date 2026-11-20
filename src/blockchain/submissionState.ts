import type { Validation } from '@/hooks/useGame'

export type SubmissionState = 'validating' | 'rejected' | 'ready' | 'awaiting-wallet' | 'pending' | 'confirmed' | 'failed'

export interface SubmissionInputs {
  validation: Validation
  /** The wallet prompt is open. */
  walletPending: boolean
  hash: string | undefined
  /** Status from the mined receipt. Undefined until the receipt exists. */
  receiptStatus: 'success' | 'reverted' | undefined
  /** The wallet or RPC refused before a hash existed. */
  sendFailed: boolean
}

/**
 * Single source of truth for what the player sees. "confirmed" requires a mined receipt
 * with status success: a hash alone, or a reverted receipt, is never shown as success.
 */
export function deriveSubmissionState(i: SubmissionInputs): SubmissionState {
  if (i.validation === 'rejected') return 'rejected'
  if (i.validation !== 'authorized') return 'validating'
  if (i.hash) {
    if (i.receiptStatus === 'success') return 'confirmed'
    if (i.receiptStatus === 'reverted') return 'failed'
    return 'pending'
  }
  if (i.walletPending) return 'awaiting-wallet'
  if (i.sendFailed) return 'failed'
  return 'ready'
}

export const STATE_LABEL: Record<SubmissionState, string> = {
  validating: 'Validating game session',
  rejected: 'Validation failed',
  ready: 'Ready to submit',
  'awaiting-wallet': 'Awaiting wallet approval',
  pending: 'Transaction pending',
  confirmed: 'Transaction confirmed',
  failed: 'Transaction failed',
}
