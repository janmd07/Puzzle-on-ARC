import { useReadContract } from 'wagmi'
import type { Address } from 'viem'
import { ARC_CHAIN_ID, SCORE_CONTRACT, scoreAbi, type ScoreEntry } from '@/lib/contract'

export function useTopScores(mode: number, period: number) {
  const q = useReadContract({
    address: SCORE_CONTRACT,
    abi: scoreAbi,
    functionName: 'getTopScores',
    args: [mode, period],
    chainId: ARC_CHAIN_ID,
    query: { enabled: !!SCORE_CONTRACT, refetchInterval: 15_000 },
  })
  return { entries: (q.data ?? []) as readonly ScoreEntry[], isLoading: q.isLoading, isError: q.isError, refetch: q.refetch }
}

export function usePersonalBest(address: Address | undefined, mode: number | undefined) {
  const q = useReadContract({
    address: SCORE_CONTRACT,
    abi: scoreAbi,
    functionName: 'getPersonalBest',
    args: address && mode !== undefined ? [address, mode] : undefined,
    chainId: ARC_CHAIN_ID,
    query: { enabled: !!SCORE_CONTRACT && !!address && mode !== undefined },
  })
  return { best: q.data, refetch: q.refetch }
}

export function useDailySubmitted(address: Address | undefined, dayId: number | undefined) {
  const q = useReadContract({
    address: SCORE_CONTRACT,
    abi: scoreAbi,
    functionName: 'hasSubmittedDaily',
    args: address && dayId !== undefined ? [address, dayId] : undefined,
    chainId: ARC_CHAIN_ID,
    query: { enabled: !!SCORE_CONTRACT && !!address && dayId !== undefined },
  })
  return { submitted: q.data, refetch: q.refetch }
}
