import { useEffect, useMemo, useState } from 'react'
import { useAccount } from 'wagmi'
import { useModal } from 'connectkit'
import { animate, motion } from 'framer-motion'
import { AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Home, Loader2, RotateCcw, Share2, Trophy, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { buildTxExplorerUrl } from '@/onchain-facts'
import { ARC_CHAIN_ID, shortAddress } from '@/lib/contract'
import { buildShareLink } from '@/lib/share'
import { playSound } from '@/lib/sound'
import { useSettings } from '@/lib/settings'
import { useScoreSubmission } from '@/blockchain/submitScore'
import { STATE_LABEL } from '@/blockchain/submissionState'
import { usePersonalBest } from '@/hooks/useScoreboard'
import type { Authorization, SessionInfo } from '@/lib/api'
import type { GameState } from '@/game/engine'
import type { ModeConfig } from '@/game/modes'
import type { Validation } from '@/hooks/useGame'
import type { View } from '@/components/Header'
import { buildShareText, buildXIntent } from './share'

interface Props {
  game: GameState
  mode: ModeConfig
  session: SessionInfo
  validation: Validation
  validationError: string | null
  authorization: Authorization | null
  verifiedScore: number | null
  /** Fetches a fresh approval for this verified session. */
  onRetryValidation: () => Promise<Authorization | null>
  onPlayAgain: () => void
  onNavigate: (v: View) => void
}

function CountUp({ value, animated }: { value: number; animated: boolean }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (!animated) return
    const controls = animate(0, value, { duration: 1.1, ease: 'easeOut', onUpdate: (v) => setShown(Math.round(v)) })
    return () => controls.stop()
  }, [value, animated])
  return <>{(animated ? shown : value).toLocaleString()}</>
}

function Burst({ on }: { on: boolean }) {
  const dots = useMemo(() => Array.from({ length: 16 }, (_, i) => ({ angle: (i / 16) * Math.PI * 2, dist: 90 + ((i * 17) % 50) })), [])
  if (!on) return null
  return (
    <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-24 h-0 w-0">
      {dots.map((d, i) => (
        <motion.span
          key={i}
          className="absolute h-2 w-2 rounded-full bg-[var(--accent)]"
          initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
          animate={{ x: Math.cos(d.angle) * d.dist, y: Math.sin(d.angle) * d.dist, opacity: 0, scale: 0.3 }}
          transition={{ duration: 0.9, ease: 'easeOut' }}
        />
      ))}
    </div>
  )
}

export function ResultsScreen(p: Props) {
  const { address, isConnected } = useAccount()
  const { setOpen } = useModal()
  const { animations } = useSettings()
  const { best } = usePersonalBest(address, p.session.mode)
  const [copied, setCopied] = useState(false)
  const [shareBase, setShareBase] = useState<string | null>(null)

  const sub = useScoreSubmission(
    p.authorization,
    p.validation,
    p.onRetryValidation,
    () => playSound('confirmed'),
    () => playSound('error'),
  )
  const score = p.verifiedScore ?? p.game.score
  const confirmed = sub.state === 'confirmed' && !!sub.hash
  const explorerUrl = confirmed && sub.hash ? buildTxExplorerUrl(ARC_CHAIN_ID, sub.hash) : undefined
  const newBest = best !== undefined && p.validation === 'authorized' && (BigInt(score) > best || (confirmed && BigInt(score) === best && score > 0))
  const owner = p.authorization?.player ?? address

  useEffect(() => {
    let alive = true
    void buildShareLink('/').then((u) => alive && setShareBase(u))
    return () => {
      alive = false
    }
  }, [])

  const shareText = buildShareText({
    score,
    modeName: p.mode.name,
    player: owner ?? '0x0000000000000000000000000000000000000000',
    confirmedTxHash: confirmed ? sub.hash : undefined,
    explorerTxUrl: explorerUrl,
  })

  const copyShare = async () => {
    try {
      await navigator.clipboard.writeText(shareBase ? `${shareText}\n${shareBase}` : shareText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error('Could not copy. Select the text and copy it manually.')
    }
  }
  const nativeShare = async () => {
    if (typeof navigator.share !== 'function') return copyShare()
    try {
      await navigator.share({ text: shareText, url: shareBase ?? undefined })
    } catch {
      // dismissed
    }
  }

  const stats: [string, string][] = [
    ['Matches', String(p.game.matches)],
    ['Highest combo', `x${p.game.bestChain}`],
    ['Moves', String(p.game.movesUsed)],
    ['Personal best', best !== undefined && best > 0n ? best.toLocaleString() : '-'],
  ]

  const busy = sub.state === 'validating' || sub.state === 'preparing' || sub.state === 'awaiting-wallet' || sub.state === 'pending'

  return (
    <motion.section
      initial={animations ? { opacity: 0, y: 18, scale: 0.98 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 200, damping: 24 }}
      className="glass relative overflow-hidden rounded-3xl"
      aria-label="Game results"
    >
      <Burst on={animations} />
      <div className="px-5 pb-5 pt-6 text-center sm:px-6" style={{ background: 'linear-gradient(180deg, rgba(59,130,246,0.18), transparent)' }}>
        <p className="mono text-xs uppercase tracking-[0.18em] text-[var(--subtle)]">Puzzle on ARC - {p.mode.name} complete</p>
        <div className="display mt-2 text-6xl font-bold tabular-nums sm:text-7xl">
          <CountUp value={score} animated={animations} />
        </div>
        <p className="mt-1 text-sm text-[var(--muted)]">{p.validation === 'authorized' ? 'Score verified by the server' : 'Final score'}</p>
        {newBest && (
          <p className="mx-auto mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-bold text-[#0d1b2f]">
            <Trophy size={12} /> New personal best
          </p>
        )}
      </div>

      <div className="space-y-4 px-5 pb-5 sm:px-6 sm:pb-6">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map(([k, v], i) => (
            <motion.div
              key={k}
              initial={animations ? { opacity: 0, y: 8 } : false}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: animations ? 0.15 + i * 0.07 : 0 }}
              className="rounded-xl bg-white/5 px-3 py-2"
            >
              <dt className="text-[11px] uppercase tracking-[0.08em] text-[var(--subtle)]">{k}</dt>
              <dd className="display text-lg font-semibold tabular-nums">{v}</dd>
            </motion.div>
          ))}
        </dl>

        <dl className="divide-y divide-white/10 rounded-2xl bg-white/5 px-4 text-sm">
          <div className="flex justify-between gap-3 py-2">
            <dt className="text-[var(--subtle)]">Wallet</dt>
            <dd className="mono">{owner ? shortAddress(owner) : 'Not connected'}</dd>
          </div>
          <div className="flex justify-between gap-3 py-2">
            <dt className="text-[var(--subtle)]">Session</dt>
            <dd className="mono truncate" title={p.session.sessionId}>
              {p.session.sessionId.slice(0, 10)}...{p.session.sessionId.slice(-6)}
            </dd>
          </div>
        </dl>

        <div className="rounded-2xl border border-white/10 p-4" role="status" aria-live="polite">
          <p className="flex items-center gap-2 text-sm font-semibold">
            {busy && <Loader2 size={16} className="animate-spin" />}
            {sub.state === 'confirmed' && <CheckCircle2 size={16} className="text-[var(--success)]" />}
            {(sub.state === 'failed' || sub.state === 'rejected') && <AlertTriangle size={16} className="text-[var(--danger)]" />}
            {STATE_LABEL[sub.state]}
          </p>

          {sub.state === 'rejected' && (
            <div className="mt-2 text-sm text-[var(--muted)]">
              <p>{p.validationError}</p>
              <button onClick={() => void p.onRetryValidation()} className="btn-ghost mt-3 min-h-11 rounded-full px-4 text-sm">
                Check again
              </button>
            </div>
          )}

          {sub.state === 'pending' && sub.hash && (
            <p className="mt-2 text-sm text-[var(--muted)]">
              Waiting for Arc to confirm.{' '}
              <a href={buildTxExplorerUrl(ARC_CHAIN_ID, sub.hash)} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] underline-offset-2 hover:underline">
                Track it on the explorer
              </a>
            </p>
          )}

          {confirmed && sub.hash && explorerUrl && (
            <div className="mt-2 space-y-1 text-sm">
              <p className="text-[var(--muted)]">Your score is recorded on Arc.</p>
              <p className="mono break-all text-xs text-[var(--subtle)]">{sub.hash}</p>
              <a href={explorerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-[var(--accent)] underline-offset-2 hover:underline">
                View on Arc Explorer <ExternalLink size={14} />
              </a>
            </div>
          )}

          {sub.notice && <p className="mt-2 text-xs text-[var(--subtle)]">{sub.notice}</p>}
          {sub.error && <p className="mt-2 text-sm text-[var(--danger)]">{sub.error}</p>}
          {sub.error && sub.state === 'failed' && (
            <p className="mt-1 text-xs text-[var(--subtle)]">Your score is verified and saved. You can try again without playing again.</p>
          )}
          {sub.details && (
            <details className="mt-1 text-xs text-[var(--subtle)]">
              <summary className="cursor-pointer">Technical details</summary>
              <p className="mono mt-1 break-words">{sub.details}</p>
            </details>
          )}
          {sub.walletMismatch && p.authorization && (
            <p className="mt-2 text-sm text-[var(--danger)]">
              Your wallet changed. Switch back to <span className="mono">{shortAddress(p.authorization.player)}</span> to submit this score.
            </p>
          )}

          {!confirmed && p.validation === 'authorized' && (
            <div className="mt-3">
              {!isConnected ? (
                <button onClick={() => setOpen(true)} className="btn-primary flex min-h-12 w-full items-center justify-center gap-2 rounded-full text-base">
                  <Wallet size={18} /> Connect wallet to submit
                </button>
              ) : (
                <button
                  onClick={() => void sub.submit()}
                  disabled={busy || sub.walletMismatch}
                  className="btn-primary flex min-h-12 w-full items-center justify-center gap-2 rounded-full text-base tracking-wide"
                >
                  {sub.state === 'preparing' ? (
                    <>
                      <Loader2 size={18} className="animate-spin" /> Checking with Arc...
                    </>
                  ) : sub.state === 'awaiting-wallet' ? (
                    <>
                      <Loader2 size={18} className="animate-spin" /> Approve in your wallet...
                    </>
                  ) : sub.state === 'pending' ? (
                    <>
                      <Loader2 size={18} className="animate-spin" /> Confirming...
                    </>
                  ) : sub.state === 'failed' ? (
                    'TRY AGAIN'
                  ) : (
                    'SUBMIT SCORE ONCHAIN'
                  )}
                </button>
              )}
              <p className="mt-2 text-center text-xs text-[var(--subtle)]">Only this step needs a transaction. Network fees are paid in USDC.</p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button onClick={p.onPlayAgain} className="btn-ghost flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm">
            <RotateCcw size={15} className="shrink-0" /> Play again
          </button>
          <button
            onClick={() => p.onNavigate('leaderboard')}
            className="btn-ghost flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm"
          >
            <Trophy size={15} className="shrink-0" /> Leaderboard
          </button>
          <button
            onClick={() => p.onNavigate('home')}
            className="btn-ghost flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm"
          >
            <Home size={15} className="shrink-0" /> Home
          </button>
          <button onClick={() => void nativeShare()} className="btn-ghost flex min-h-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm">
            <Share2 size={15} className="shrink-0" /> Share score
          </button>
        </div>

        <div className="rounded-2xl bg-white/5 p-3 text-sm">
          <p className="whitespace-pre-line text-[var(--muted)]">{shareText}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={buildXIntent(shareText, shareBase ?? undefined)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-ghost inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm"
            >
              Post on X <ExternalLink size={13} />
            </a>
            <button onClick={() => void copyShare()} className="btn-ghost inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm">
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          {!confirmed && <p className="mt-2 text-xs text-[var(--subtle)]">The transaction link is added to this message after your score is confirmed onchain.</p>}
        </div>
      </div>
    </motion.section>
  )
}
