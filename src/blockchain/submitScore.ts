import { useCallback, useEffect, useRef, useState } from 'react'
import { useAccount, usePublicClient, useSwitchChain, useWriteContract } from 'wagmi'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ARC_CHAIN_ID, SCORE_CONTRACT, friendlyError, scoreAbi } from '@/lib/contract'
import { refreshIndex, type Authorization } from '@/lib/api'
import type { Validation } from '@/hooks/useGame'
import { deriveSubmissionState, type SubmissionState } from './submissionState'

export interface ScoreSubmission {
  state: SubmissionState
  hash: `0x${string}` | undefined
  error: string | null
  /** The connected wallet is not the one this score was approved for. */
  walletMismatch: boolean
  submit: () => Promise<void>
}

/** Sends the approved score to the Arc contract and tracks the real receipt. */
export function useScoreSubmission(
  authorization: Authorization | null,
  validation: Validation,
  onRefreshApproval: () => void,
  onConfirmed?: () => void,
  onFailed?: () => void,
): ScoreSubmission {
  const { address, chainId } = useAccount()
  const { switchChainAsync } = useSwitchChain()
  const { writeContractAsync, data: hash, isPending, reset } = useWriteContract()
  const publicClient = usePublicClient({ chainId: ARC_CHAIN_ID })
  // viem's wait, not wagmi's hook: wagmi throws on a reverted receipt, which would hide the revert from the UI.
  const receipt = useQuery({
    queryKey: ['score-receipt', hash],
    enabled: !!hash && !!publicClient,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: () => (publicClient as NonNullable<typeof publicClient>).waitForTransactionReceipt({ hash: hash as `0x${string}`, timeout: 180_000 }),
  })
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const [sendFailed, setSendFailed] = useState(false)
  const announced = useRef<string | null>(null)

  const receiptStatus = receipt.data?.status
  const state = deriveSubmissionState({ validation, walletPending: isPending, hash, receiptStatus, sendFailed })
  const walletMismatch = !!address && !!authorization && address.toLowerCase() !== authorization.player.toLowerCase()

  // Runs once per transaction, only after a mined receipt says success or reverted.
  useEffect(() => {
    if (!hash || !receiptStatus || announced.current === hash) return
    announced.current = hash
    if (receiptStatus === 'success') {
      onConfirmed?.()
      void queryClient.invalidateQueries()
      void refreshIndex().then(() => queryClient.invalidateQueries()).catch(() => undefined)
    } else {
      onFailed?.()
    }
  }, [hash, receiptStatus, address, queryClient, onConfirmed, onFailed])

  const submit = useCallback(async () => {
    if (!authorization || !SCORE_CONTRACT || !address) return
    setError(null)
    setSendFailed(false)
    if (walletMismatch) {
      setError('Switch to the wallet you played with. This score was approved for that address only.')
      return
    }
    if (Number(authorization.deadline) * 1000 - Date.now() < 90_000) {
      setError('The score approval was about to expire, so it was refreshed. Press submit again.')
      onRefreshApproval()
      return
    }
    try {
      if (chainId !== ARC_CHAIN_ID) await switchChainAsync({ chainId: ARC_CHAIN_ID })
      await writeContractAsync({
        address: SCORE_CONTRACT,
        abi: scoreAbi,
        functionName: 'submitScore',
        args: [authorization.sessionId, BigInt(authorization.score), authorization.gameMode, authorization.challengeId, BigInt(authorization.deadline), authorization.signature],
        chainId: ARC_CHAIN_ID,
      })
    } catch (e) {
      const msg = friendlyError(e)
      reset()
      if (msg !== 'Request cancelled in your wallet.') {
        setError(msg)
        setSendFailed(true)
        onFailed?.()
      } else {
        setError('You cancelled the request. Nothing was sent.')
      }
    }
  }, [authorization, address, chainId, walletMismatch, switchChainAsync, writeContractAsync, reset, onRefreshApproval, onFailed])

  const receiptMessage =
    receiptStatus === 'reverted'
      ? 'The transaction was mined but the contract rejected it.'
      : receipt.isError && hash
        ? 'Could not confirm the transaction yet. Check the explorer link, then refresh the page.'
        : null
  return { state, hash, error: error ?? receiptMessage, walletMismatch, submit }
}
