import { motion } from 'framer-motion'
import { ArrowRight, CalendarDays, Gamepad2, Timer, Trophy } from 'lucide-react'
import { MODE_LIST, type ModeConfig } from '@/game/modes'
import { useSettings } from '@/lib/settings'
import { KIND_META, TileFace } from './TileArt'
import { FloatingTokens } from './FloatingTokens'
import type { View } from './Header'

const MODE_ICON = [Gamepad2, Timer, CalendarDays]
/** One light per mode so the three cards stay easy to tell apart. */
const MODE_COLOR = ['#5aa7ff', '#35d8c8', '#b58cff']
const MODE_TAG = (m: ModeConfig) => (m.durationMs > 0 ? `${m.durationMs / 1000} seconds` : m.id === 2 ? 'Same board for all' : `${m.maxMoves} moves`)

export function HomeView({ onNavigate }: { onNavigate: (v: View) => void }) {
  const { animations } = useSettings()
  const enter = (delay: number) =>
    animations
      ? { initial: { opacity: 0, y: 18 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.6, delay, ease: [0.2, 0.7, 0.2, 1] as const } }
      : {}
  return (
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-10 sm:pt-16">
      <FloatingTokens />
      <motion.section {...enter(0)} className="relative overflow-x-clip text-center">
        <div className="hero-aura" aria-hidden="true" />
        <div className="hero-scrim" aria-hidden="true" />
        <div className="relative">
          <p className="mono text-xs uppercase tracking-[0.2em] text-[var(--ink-2)]/80">Match. Play. Score. Go Onchain.</p>
          <h1 className="display hero-title mt-4 text-balance text-5xl font-bold leading-[1.02] sm:text-7xl lg:text-8xl">
            Puzzle on <span className="hero-arc">ARC</span>
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-pretty text-base text-[var(--muted)] sm:text-lg">
            A 6x6 match-3 arcade game. Clear USDC, EURC, cirBTC, ETH, Circle and Arc tiles, then put your score on the Arc leaderboard.
          </p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <div className="relative">
              <span className="btn-hero-halo" aria-hidden="true" />
              <button onClick={() => onNavigate('play')} className="btn-hero relative min-h-12 rounded-full px-9 text-base">
                Play now
              </button>
            </div>
            <button onClick={() => onNavigate('leaderboard')} className="btn-ghost flex min-h-12 items-center gap-2 rounded-full px-6 text-base">
              <Trophy size={18} /> Leaderboard
            </button>
          </div>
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
          The cirBTC tile uses a clearly marked placeholder until the official cirBTC logo is added.
        </p>
      </section>

      <section className="mt-14 grid gap-4 sm:grid-cols-3" aria-label="Game modes">
        {MODE_LIST.map((m, i) => {
          const Icon = MODE_ICON[m.id]
          const color = MODE_COLOR[m.id]
          return (
            <motion.button
              key={m.id}
              {...enter(0.25 + i * 0.1)}
              onClick={() => onNavigate(m.id === 2 ? 'daily' : 'play')}
              className="mode-card rounded-3xl p-5 text-left"
              style={{ ['--mc' as string]: color }}
            >
              <div className="flex items-center justify-between">
                <span
                  className="flex h-11 w-11 items-center justify-center rounded-2xl border"
                  style={{ background: `color-mix(in srgb, ${color} 16%, transparent)`, borderColor: `color-mix(in srgb, ${color} 45%, transparent)`, color }}
                >
                  <Icon size={22} />
                </span>
                <span className="mono rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] uppercase tracking-[0.1em] text-[var(--muted)]">
                  {MODE_TAG(m)}
                </span>
              </div>
              <h2 className="display mt-4 text-xl font-semibold">{m.name}</h2>
              <p className="mt-1 text-sm text-pretty text-[var(--muted)]">{m.blurb}</p>
              <span className="mt-4 flex items-center gap-1.5 text-sm font-semibold" style={{ color }}>
                {m.id === 2 ? 'Take the challenge' : 'Play'} <ArrowRight size={16} className="mode-arrow" />
              </span>
            </motion.button>
          )
        })}
      </section>
    </div>
  )
}
