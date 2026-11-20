import { useAccount } from 'wagmi'
import { ExternalLink, Loader2 } from 'lucide-react'
import { buildAddressExplorerUrl } from '@/onchain-facts'
import type { GameMode } from '@/game/modes'
import { useTopScores } from '@/hooks/useScoreboard'
import { ARC_CHAIN_ID, SCORE_CONTRACT, shortAddress } from '@/lib/contract'

export function ScoreTable({ mode, period }: { mode: GameMode; period: number }) {
  const { address } = useAccount()
  const { entries, isLoading, isError, refetch } = useTopScores(mode, period)

  if (!SCORE_CONTRACT) return <p className="p-6 text-sm text-[var(--muted)]">The score contract address is not configured.</p>
  if (isLoading)
    return (
      <p className="flex items-center gap-2 p-6 text-sm text-[var(--muted)]">
        <Loader2 size={16} className="animate-spin" /> Loading scores from Arc...
      </p>
    )
  if (isError)
    return (
      <div className="p-6 text-sm">
        <p className="text-[var(--danger)]">Could not read the leaderboard from Arc.</p>
        <button onClick={() => void refetch()} className="btn-ghost mt-3 min-h-11 rounded-full px-4">
          Retry
        </button>
      </div>
    )
  if (entries.length === 0) return <p className="p-6 text-sm text-[var(--muted)]">No scores yet. Be the first one onchain.</p>

  return (
    <ol className="divide-y divide-white/10">
      {entries.map((e, i) => {
        const mine = address && e.player.toLowerCase() === address.toLowerCase()
        return (
          <li key={e.sessionId} className={`flex items-center gap-3 px-4 py-3 sm:px-5 ${mine ? 'bg-white/8' : ''}`}>
            <span className={`display w-7 text-center text-lg font-bold tabular-nums ${i < 3 ? 'text-[var(--accent)]' : 'text-[var(--subtle)]'}`}>{i + 1}</span>
            <a
              href={buildAddressExplorerUrl(ARC_CHAIN_ID, e.player)}
              target="_blank"
              rel="noopener noreferrer"
              className="mono flex min-h-11 flex-1 items-center gap-1.5 text-sm hover:underline"
            >
              {shortAddress(e.player)}
              {mine && <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-bold text-[#0d1b2f]">YOU</span>}
              <ExternalLink size={12} className="opacity-50" />
            </a>
            <span className="text-xs text-[var(--subtle)]">{new Date(Number(e.timestamp) * 1000).toLocaleDateString()}</span>
            <span className="display w-20 text-right text-lg font-bold tabular-nums">{e.score.toLocaleString()}</span>
          </li>
        )
      })}
    </ol>
  )
}
