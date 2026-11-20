import { useRef } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { COLS, ROWS, colOf, rowOf, type Tile } from '@/game/engine'
import { TileFace } from './TileArt'
import type { Burst } from '@/hooks/useGame'

export interface Popup {
  id: number
  text: string
  cell: number
  big: boolean
}

interface Props {
  board: Tile[]
  selected: number | null
  clearing: ReadonlySet<number>
  popups: Popup[]
  bursts: Burst[]
  animations: boolean
  locked: boolean
  onTap: (cell: number) => void
  onSwipe: (cell: number, dRow: number, dCol: number) => void
}

const PARTICLE_ANGLES = [0, 1, 2, 3, 4, 5].map((i) => (i / 6) * Math.PI * 2)

export function Board({ board, selected, clearing, popups, bursts, animations, locked, onTap, onSwipe }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ cell: number; x: number; y: number; done: boolean } | null>(null)

  const cellFromEvent = (e: React.PointerEvent): number | null => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return null
    const c = Math.floor(((e.clientX - rect.left) / rect.width) * COLS)
    const r = Math.floor(((e.clientY - rect.top) / rect.height) * ROWS)
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return null
    return r * COLS + c
  }

  const down = (e: React.PointerEvent) => {
    if (locked) return
    const cell = cellFromEvent(e)
    if (cell === null) return
    ref.current?.setPointerCapture(e.pointerId)
    drag.current = { cell, x: e.clientX, y: e.clientY, done: false }
  }

  const move = (e: React.PointerEvent) => {
    const d = drag.current
    const rect = ref.current?.getBoundingClientRect()
    if (!d || d.done || !rect) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    const threshold = (rect.width / COLS) * 0.35
    if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return
    d.done = true
    if (Math.abs(dx) > Math.abs(dy)) onSwipe(d.cell, 0, dx > 0 ? 1 : -1)
    else onSwipe(d.cell, dy > 0 ? 1 : -1, 0)
  }

  const up = () => {
    const d = drag.current
    drag.current = null
    if (d && !d.done) onTap(d.cell)
  }

  return (
    <div
      ref={ref}
      role="grid"
      aria-label="Puzzle board"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
      className="glass relative aspect-square w-full touch-none select-none overflow-hidden rounded-3xl p-1.5 sm:p-2"
      style={{ background: 'rgba(8,17,31,0.55)' }}
    >
      <div className="relative h-full w-full">
        <AnimatePresence initial>
          {board.map((tile, i) => {
            const isClearing = clearing.has(i)
            return (
              <motion.div
                key={tile.id}
                className="absolute left-0 top-0 p-[2.5px] sm:p-[3px]"
                style={{ width: `${100 / COLS}%`, height: `${100 / ROWS}%`, zIndex: selected === i ? 3 : 1 }}
                initial={{ x: `${colOf(i) * 100}%`, y: `${(rowOf(i) - ROWS) * 100}%`, opacity: 0, scale: 1 }}
                animate={{
                  x: `${colOf(i) * 100}%`,
                  y: `${rowOf(i) * 100}%`,
                  opacity: isClearing ? 0.85 : 1,
                  scale: isClearing ? 1.14 : selected === i ? 1.07 : 1,
                  filter: isClearing ? 'brightness(1.7) drop-shadow(0 0 10px rgba(172,198,233,0.95))' : 'brightness(1) drop-shadow(0 0 0 rgba(172,198,233,0))',
                }}
                exit={{ scale: 0, opacity: 0, transition: { duration: animations ? 0.18 : 0 } }}
                transition={animations ? { type: 'spring', stiffness: 420, damping: 32, mass: 0.7 } : { duration: 0 }}
              >
                <TileFace kind={tile.kind} special={tile.special} selected={selected === i} />
              </motion.div>
            )
          })}
        </AnimatePresence>

        {animations &&
          bursts.flatMap((b) =>
            b.cells.map((cell) => (
              <div
                key={`${b.id}-${cell}`}
                aria-hidden="true"
                className="pointer-events-none absolute z-[5]"
                style={{ left: `${(colOf(cell) + 0.5) * (100 / COLS)}%`, top: `${(rowOf(cell) + 0.5) * (100 / ROWS)}%` }}
              >
                {PARTICLE_ANGLES.map((a, k) => (
                  <motion.span
                    key={k}
                    className="absolute -ml-[3px] -mt-[3px] h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                    initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
                    animate={{ x: Math.cos(a) * 26, y: Math.sin(a) * 26, opacity: 0, scale: 0.2 }}
                    transition={{ duration: 0.55, ease: 'easeOut' }}
                  />
                ))}
              </div>
            )),
          )}

        <AnimatePresence>
          {popups.map((p) => (
            <motion.div
              key={p.id}
              className={`display pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap font-bold tabular-nums text-white ${p.big ? 'text-2xl' : 'text-lg'}`}
              style={{
                left: `${(colOf(p.cell) + 0.5) * (100 / COLS)}%`,
                top: `${rowOf(p.cell) * (100 / ROWS)}%`,
                textShadow: '0 2px 8px rgba(0,0,0,0.8)',
              }}
              initial={{ opacity: 0, y: 8, scale: 0.7 }}
              animate={{ opacity: 1, y: -22, scale: 1 }}
              exit={{ opacity: 0, y: -44 }}
              transition={{ duration: animations ? 0.5 : 0 }}
            >
              {p.text}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  )
}
