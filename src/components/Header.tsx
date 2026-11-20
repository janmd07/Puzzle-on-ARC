import { ConnectKitButton } from 'connectkit'
import { NetworkArc } from '@web3icons/react'
import { Sparkles, Volume2, VolumeX, Wallet } from 'lucide-react'
import { useSettings } from '@/lib/settings'
import { shortAddress } from '@/lib/contract'

export type View = 'home' | 'play' | 'leaderboard' | 'daily' | 'profile' | 'how'

const NAV: { id: View; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'play', label: 'Play' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'daily', label: 'Daily Challenge' },
  { id: 'profile', label: 'Profile' },
  { id: 'how', label: 'How to Play' },
]

function Toggles({ className }: { className: string }) {
  const { sound, animations, toggleSound, toggleAnimations } = useSettings()
  const base = 'btn-ghost flex h-11 w-11 shrink-0 items-center justify-center rounded-full'
  return (
    <div className={className}>
      <button onClick={toggleSound} aria-pressed={sound} aria-label={sound ? 'Turn sound off' : 'Turn sound on'} title="Sound" className={`${base} ${sound ? '' : 'opacity-60'}`}>
        {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
      </button>
      <button
        onClick={toggleAnimations}
        aria-pressed={animations}
        aria-label={animations ? 'Turn animations off' : 'Turn animations on'}
        title="Animations"
        className={`${base} ${animations ? '' : 'opacity-60'}`}
      >
        <Sparkles size={18} />
      </button>
    </div>
  )
}

export function Header({ view, onNavigate }: { view: View; onNavigate: (v: View) => void }) {
  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0a1627]/80 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
        <button onClick={() => onNavigate('home')} className="flex min-h-11 min-w-11 items-center gap-2.5" aria-label="Puzzle on ARC home">
          <NetworkArc variant="branded" size={30} />
          <span className="display hidden text-lg font-bold leading-none min-[360px]:inline">
            Puzzle on <span className="text-[var(--accent)]">ARC</span>
          </span>
        </button>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
          {NAV.map((n) => (
            <button
              key={n.id}
              onClick={() => onNavigate(n.id)}
              aria-current={view === n.id ? 'page' : undefined}
              className={`min-h-11 rounded-full px-4 text-sm font-semibold transition-colors ${
                view === n.id ? 'bg-white/12 text-white' : 'text-[var(--subtle)] hover:text-white'
              }`}
            >
              {n.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2">
        <Toggles className="hidden items-center gap-2 sm:flex" />
        <ConnectKitButton.Custom>
          {({ isConnected, show, address, isConnecting }) => (
            <button onClick={show} className="btn-primary flex min-h-11 items-center gap-2 rounded-full px-4 text-sm">
              <Wallet size={16} />
              {isConnecting ? 'Connecting...' : isConnected && address ? <span className="mono">{shortAddress(address)}</span> : 'Connect Wallet'}
            </button>
          )}
        </ConnectKitButton.Custom>
        </div>
      </div>

      <nav className="flex gap-1 overflow-x-auto px-3 pb-2 lg:hidden" aria-label="Main mobile">
        {NAV.map((n) => (
          <button
            key={n.id}
            onClick={() => onNavigate(n.id)}
            aria-current={view === n.id ? 'page' : undefined}
            className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${
              view === n.id ? 'bg-white/12 text-white' : 'text-[var(--subtle)]'
            }`}
          >
            {n.label}
          </button>
        ))}
        <Toggles className="ml-auto flex items-center gap-2 sm:hidden" />
      </nav>
    </header>
  )
}
