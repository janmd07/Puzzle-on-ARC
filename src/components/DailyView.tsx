import { useEffect, useState } from 'react'
import { useAccount, useSignMessage } from 'wagmi'
import { ConnectKitButton } from 'connectkit'
import { AlertTriangle, CalendarDays, Loader2 } from 'lucide-react'
import { dayEndsAt, GAME_MODE, MODES } from '@/game/modes'
import { dailyMessage } from '@/lib/api'
import { ARC_CHAIN_ID, friendlyError } from '@/lib/contract'
import { useDailySubmitted } from '@/hooks/useScoreboard'
import { GameStage } from './GameStage'
import { ScoreTable } from './LeaderboardView'
import type { useGame } from '@/hooks/useGame'
import type { View } from './Header'

type Game = ReturnType<typeof useGame>

function useCountdown(target: number) {
  const [left, setLeft] = useState(() => Math.max(0, target - Date.now()))
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, target - Date.now())), 1000)
    return () => clearInterval(t)
  }, [target])
  const s = Math.floor(left / 1000)
  return `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

export function DailyView({ g, dayId, onNavigate }: { g: Game; dayId: number; onNavigate: (v: View) => void }) {
  const { address, isConnected, chainId } = useAccount()
  const { signMessageAsync } = useSignMessage()
  const { submitted } = useDailySubmitted(address, dayId)
  const countdown = useCountdown(dayEndsAt(dayId))
  const [signError, setSignError] = useState<string | null>(null)
  const [signing, setSigning] = useState(false)

  if ((g.phase === 'playing' || g.phase === 'finished') && g.session?.mode === GAME_MODE.DAILY) return <GameStage g={g} onNavigate={onNavigate} />

  const otherGameActive = g.phase === 'playing' || g.phase === 'finished'
  const wrongChain = isConnected && chainId !== ARC_CHAIN_ID

  const begin = async () => {
    if (!address) return
    setSignError(null)
    setSigning(true)
    try {
      await g.start(GAME_MODE.DAILY, address, (d) => signMessageAsync({ message: dailyMessage(d, address) }), dayId)
    } catch (e) {
      setSignError(friendlyError(e))
    } finally {
      setSigning(false)
    }
  }

  const err = signError ?? g.startError
  return (
    <div className="mx-auto max-w-2xl px-4 pb-16 pt-10">
      <p className="mono flex items-center gap-2 text-xs uppercase tracking-[0.14em] text-[var(--subtle)]">
        <CalendarDays size={14} /> Challenge #{dayId} - resets in {countdown}
      </p>
      <h1 className="display mt-2 text-4xl font-bold">Daily Challenge</h1>
      <p className="mt-2 text-pretty text-[var(--muted)]">
        Everyone gets the same board and {MODES[GAME_MODE.DAILY].maxMoves} moves. You get one scored run per wallet per day, and one onchain submission.
      </p>

      <div className="glass mt-6 rounded-3xl p-5">
        <ul className="space-y-1.5 text-sm text-[var(--muted)]">
          <li>Starting asks for one free wallet signature to prove the address is yours. It sends no transaction.</li>
          <li>If you refresh or leave mid-run, that run is over for today.</li>
        </ul>
        {submitted && <p className="mt-4 rounded-2xl bg-white/8 p-3 text-sm font-semibold text-[var(--success)]">You already submitted today. Come back after the reset.</p>}
        {err && (
          <p className="mt-4 flex items-start gap-2 rounded-2xl border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-sm">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-[var(--danger)]" /> {err}
          </p>
        )}
        <div className="mt-4">
          {isConnected && address ? (
            <button
              onClick={() => void begin()}
              disabled={signing || g.phase === 'starting' || otherGameActive || submitted === true || wrongChain}
              className="btn-primary flex min-h-12 w-full items-center justify-center gap-2 rounded-full text-base"
            >
              {signing || g.phase === 'starting' ? (
                <>
                  <Loader2 size={18} className="animate-spin" /> Starting...
                </>
              ) : otherGameActive ? (
                'Finish your current game first'
              ) : wrongChain ? (
                'Switch to Arc Testnet first'
              ) : (
                'Start today\u2019s challenge'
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
        </div>
      </div>

      <h2 className="display mt-8 text-xl font-semibold">Today&apos;s board</h2>
      <div className="glass mt-3 overflow-hidden rounded-3xl">
        <ScoreTable mode={GAME_MODE.DAILY} period={dayId} />
      </div>
    </div>
  )
}
