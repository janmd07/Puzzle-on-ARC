import { Flame, Hourglass, Medal, Target } from 'lucide-react'

interface Props {
  score: number
  movesLeft: number | null
  timeLeftMs: number | null
  combo10: number
  personalBest: bigint | undefined
  progress: number
}

function Stat({ icon, label, value, accent }: { icon: React.ReactNode; label: string; value: string; accent?: boolean }) {
  return (
    <div className="glass rounded-2xl px-3 py-2.5 sm:px-4">
      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--subtle)]">
        {icon}
        {label}
      </div>
      <div className={`display mt-0.5 text-xl font-bold tabular-nums sm:text-2xl ${accent ? 'text-[var(--accent)]' : ''}`}>{value}</div>
    </div>
  )
}

export function Hud({ score, movesLeft, timeLeftMs, combo10, personalBest, progress }: Props) {
  const clock = timeLeftMs !== null ? `${Math.floor(timeLeftMs / 60000)}:${String(Math.ceil((timeLeftMs % 60000) / 1000) % 60).padStart(2, '0')}` : ''
  const low = timeLeftMs !== null && timeLeftMs <= 10_000
  return (
    <div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat icon={<Target size={12} />} label="Score" value={score.toLocaleString()} accent />
        {timeLeftMs !== null ? (
          <Stat icon={<Hourglass size={12} />} label="Time" value={low ? `${(timeLeftMs / 1000).toFixed(1)}s` : clock} />
        ) : (
          <Stat icon={<Hourglass size={12} />} label="Moves left" value={String(movesLeft ?? 0)} />
        )}
        <Stat icon={<Flame size={12} />} label="Combo" value={`x${(combo10 / 10).toFixed(1)}`} />
        <Stat icon={<Medal size={12} />} label="Personal best" value={personalBest !== undefined ? personalBest.toLocaleString() : '-'} />
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label="Game progress" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300" style={{ width: `${Math.min(100, progress * 100)}%` }} />
      </div>
    </div>
  )
}
