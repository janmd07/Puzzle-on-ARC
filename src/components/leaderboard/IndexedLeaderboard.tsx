import { useEffect, useState } from 'react'
import { useAccount } from 'wagmi'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, Search, Trophy } from 'lucide-react'
import { buildAddressExplorerUrl, buildTxExplorerUrl } from '@/onchain-facts'
import { MODES, type GameMode } from '@/game/modes'
import { getLeaderboard, getRecent } from '@/lib/api'
import { ARC_CHAIN_ID, shortAddress } from '@/lib/contract'
import type { IndexerStatus, LeaderboardRow, ModeFilter, Scope } from '@/lib/indexTypes'
import { useProfile } from '@/hooks/useProfile'
import type { View } from '../Header'

const SCOPES: { id: Scope; label: string }[] = [
  { id: 'global', label: 'Global' },
  { id: 'daily', label: 'Today' },
  { id: 'weekly', label: 'This week' },
  { id: 'monthly', label: 'This month' },
]
const MODE_FILTERS: { id: ModeFilter; label: string }[] = [
  { id: 'all', label: 'All modes' },
  { id: 0, label: 'Classic' },
  { id: 1, label: 'Time Attack' },
  { id: 2, label: 'Daily Challenge' },
]

const modeName = (m: number) => MODES[m as GameMode]?.name ?? 'Unknown'
const fmtDate = (sec: number) => new Date(sec * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

function Row({ r, mine, showRank }: { r: LeaderboardRow; mine: boolean; showRank: boolean }) {
  return (
    <li className={`flex items-center gap-3 px-4 py-3 sm:px-5 ${mine ? 'bg-white/8' : ''}`}>
      {showRank && <span className={`display w-8 shrink-0 text-center text-lg font-bold tabular-nums ${r.rank <= 3 ? 'text-[var(--accent)]' : 'text-[var(--subtle)]'}`}>{r.rank}</span>}
      <div className="min-w-0 flex-1">
        <a
          href={buildAddressExplorerUrl(ARC_CHAIN_ID, r.player)}
          target="_blank"
          rel="noopener noreferrer"
          className="mono inline-flex min-h-8 items-center gap-1.5 text-sm hover:underline"
        >
          {shortAddress(r.player)}
          {mine && <span className="rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-bold text-[#0d1b2f]">YOU</span>}
        </a>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-[var(--subtle)]">
          <span>{modeName(r.mode)}</span>
          <span>{fmtDate(r.timestamp)}</span>
          <a
            href={buildTxExplorerUrl(ARC_CHAIN_ID, r.txHash)}
            target="_blank"
            rel="noopener noreferrer"
            className="mono inline-flex min-h-6 items-center gap-1 text-[var(--accent)] hover:underline"
            aria-label={`Transaction ${r.txHash}`}
          >
            {r.txHash.slice(0, 8)}...{r.txHash.slice(-4)} <ExternalLink size={11} />
          </a>
        </p>
      </div>
      <span className="display text-xl font-bold tabular-nums">{r.score.toLocaleString()}</span>
    </li>
  )
}

function IndexerNote({ status }: { status: IndexerStatus | undefined }) {
  if (!status) return null
  return (
    <p className="mt-3 text-xs text-[var(--subtle)]">
      {status.lastError
        ? status.lastError
        : status.ready
          ? `Read from the Arc contract. Indexed through block ${status.indexedBlock.toLocaleString()} (${status.events} accepted scores).`
          : `Catching up with Arc: ${status.blocksRemaining.toLocaleString()} blocks left to read. Scores may be missing until it finishes.`}
    </p>
  )
}

export function IndexedLeaderboard({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { address } = useAccount()
  const [scope, setScope] = useState<Scope>('global')
  const [mode, setMode] = useState<ModeFilter>('all')
  const [page, setPage] = useState(1)
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const { profile } = useProfile(address)

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(input.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(t)
  }, [input])

  const q = useQuery({
    queryKey: ['leaderboard', scope, mode, page, search, address?.toLowerCase()],
    queryFn: () => getLeaderboard({ scope, mode, page, search: search || undefined, me: address }),
    placeholderData: keepPreviousData,
    refetchInterval: 15_000,
    retry: 1,
  })
  const recent = useQuery({ queryKey: ['recent'], queryFn: getRecent, refetchInterval: 15_000, retry: 1 })

  const data = q.data
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const pill = (active: boolean) => `min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${active ? 'bg-[var(--accent)] text-[#0d1b2f]' : 'btn-ghost'}`

  return (
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-10">
      <h1 className="display flex items-center gap-3 text-4xl font-bold">
        <Trophy className="text-[var(--accent)]" /> Leaderboard
      </h1>
      <p className="mt-2 text-pretty text-[var(--muted)]">Every score here was accepted by the Arc contract. Each wallet shows its best score in the period.</p>

      <div className="mt-6 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Period">
        {SCOPES.map((s) => (
          <button
            key={s.id}
            role="tab"
            aria-selected={scope === s.id}
            onClick={() => {
              setScope(s.id)
              setPage(1)
            }}
            className={pill(scope === s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="mt-2 flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Game mode">
        {MODE_FILTERS.map((m) => (
          <button
            key={String(m.id)}
            role="tab"
            aria-selected={mode === m.id}
            onClick={() => {
              setMode(m.id)
              setPage(1)
            }}
            className={pill(mode === m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>

      <label className="glass mt-3 flex min-h-12 items-center gap-2 rounded-full px-4">
        <Search size={16} className="text-[var(--subtle)]" />
        <span className="sr-only">Search by wallet address</span>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Search wallet (0x...)"
          className="mono min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--subtle)]"
          autoComplete="off"
          spellCheck={false}
        />
      </label>

      {address && (
        <div className="glass mt-3 flex items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm">
          <span className="text-[var(--muted)]">Your best in this view</span>
          <span className="font-semibold tabular-nums">{data?.me ? `#${data.me.rank} - ${data.me.score.toLocaleString()}` : 'No accepted score yet'}</span>
          {profile && profile.highestScore > 0 && <span className="hidden text-xs text-[var(--subtle)] sm:inline">All-time best {profile.highestScore.toLocaleString()}</span>}
        </div>
      )}

      <div className="glass mt-3 overflow-hidden rounded-3xl">
        {q.isLoading && (
          <p className="flex items-center gap-2 p-6 text-sm text-[var(--muted)]">
            <Loader2 size={16} className="animate-spin" /> Loading scores from Arc...
          </p>
        )}
        {q.isError && !data && (
          <div className="p-6 text-sm">
            <p className="text-[var(--danger)]">{q.error instanceof Error ? q.error.message : 'Could not load the leaderboard.'}</p>
            <button onClick={() => void q.refetch()} className="btn-ghost mt-3 min-h-11 rounded-full px-4">
              Retry
            </button>
          </div>
        )}
        {data && data.rows.length === 0 && (
          <div className="p-6 text-sm text-[var(--muted)]">
            <p>{search ? 'No wallet matches that search.' : 'No accepted scores in this view yet.'}</p>
            {!search && (
              <button onClick={() => onNavigate('play')} className="btn-primary mt-3 min-h-11 rounded-full px-5 text-sm">
                Play and be first
              </button>
            )}
          </div>
        )}
        {data && data.rows.length > 0 && (
          <ol className="divide-y divide-white/10">
            {data.rows.map((r) => (
              <Row key={r.txHash + r.player} r={r} showRank mine={!!address && r.player.toLowerCase() === address.toLowerCase()} />
            ))}
          </ol>
        )}
        {data && data.total > data.pageSize && (
          <div className="flex items-center justify-between border-t border-white/10 px-4 py-2 text-sm">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={data.page <= 1} className="btn-ghost inline-flex min-h-11 items-center gap-1 rounded-full px-3" aria-label="Previous page">
              <ChevronLeft size={16} /> Prev
            </button>
            <span className="tabular-nums text-[var(--muted)]">
              Page {data.page} of {pages}
            </span>
            <button onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={data.page >= pages} className="btn-ghost inline-flex min-h-11 items-center gap-1 rounded-full px-3" aria-label="Next page">
              Next <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>
      <IndexerNote status={data?.status} />

      <h2 className="display mt-10 text-xl font-semibold">Recent submissions</h2>
      <div className="glass mt-3 overflow-hidden rounded-3xl">
        {recent.isLoading && <p className="p-5 text-sm text-[var(--muted)]">Loading...</p>}
        {recent.data && recent.data.rows.length === 0 && <p className="p-5 text-sm text-[var(--muted)]">Nothing has been submitted yet.</p>}
        {recent.isError && <p className="p-5 text-sm text-[var(--danger)]">Could not load recent submissions.</p>}
        {recent.data && recent.data.rows.length > 0 && (
          <ul className="divide-y divide-white/10">
            {recent.data.rows.map((r) => (
              <Row key={r.txHash + r.player} r={r} showRank={false} mine={!!address && r.player.toLowerCase() === address.toLowerCase()} />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
