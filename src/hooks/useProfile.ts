import { useQuery } from '@tanstack/react-query'
import { getProfile } from '@/lib/api'

/** Profile and achievement progress for a wallet, from verified games and indexed contract events. */
export function useProfile(address: string | undefined) {
  const q = useQuery({
    queryKey: ['profile', address?.toLowerCase()],
    queryFn: () => getProfile(address as string),
    enabled: !!address,
    refetchInterval: 20_000,
    retry: 1,
  })
  return { profile: q.data?.profile, status: q.data?.status, isLoading: q.isLoading, isError: q.isError, refetch: q.refetch }
}
