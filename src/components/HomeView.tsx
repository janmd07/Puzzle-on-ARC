import { motion } from 'framer-motion'
import { CalendarDays, Gamepad2, Timer, Trophy } from 'lucide-react'
import { MODE_LIST } from '@/game/modes'
import { KIND_META, TileFace } from './TileArt'
import type { View } from './Header'

const MODE_ICON = [Gamepad2, Timer, CalendarDays]

export function HomeView({ onNavigate }: { onNavigate: (v: View) => void }) {
  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-10 sm:pt-16">
      <motion.section initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="text-center">
        <p className="mono text-xs uppercase tracking-[0.18em] text-[var(--subtle)]">Match. Play. Score. Go Onchain.</p>
        <h1 className="display mt-4 text-balance text-5xl font-bold leading-[1.02] sm:text-7xl">
          Puzzle on <span className="text-[var(--accent)]">ARC</span>
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-pretty text-base text-[var(--muted)] sm:text-lg">
          A 6x6 match-3 arcade game. Clear USDC, EURC, cirBTC, ETH, Circle and Arc tiles, then put your score on the Arc leaderboard.
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <button onClick={() => onNavigate('play')} className="btn-primary min-h-12 rounded-full px-8 text-base">
            Play now
          </button>
          <button onClick={() => onNavigate('leaderboard')} className="btn-ghost flex min-h-12 items-center gap-2 rounded-full px-6 text-base">
            <Trophy size={18} /> Leaderboard
          </button>
        </div>
      </motion.section>

      <section className="mt-14" aria-label="Tiles">
        <div className="mx-auto grid max-w-xl grid-cols-6 gap-2 sm:gap-3">
          {KIND_META.map((m, k) => (
            <div key={m.name} className="text-center">
              <div className="aspect-square">
                <TileFace kind={k} special={0} />
              </div>
              <p className="mt-1.5 text-[11px] font-semibold text-[var(--subtle)]">{m.name}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-center text-xs text-[var(--subtle)]">
          cirBTC and Circle use clearly marked placeholder artwork until verified official marks are added.
        </p>
      </section>

      <section className="mt-14 grid gap-3 sm:grid-cols-3" aria-label="Game modes">
        {MODE_LIST.map((m) => {
          const Icon = MODE_ICON[m.id]
          return (
            <button
              key={m.id}
              onClick={() => onNavigate(m.id === 2 ? 'daily' : 'play')}
              className="glass rounded-3xl p-5 text-left transition-colors hover:border-[var(--border-strong)]"
            >
              <Icon size={22} className="text-[var(--accent)]" />
              <h2 className="display mt-3 text-xl font-semibold">{m.name}</h2>
              <p className="mt-1 text-sm text-pretty text-[var(--muted)]">{m.blurb}</p>
            </button>
          )
        })}
      </section>
    </div>
  )
}
