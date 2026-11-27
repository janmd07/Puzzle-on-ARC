import { useState } from 'react'
import { useAccount } from 'wagmi'
import { ConnectKitButton } from 'connectkit'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { GAME_MODE, MODES, type GameMode } from '@/game/modes'
import { GameStage } from './GameStage'
import { PendingScores } from './PendingScores'
import type { useGame } from '@/hooks/useGame'
import type { View } from './Header'
import { ARC_CHAIN_ID } from '@/lib/contract'

type Game = ReturnType<typeof useGame>

const PRACTICE_MODES: GameMode[] = [GAME_MODE.CLASSIC, GAME_MODE.TIME_ATTACK]

export function PlayView({ g, onNavigate }: { g: Game; onNavigate: (v: View) => void }) {
  const { address, isConnected, chainId } = useAccount()
  const [mode, setMode] = useState<GameMode>(GAME_MODE.CLASSIC)

  if (g.phase === 'playing' || g.phase === 'finished') return <GameStage g={g} onNavigate={onNavigate} />

  const starting = g.phase === 'starting'
  const wrongChain = isConnected && chainId !== ARC_CHAIN_ID

  return (
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-10">
      <h1 className="display text-4xl font-bold">Choose a mode</h1>
      <p className="mt-2 text-[var(--muted)]">Your game is tied to your wallet, so the score server can verify it and Arc can record it.</p>

      <div className="mt-6 space-y-3" role="radiogroup" aria-label="Game mode">
        {PRACTICE_MODES.map((id) => (
          <button
            key={id}
            role="radio"
            aria-checked={mode === id}
            onClick={() => setMode(id)}
            className={`glass w-full rounded-3xl p-5 text-left transition-colors ${mode === id ? 'border-[var(--accent)] bg-white/10' : 'hover:border-[var(--border-strong)]'}`}
          >
            <div className="display text-xl font-semibold">{MODES[id].name}</div>
            <p className="mt-1 text-sm text-[var(--muted)]">{MODES[id].blurb}</p>
          </button>
        ))}
        <button onClick={() => onNavigate('daily')} className="glass w-full rounded-3xl p-5 text-left transition-colors hover:border-[var(--border-strong)]">
          <div className="display text-xl font-semibold">Daily Challenge</div>
          <p className="mt-1 text-sm text-[var(--muted)]">{MODES[GAME_MODE.DAILY].blurb} Open the Daily Challenge page.</p>
        </button>
      </div>

      <PendingScores />

      {g.startError && (
        <p className="mt-4 flex items-start gap-2 rounded-2xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-sm">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[var(--danger)]" /> {g.startError}
        </p>
      )}

      <div className="mt-6">
        {isConnected && address ? (
          <button
            onClick={() => void g.start(mode, address)}
            disabled={starting || wrongChain}
            className="btn-primary flex min-h-12 w-full items-center justify-center gap-2 rounded-full text-base"
          >
            {starting ? (
              <>
                <Loader2 size={18} className="animate-spin" /> Starting...
              </>
            ) : wrongChain ? (
              'Switch to Arc Testnet first'
            ) : (
              `Start ${MODES[mode].name}`
            )}
          </button>
        ) : (
          <ConnectKitButton.Custom>
            {({ show }) => (
              <button onClick={show} className="btn-primary min-h-12 w-full rounded-full text-base">
                Connect wallet to play
              </button>
            )}
          </ConnectKitButton.Custom>
        )}
        <p className="mt-3 text-center text-xs text-[var(--subtle)]">Playing never needs a signature or a transaction. Only submitting a score does.</p>
      </div>
    </div>
  )
}
