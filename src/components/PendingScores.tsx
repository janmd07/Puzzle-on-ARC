import { useCallback } from 'react'
import { useAccount } from 'wagmi'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2 } from 'lucide-react'
import { MODES } from '@/game/modes'
import { useScoreSubmission } from '@/blockchain/submitScore'
import { STATE_LABEL } from '@/blockchain/submissionState'
import { getPending, submitMoves, type Authorization, type PendingScore } from '@/lib/api'
import { ARC_CHAIN_ID } from '@/lib/contract'
import { buildTxExplorerUrl } from '@/onchain-facts'

/**
 * Verified scores that never reached the chain (a rejected or failed transaction, a closed tab).
 * The server keeps every verified session, so each one can be submitted later without playing again.
 */
export function PendingScores() {
  const { address } = useAccount()
  const q = useQuery({
    queryKey: ['pending', address],
    queryFn: () => getPending(address as string),
    enabled: !!address,
    refetchInterval: 20_000,
  })
  const rows = q.data?.pending ?? []
  if (!address || rows.length === 0) return null
  return (
    <section aria-label="Verified scores waiting for submission" className="glass mt-6 rounded-3xl p-4">
      <h2 className="display text-lg font-semibold">
        {rows.length} verified {rows.length === 1 ? 'score is' : 'scores are'} not on Arc yet
      </h2>
      <p className="mt-1 text-sm text-[var(--muted)]">These games were verified by the server. Submit them whenever you like, no replay needed.</p>
      <ul className="mt-3 space-y-2">
        {rows.map((r) => (
          <PendingRow key={r.sessionId} item={r} />
        ))}
      </ul>
    </section>
  )
}

function PendingRow({ item }: { item: PendingScore }) {
  // Fetch a fresh approval for the same verified session. The moves are not needed again.
  const refresh = useCallback(async (): Promise<Authorization | null> => {
    try {
      return (await submitMoves(item.sessionId, [])).authorization
    } catch {
      return null
    }
  }, [item.sessionId])
  const sub = useScoreSubmission(null, 'authorized', refresh)
  const busy = sub.state === 'preparing' || sub.state === 'awaiting-wallet' || sub.state === 'pending'
  const confirmed = sub.state === 'confirmed'
  return (
    <li className="rounded-2xl border border-white/10 bg-white/5 p-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="display text-lg font-semibold tabular-nums">{item.score.toLocaleString()}</p>
          <p className="text-xs text-[var(--subtle)]">{MODES[item.mode].name}</p>
        </div>
        {!confirmed && (
          <button onClick={() => void sub.submit()} disabled={busy} className="btn-primary flex min-h-11 items-center gap-2 rounded-full px-4 text-sm">
            {busy && <Loader2 size={15} className="animate-spin" />}
            {busy ? STATE_LABEL[sub.state] : sub.state === 'failed' ? 'Try again' : 'Submit onchain'}
          </button>
        )}
      </div>
      {confirmed && (
        <p className="mt-2 flex items-center gap-2 text-sm text-[var(--success)]">
          <CheckCircle2 size={16} /> Recorded on Arc.
          {sub.hash && (
            <a href={buildTxExplorerUrl(ARC_CHAIN_ID, sub.hash)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[var(--accent)] underline-offset-2 hover:underline">
              Explorer <ExternalLink size={13} />
            </a>
          )}
        </p>
      )}
      {sub.notice && <p className="mt-1 text-xs text-[var(--subtle)]">{sub.notice}</p>}
      {sub.error && (
        <p className="mt-2 flex items-start gap-2 text-sm text-[var(--danger)]">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" /> {sub.error}
        </p>
      )}
      {sub.details && (
        <details className="mt-1 text-xs text-[var(--subtle)]">
          <summary className="cursor-pointer">Technical details</summary>
          <p className="mono mt-1 break-words">{sub.details}</p>
        </details>
      )}
    </li>
  )
}
