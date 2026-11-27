import { useCallback, useEffect, useRef, useState } from 'react'
import { applyMove, areAdjacent, COLS, ROWS, CELLS, createGame, type GameState, type Tile } from '@/game/engine'
import { GAME_MODE, MODES, type GameMode } from '@/game/modes'
import type { MoveRecord } from '@/game/replay'
import { startSession, submitMoves, type Authorization, type SessionInfo } from '@/lib/api'
import type { Popup } from '@/components/Board'
import type { SoundName } from '@/lib/sound'

export type Phase = 'idle' | 'starting' | 'playing' | 'finished'
export type Validation = 'idle' | 'validating' | 'authorized' | 'rejected'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const EMPTY: ReadonlySet<number> = new Set()

export interface GameFx {
  play: (name: SoundName, level?: number) => void
  animations: boolean
}

export interface Burst {
  id: number
  cells: number[]
}
export interface Banner {
  id: number
  text: string
}

export function useGame(fx: GameFx) {
  const fxRef = useRef(fx)
  useEffect(() => {
    fxRef.current = fx
  })
  const [phase, setPhase] = useState<Phase>('idle')
  const [session, setSession] = useState<SessionInfo | null>(null)
  const [game, setGame] = useState<GameState | null>(null)
  const [board, setBoard] = useState<Tile[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [clearing, setClearing] = useState<ReadonlySet<number>>(EMPTY)
  const [popups, setPopups] = useState<Popup[]>([])
  const [busy, setBusy] = useState(false)
  const [timeLeftMs, setTimeLeftMs] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [combo10, setCombo10] = useState(10)
  const [startError, setStartError] = useState<string | null>(null)
  const [validation, setValidation] = useState<Validation>('idle')
  const [validationError, setValidationError] = useState<string | null>(null)
  const [authorization, setAuthorization] = useState<Authorization | null>(null)
  const [verifiedScore, setVerifiedScore] = useState<number | null>(null)
  const [runKey, setRunKey] = useState(0)
  const [bursts, setBursts] = useState<Burst[]>([])
  const [banner, setBanner] = useState<Banner | null>(null)

  const gameRef = useRef<GameState | null>(null)
  const sessionRef = useRef<SessionInfo | null>(null)
  const boardRef = useRef<Tile[]>([])
  const movesRef = useRef<MoveRecord[]>([])
  const startPerf = useRef(0)
  const busyRef = useRef(false)
  const runId = useRef(0)
  const popupId = useRef(0)
  const finishing = useRef(false)

  const setBoardBoth = (b: Tile[]) => {
    boardRef.current = b
    setBoard(b)
  }

  const addPopup = (text: string, cell: number, big: boolean) => {
    const id = ++popupId.current
    setPopups((p) => [...p, { id, text, cell, big }])
    setTimeout(() => setPopups((p) => p.filter((x) => x.id !== id)), 900)
  }

  const addBurst = (cells: number[]) => {
    if (!fxRef.current.animations || cells.length === 0) return
    const id = ++popupId.current
    setBursts((b) => [...b, { id, cells }])
    setTimeout(() => setBursts((b) => b.filter((x) => x.id !== id)), 800)
  }

  const showBanner = (text: string) => {
    const id = ++popupId.current
    setBanner({ id, text })
    setTimeout(() => setBanner((b) => (b?.id === id ? null : b)), 1300)
  }

  /** Validates the finished game, or fetches a fresh approval for an already verified one. Returns the approval. */
  const submit = useCallback(async (): Promise<Authorization | null> => {
    const s = sessionRef.current
    if (!s) return null
    setValidation((v) => (v === 'authorized' ? v : 'validating'))
    setValidationError(null)
    try {
      const out = await submitMoves(s.sessionId, movesRef.current)
      setAuthorization(out.authorization)
      setVerifiedScore(out.score)
      setValidation('authorized')
      return out.authorization
    } catch (e) {
      setValidationError(e instanceof Error ? e.message : 'Validation failed.')
      setValidation((v) => (v === 'authorized' ? v : 'rejected'))
      return null
    }
  }, [])

  const finish = useCallback(() => {
    if (finishing.current) return
    finishing.current = true
    fxRef.current.play('gameover')
    setPhase('finished')
    setSelected(null)
    void submit()
  }, [submit])

  const start = useCallback(
    async (mode: GameMode, address: string, signDaily?: (dayId: number) => Promise<string>, dayIdHint?: number) => {
      const id = ++runId.current
      setPhase('starting')
      setStartError(null)
      try {
        let signature: string | undefined
        if (mode === GAME_MODE.DAILY) {
          if (!signDaily || dayIdHint === undefined) throw new Error('Daily Challenge needs a wallet signature.')
          signature = await signDaily(dayIdHint)
        }
        const info = await startSession(address, mode, signature)
        if (id !== runId.current) return
        const g = createGame(info.seed)
        gameRef.current = g
        sessionRef.current = info
        movesRef.current = []
        busyRef.current = false
        finishing.current = false
        startPerf.current = performance.now()
        setSession(info)
        setGame(g)
        setBoardBoth(g.board)
        setSelected(null)
        setClearing(EMPTY)
        setPopups([])
        setBursts([])
        setBanner(null)
        setNotice(null)
        setCombo10(10)
        setBusy(false)
        setTimeLeftMs(info.durationMs)
        setValidation('idle')
        setValidationError(null)
        setAuthorization(null)
        setVerifiedScore(null)
        setRunKey((k) => k + 1)
        setPhase('playing')
      } catch (e) {
        if (id !== runId.current) return
        const m = e instanceof Error ? e.message : ''
        setStartError(/reject|denied/i.test(m) ? 'Signature cancelled in your wallet.' : m || 'Could not start the game.')
        setPhase('idle')
      }
    },
    [],
  )

  const reset = useCallback(() => {
    runId.current++
    busyRef.current = false
    finishing.current = false
    setPhase('idle')
    setSession(null)
    setGame(null)
    setBoard([])
    setBusy(false)
    setStartError(null)
  }, [])

  const playMove = useCallback(
    async (a: number, b: number) => {
      const current = gameRef.current
      const s = sessionRef.current
      if (!current || !s || busyRef.current) return
      const id = runId.current
      busyRef.current = true
      setBusy(true)
      setSelected(null)
      const res = applyMove(current, a, b)

      if (!res.valid) {
        const before = boardRef.current
        const swapped = before.slice()
        swapped[a] = before[b]
        swapped[b] = before[a]
        fxRef.current.play('error')
        setBoardBoth(swapped)
        await sleep(150)
        if (id !== runId.current) return
        setBoardBoth(before)
        await sleep(170)
        busyRef.current = false
        setBusy(false)
        return
      }

      movesRef.current.push({ a, b, t: Math.round(performance.now() - startPerf.current) })
      fxRef.current.play('swap')
      setBoardBoth(res.swapped as Tile[])
      await sleep(170)
      for (const step of res.steps) {
        if (id !== runId.current) return
        setClearing(new Set(step.cleared))
        setCombo10(step.mult10)
        addBurst(step.cleared)
        if (step.activated.length > 0) fxRef.current.play('special')
        fxRef.current.play(step.level > 0 ? 'combo' : 'match', step.level)
        if (step.level > 0) showBanner(`Chain x${step.level + 1}!`)
        else if (step.activated.length > 1) showBanner(step.label)
        const at = step.cleared[Math.floor(step.cleared.length / 2)] ?? a
        addPopup(step.level > 0 || step.activated.length > 0 ? `${step.label}  +${step.points}` : `+${step.points}`, at, step.level > 0 || step.points >= 100)
        await sleep(230)
        setClearing(EMPTY)
        setBoardBoth(step.after)
        await sleep(360)
      }
      if (res.shuffled) {
        setNotice('No moves left. Shuffling the board.')
        await sleep(500)
        setBoardBoth(res.shuffled)
        await sleep(450)
        setNotice(null)
      }
      if (id !== runId.current) return
      gameRef.current = res.state
      setGame(res.state)
      setCombo10(10)
      busyRef.current = false
      setBusy(false)
      if (s.maxMoves > 0 && res.state.movesUsed >= s.maxMoves) finish()
    },
    [finish],
  )

  const tap = useCallback(
    (cell: number) => {
      if (phase !== 'playing' || busyRef.current) return
      if (selected === null) {
        fxRef.current.play('select')
        setSelected(cell)
      } else if (selected === cell) setSelected(null)
      else if (areAdjacent(selected, cell)) void playMove(selected, cell)
      else {
        fxRef.current.play('select')
        setSelected(cell)
      }
    },
    [phase, selected, playMove],
  )

  const swipe = useCallback(
    (cell: number, dRow: number, dCol: number) => {
      if (phase !== 'playing' || busyRef.current) return
      const r = Math.floor(cell / COLS) + dRow
      const c = (cell % COLS) + dCol
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return
      void playMove(cell, r * COLS + c)
    },
    [phase, playMove],
  )

  // Time Attack clock
  useEffect(() => {
    if (phase !== 'playing' || !session || session.durationMs === 0) return
    const timer = setInterval(() => {
      const left = Math.max(0, session.durationMs - (performance.now() - startPerf.current))
      setTimeLeftMs(left)
      if (left <= 0 && !busyRef.current) finish()
    }, 100)
    return () => clearInterval(timer)
  }, [phase, session, finish])

  // If the clock ran out during a cascade, finish once the board settles.
  useEffect(() => {
    if (phase === 'playing' && session && session.durationMs > 0 && timeLeftMs <= 0 && !busy) finish()
  }, [phase, session, timeLeftMs, busy, finish])

  const mode = session ? MODES[session.mode] : null
  return {
    phase,
    session,
    mode,
    game,
    board,
    selected,
    clearing,
    popups,
    bursts,
    banner,
    busy,
    timeLeftMs,
    notice,
    combo10,
    startError,
    validation,
    validationError,
    authorization,
    verifiedScore,
    runKey,
    movesLeft: session && session.maxMoves > 0 ? Math.max(0, session.maxMoves - (game?.movesUsed ?? 0)) : null,
    cells: CELLS,
    start,
    reset,
    tap,
    swipe,
    retryValidation: submit,
  }
}
