import { useAccount } from 'wagmi'
import { Award } from 'lucide-react'
import { AchievementBadges } from './achievements/AchievementBadges'
import { useProfile } from '@/hooks/useProfile'
import { shortAddress, ARC_CHAIN_ID } from '@/lib/contract'
import { requireChain } from '@/onchain-facts'
import type { ModeConfig } from '@/game/modes'

interface Props {
  mode: ModeConfig | null
  sessionId: string | null
  personalBest: bigint | undefined
  onQuit?: () => void
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 text-sm">
      <span className="text-[var(--subtle)]">{k}</span>
      <span className="text-right font-semibold">{v}</span>
    </div>
  )
}

export function SidePanel({ mode, sessionId, personalBest, onQuit }: Props) {
  const { address, chainId, isConnected } = useAccount()
  const { profile, isLoading } = useProfile(address)
  const wrongChain = isConnected && chainId !== ARC_CHAIN_ID

  return (
    <aside className="space-y-3" aria-label="Game details">
      <div className="glass divide-y divide-white/10 rounded-3xl px-5 py-2">
        <Row k="Wallet" v={address ? <span className="mono">{shortAddress(address)}</span> : 'Not connected'} />
        <Row k="Network" v={wrongChain ? <span className="text-[var(--danger)]">Wrong network</span> : isConnected ? requireChain(ARC_CHAIN_ID).name : '-'} />
        <Row k="Mode" v={mode?.name ?? '-'} />
        <Row k="Session" v={sessionId ? <span className="mono">{`${sessionId.slice(0, 8)}...${sessionId.slice(-4)}`}</span> : '-'} />
        <Row k="Personal best" v={personalBest !== undefined ? personalBest.toLocaleString() : '-'} />
      </div>

      <div className="glass rounded-3xl p-5">
        <h3 className="display flex items-center gap-2 text-base font-semibold">
          <Award size={16} className="text-[var(--accent)]" /> Achievements
        </h3>
        <div className="mt-3">
          <AchievementBadges achievements={profile?.achievements} loading={isLoading && !!address} compact />
        </div>
      </div>

      <div className="glass rounded-3xl p-5 text-sm text-[var(--muted)]">
        <p>Swap two neighbouring tiles, or drag one. Match 3 or more. Four makes a line tile, five makes a bomb, an L or T makes a blast.</p>
        {onQuit && (
          <button onClick={onQuit} className="btn-ghost mt-3 min-h-11 w-full rounded-full text-sm">
            Quit this game
          </button>
        )}
      </div>
    </aside>
  )
}
