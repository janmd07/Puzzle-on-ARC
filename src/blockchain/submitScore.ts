import { useCallback, useEffect, useRef, useState } from 'react'
import { formatUnits } from 'viem'
import { useAccount, usePublicClient, useSwitchChain, useWriteContract } from 'wagmi'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ARC_CHAIN_ID, SCORE_CONTRACT, describeError, scoreAbi } from '@/lib/contract'
import { getSessionStatus, refreshIndex, type Authorization } from '@/lib/api'
import { requireChain } from '@/onchain-facts'
import type { Validation } from '@/hooks/useGame'
import { findSubmissionTx } from './findSubmissionTx'
import { deriveSubmissionState, type SubmissionState } from './submissionState'

export interface ScoreSubmission {
  state: SubmissionState
  hash: `0x${string}` | undefined
  error: string | null
  /** Good news that is not an error, for example a score that turned out to be on-chain already. */
  notice: string | null
  /** Technical text behind `error` (wallet or RPC wording), for support. */
  details: string | null
  /** The connected wallet is not the one this score was approved for. */
  walletMismatch: boolean
  submit: () => Promise<void>
}

/** Gas limit with headroom. Unused gas is refunded, so a generous limit costs nothing extra. */
export const withGasHeadroom = (estimate: bigint): bigint => {
  const proportional = (estimate * 13n) / 10n
  return proportional > estimate + 60_000n ? proportional : estimate + 60_000n
}

/**
 * Sends a verified score to the Arc contract and tracks the real receipt.
 *
 * Before the wallet opens it simulates the call against the chain, so every contract-level problem
 * (already submitted, expired approval, paused, daily limit) is reported by name, and it checks the
 * USDC fee balance. A score that is already on-chain is recognised instead of being sent twice.
 * `refresh` fetches a new approval for the same verified session: a failed attempt never loses the score.
 */
export function useScoreSubmission(
  authorization: Authorization | null,
  validation: Validation,
  refresh: () => Promise<Authorization | null>,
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
  const [details, setDetails] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sendFailed, setSendFailed] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [recordedHash, setRecordedHash] = useState<`0x${string}` | undefined>()
  const [alreadyRecorded, setAlreadyRecorded] = useState(false)
  const announced = useRef<string | null>(null)
  const inFlight = useRef(false)

  const receiptStatus = receipt.data?.status
  const state = deriveSubmissionState({ validation, walletPending: isPending, hash: hash ?? recordedHash, receiptStatus: recordedHash ? 'success' : receiptStatus, sendFailed, preparing, alreadyRecorded })
  const walletMismatch = !!address && !!authorization && address.toLowerCase() !== authorization.player.toLowerCase()

  const confirmedOnce = useCallback(() => {
    onConfirmed?.()
    void queryClient.invalidateQueries()
    void refreshIndex().then(() => queryClient.invalidateQueries()).catch(() => undefined)
  }, [onConfirmed, queryClient])

  // Runs once per transaction, only after a mined receipt says success or reverted.
  useEffect(() => {
    if (!hash || !receiptStatus || announced.current === hash) return
    announced.current = hash
    if (receiptStatus === 'success') confirmedOnce()
    else onFailed?.()
  }, [hash, receiptStatus, confirmedOnce, onFailed])

  /** The contract already has this session. Find the transaction that recorded it: the index first, then the chain itself. */
  const recover = useCallback(
    async (sessionId: string) => {
      setAlreadyRecorded(true)
      setError(null)
      setNotice('This score is already recorded on Arc, so nothing was sent again.')
      void refreshIndex().catch(() => undefined)
      let found: `0x${string}` | null = null
      for (let i = 0; i < 2 && !found; i++) {
        const st = await getSessionStatus(sessionId).catch(() => null)
        found = st?.onchain?.txHash ?? null
        if (!found && i === 0) await new Promise((r) => setTimeout(r, 1500))
      }
      if (!found && publicClient && SCORE_CONTRACT) found = await findSubmissionTx(publicClient, SCORE_CONTRACT, sessionId as `0x${string}`).catch(() => null)
      if (found) setRecordedHash(found)
      confirmedOnce()
    },
    [confirmedOnce, publicClient],
  )

  const fail = useCallback(
    (e: unknown) => {
      const d = describeError(e)
      if (d.kind !== 'rejected') console.error('Score submission failed:', d.kind, d.detail)
      setDetails(d.detail || null)
      if (d.kind === 'rejected') {
        setError(d.message)
        return
      }
      setError(d.message)
      setSendFailed(true)
      onFailed?.()
    },
    [onFailed],
  )

  const submit = useCallback(async () => {
    if (inFlight.current || !SCORE_CONTRACT || !address || !publicClient) return
    // Never send twice: a transaction that is pending or confirmed blocks a second one. A reverted one may be retried.
    if (alreadyRecorded || (hash && receiptStatus !== 'reverted')) return
    inFlight.current = true
    setError(null)
    setNotice(null)
    setDetails(null)
    setSendFailed(false)
    setPreparing(true)
    // Retrying after a mined revert: clear the old transaction now so its failed state cannot linger on screen.
    if (hash) reset()
    try {
      let auth = authorization
      if (!auth || Number(auth.deadline) * 1000 - Date.now() < 120_000) auth = await refresh()
      if (!auth) {
        setError('Could not refresh the score approval. Check your connection and try again. Your verified score is saved.')
        setSendFailed(true)
        return
      }
      if (address.toLowerCase() !== auth.player.toLowerCase()) {
        setError('Switch to the wallet you played with. This score was approved for that address only.')
        return
      }
      if (chainId !== ARC_CHAIN_ID) await switchChainAsync({ chainId: ARC_CHAIN_ID })

      const args = [auth.sessionId, BigInt(auth.score), auth.gameMode, auth.challengeId, BigInt(auth.deadline), auth.signature] as const
      const call = { account: address, address: SCORE_CONTRACT, abi: scoreAbi, functionName: 'submitScore', args } as const
      // 1. Ask the chain first: contract errors come back by name and cost nothing.
      let gas: bigint
      try {
        await publicClient.simulateContract(call)
        gas = withGasHeadroom(await publicClient.estimateContractGas(call))
      } catch (e) {
        const d = describeError(e)
        if (d.kind === 'already-submitted') {
          await recover(auth.sessionId)
          return
        }
        // An error that is not a contract answer (RPC trouble) must not be sent on to the wallet blindly.
        fail(d.kind === 'wallet' ? Object.assign(new Error('network issue while checking the score'), { cause: e }) : e)
        return
      }
      // 2. Make sure the fee can be paid before the wallet opens.
      const [balance, fees] = await Promise.all([publicClient.getBalance({ address }), publicClient.estimateFeesPerGas().catch(() => null)])
      const maxFee = fees?.maxFeePerGas ?? (await publicClient.getGasPrice().catch(() => 0n))
      if (maxFee > 0n && balance < gas * maxFee) {
        const decimals = requireChain(ARC_CHAIN_ID).nativeCurrency.decimals
        setError(`Not enough USDC for network fees. You have ${Number(formatUnits(balance, decimals)).toFixed(4)} USDC and this needs about ${Number(formatUnits(gas * maxFee, decimals)).toFixed(4)}. Use Get test USDC in the sidebar.`)
        setSendFailed(true)
        onFailed?.()
        return
      }
      // 3. Send. The gas limit is ours, so the wallet does not have to estimate it.
      setPreparing(false)
      await writeContractAsync({ address: SCORE_CONTRACT, abi: scoreAbi, functionName: 'submitScore', args, gas, chainId: ARC_CHAIN_ID })
    } catch (e) {
      reset()
      fail(e)
    } finally {
      setPreparing(false)
      inFlight.current = false
    }
  }, [address, publicClient, authorization, refresh, chainId, switchChainAsync, writeContractAsync, reset, fail, recover, hash, receiptStatus, alreadyRecorded, onFailed])

  const receiptMessage =
    receiptStatus === 'reverted'
      ? 'The transaction was mined but the contract rejected it. Your verified score is saved: press try again.'
      : receipt.isError && hash
        ? 'Could not confirm the transaction yet. Check the explorer link, then refresh the page.'
        : null
  return { state, hash: hash ?? recordedHash, error: error ?? receiptMessage, notice, details, walletMismatch, submit }
}
