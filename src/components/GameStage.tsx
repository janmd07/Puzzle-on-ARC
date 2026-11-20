import { useEffect } from 'react'
import { useAccount } from 'wagmi'
import { AnimatePresence, motion } from 'framer-motion'
import { Board } from './Board'
import { Hud } from './Hud'
import { SidePanel } from './SidePanel'
import { ResultsScreen } from './results/ResultsScreen'
import { usePersonalBest } from '@/hooks/useScoreboard'
import { GAME_MODE } from '@/game/modes'
import { useSettings } from '@/lib/settings'
import type { useGame } from '@/hooks/useGame'
import type { View } from './Header'

type Game = ReturnType<typeof useGame>

/** The board, HUD, side panel and results for the game in progress. */
export function GameStage({ g, onNavigate }: { g: Game; onNavigate: (v: View) => void }) {
  const { address } = useAccount()
  const { animations } = useSettings()
  const { best } = usePersonalBest(address, g.session?.mode)
  const { game, session, mode } = g
  const finished = g.phase === 'finished'

  // Scroll the results into view on small screens when the game ends.
  useEffect(() => {
    if (finished) document.getElementById('results')?.scrollIntoView({ behavior: animations ? 'smooth' : 'auto', block: 'start' })
  }, [finished, animations])

  if (!game || !session || !mode) return null

  const progress =
    session.maxMoves > 0 ? game.movesUsed / session.maxMoves : session.durationMs > 0 ? 1 - g.timeLeftMs / session.durationMs : 0

  const playAgain = () => {
    if (session.mode !== GAME_MODE.DAILY && address) void g.start(session.mode, address)
    else g.reset()
  }

  return (
    <div className="mx-auto grid max-w-6xl gap-5 px-4 pb-16 pt-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:pt-8">
      <div className="mx-auto w-full max-w-[560px] space-y-3 lg:max-w-none">
        <p className="display text-sm font-bold tracking-[0.08em] text-[var(--subtle)]">
          Puzzle on <span className="text-[var(--accent)]">ARC</span> <span className="font-medium">- {mode.name}</span>
        </p>
        <Hud
          score={game.score}
          movesLeft={g.movesLeft}
          timeLeftMs={session.durationMs > 0 ? g.timeLeftMs : null}
          combo10={g.combo10}
          personalBest={best}
          progress={progress}
        />
        <div className="relative mx-auto w-full max-w-[560px]">
          <div className={finished ? 'opacity-60 saturate-50 transition' : 'transition'}>
            <Board
              key={g.runKey}
              board={g.board}
              selected={g.selected}
              clearing={g.clearing}
              popups={g.popups}
              bursts={g.bursts}
              animations={animations}
              locked={g.busy || g.phase !== 'playing'}
              onTap={g.tap}
              onSwipe={g.swipe}
            />
          </div>
          <AnimatePresence>
            {g.banner && (
              <motion.div
                key={g.banner.id}
                initial={animations ? { opacity: 0, scale: 0.7, y: 10 } : false}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: animations ? 0.25 : 0 } }}
                className="display pointer-events-none absolute inset-x-0 top-3 z-20 text-center text-3xl font-bold text-white sm:text-4xl"
                style={{ textShadow: '0 0 18px rgba(96,165,250,0.95), 0 2px 8px rgba(0,0,0,0.8)' }}
                role="status"
              >
                {g.banner.text}
              </motion.div>
            )}
          </AnimatePresence>
          {g.notice && (
            <div className="glass absolute inset-x-6 top-1/2 z-20 -translate-y-1/2 rounded-2xl px-4 py-3 text-center text-sm font-semibold" role="status">
              {g.notice}
            </div>
          )}
        </div>
        {finished && (
          <div id="results" className="mx-auto w-full max-w-[560px] scroll-mt-20">
            <ResultsScreen
              game={game}
              mode={mode}
              session={session}
              validation={g.validation}
              validationError={g.validationError}
              authorization={g.authorization}
              verifiedScore={g.verifiedScore}
              onRetryValidation={() => void g.retryValidation()}
              onPlayAgain={playAgain}
              onNavigate={onNavigate}
            />
          </div>
        )}
      </div>
      <SidePanel mode={mode} sessionId={session.sessionId} personalBest={best} onQuit={finished ? undefined : g.reset} />
    </div>
  )
}
