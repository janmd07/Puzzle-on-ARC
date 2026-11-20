import { CalendarCheck, Coins, Crown, Flame, Rocket, Target, type LucideIcon } from 'lucide-react'
import type { AchievementId, AchievementProgress } from '@/lib/indexTypes'

const META: Record<AchievementId, { name: string; Icon: LucideIcon }> = {
  'first-match': { name: 'First Match', Icon: Target },
  'combo-master': { name: 'Combo Master', Icon: Flame },
  'token-master': { name: 'Token Master', Icon: Coins },
  'arc-champion': { name: 'Arc Champion', Icon: Crown },
  'daily-challenger': { name: 'Daily Challenger', Icon: CalendarCheck },
  'onchain-pioneer': { name: 'Onchain Pioneer', Icon: Rocket },
}

const ORDER: AchievementId[] = ['first-match', 'combo-master', 'token-master', 'arc-champion', 'daily-challenger', 'onchain-pioneer']

interface Props {
  achievements: AchievementProgress[] | undefined
  loading?: boolean
  /** Compact list for the side panel. */
  compact?: boolean
}

export function AchievementBadges({ achievements, loading, compact }: Props) {
  if (loading) return <p className="text-sm text-[var(--muted)]">Loading achievements...</p>
  if (!achievements) return <p className="text-sm text-[var(--muted)]">Connect a wallet to see your achievements.</p>
  const byId = new Map(achievements.map((a) => [a.id, a]))
  return (
    <ul className={compact ? 'space-y-2' : 'grid gap-3 sm:grid-cols-2'}>
      {ORDER.map((id) => {
        const a = byId.get(id)
        if (!a) return null
        const { name, Icon } = META[id]
        const pct = Math.round((a.progress / a.target) * 100)
        return (
          <li key={id} className={`flex items-start gap-3 ${compact ? '' : 'glass rounded-2xl p-4'} ${a.unlocked ? '' : 'opacity-70'}`}>
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${a.unlocked ? 'bg-[var(--accent)] text-[#0d1b2f]' : 'bg-white/8 text-[var(--subtle)]'}`}
              aria-hidden="true"
            >
              <Icon size={18} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex items-center justify-between gap-2 text-sm font-semibold">
                {name}
                {a.unlocked && <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--success)]">Unlocked</span>}
              </p>
              <p className="text-xs text-[var(--subtle)]">{a.detail}</p>
              {!a.unlocked && a.target > 1 && (
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label={`${name} progress`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                  <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
