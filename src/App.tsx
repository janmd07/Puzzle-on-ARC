import { useEffect, useRef, useState } from 'react'
import { useAccount, useSwitchChain } from 'wagmi'
import { AlertTriangle } from 'lucide-react'
import { Background } from '@/components/Background'
import { Header, type View } from '@/components/Header'
import { HomeView } from '@/components/HomeView'
import { PlayView } from '@/components/PlayView'
import { IndexedLeaderboard } from '@/components/leaderboard/IndexedLeaderboard'
import { ProfileView } from '@/components/profile/ProfileView'
import { SettingsProvider, useSettings } from '@/lib/settings'
import { playSound } from '@/lib/sound'
import { DailyView } from '@/components/DailyView'
import { HowToView } from '@/components/HowToView'
import { useGame } from '@/hooks/useGame'
import { getHealth } from '@/lib/api'
import { dayIdFor } from '@/game/modes'
import { ARC_CHAIN_ID, SCORE_CONTRACT } from '@/lib/contract'
import { requireChain } from '@/onchain-facts'

function NetworkBanner() {
  const { isConnected, chainId } = useAccount()
  const { switchChain, isPending, error } = useSwitchChain()
  if (!isConnected || chainId === ARC_CHAIN_ID) return null
  return (
    <div className="border-b border-[var(--danger)]/40 bg-[var(--danger)]/15 px-4 py-2.5 text-sm" role="alert">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <AlertTriangle size={16} /> Your wallet is on an unsupported network. Puzzle on ARC runs on {requireChain(ARC_CHAIN_ID).name}.
        </span>
        <button onClick={() => switchChain({ chainId: ARC_CHAIN_ID })} disabled={isPending} className="btn-primary min-h-11 rounded-full px-4 text-sm">
          {isPending ? 'Switching...' : error ? 'Try again' : `Switch to ${requireChain(ARC_CHAIN_ID).name}`}
        </button>
      </div>
    </div>
  )
}

function AppInner() {
  const [view, setView] = useState<View>('home')
  const [dayId, setDayId] = useState(() => dayIdFor(Date.now()))
  const [serverUp, setServerUp] = useState(true)
  const { animations } = useSettings()
  const g = useGame({ play: playSound, animations })
  const { isConnected } = useAccount()
  const wasConnected = useRef(isConnected)

  // A short chime when the wallet connects. It follows the player's own click, so it never autoplays.
  useEffect(() => {
    if (isConnected && !wasConnected.current) playSound('wallet')
    wasConnected.current = isConnected
  }, [isConnected])

  useEffect(() => {
    let alive = true
    void getHealth().then((h) => {
      if (!alive) return
      setServerUp(h !== null)
      if (h) setDayId(h.dayId)
    })
    return () => {
      alive = false
    }
  }, [])

  return (
    <div className="min-h-dvh">
      <Background calm={view !== 'home'} />
      <Header view={view} onNavigate={setView} />
      <NetworkBanner />
      {!SCORE_CONTRACT && (
        <p className="bg-[var(--danger)]/15 px-4 py-2 text-center text-sm">The score contract address is not configured (VITE_SCORE_CONTRACT_ADDRESS).</p>
      )}
      {!serverUp && (
        <p className="bg-[var(--danger)]/15 px-4 py-2 text-center text-sm">
          The score server is not reachable. You can browse, but starting a game needs it.</p>
      )}
      <main>
        {view === 'home' && <HomeView onNavigate={setView} />}
        {view === 'play' && <PlayView g={g} onNavigate={setView} />}
        {view === 'leaderboard' && <IndexedLeaderboard onNavigate={setView} />}
        {view === 'daily' && <DailyView g={g} dayId={dayId} onNavigate={setView} />}
        {view === 'profile' && <ProfileView />}
        {view === 'how' && <HowToView />}
      </main>
    </div>
  )
}

export default function App() {
  return (
    <SettingsProvider>
      <AppInner />
    </SettingsProvider>
  )
}
