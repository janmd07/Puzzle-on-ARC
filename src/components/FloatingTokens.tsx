import { useEffect, useMemo, useRef } from 'react'
import { useSettings } from '@/lib/settings'
import { TokenCoin } from './TileArt'

/**
 * Home page only: the six game tokens drifting through the background in three depth layers.
 * Motion is pure CSS (compositor transforms with per-token keyframes, so no two paths repeat alike).
 * React renders it once and never again; the optional pointer parallax writes two CSS variables
 * through requestAnimationFrame. The layer ignores all input, so it cannot block anything.
 */
type Layer = 'fg' | 'mid' | 'bg'

interface Floater {
  kind: number // 0 USDC, 1 EURC, 2 cirBTC, 3 ETH, 4 Circle, 5 Arc
  layer: Layer
  left: number
  top: number
  mobile?: boolean
}

const GLOW = ['#4da3ff', '#6b86ff', '#ffa23a', '#9aa4ff', '#5ee7d0', '#b9a7ff']

const LAYER: Record<Layer, { size: [number, number]; opacity: number; blur: number; depth: number; dur: [number, number]; vw: number; vh: number }> = {
  fg: { size: [76, 96], opacity: 0.8, blur: 0, depth: 26, dur: [46, 62], vw: 13, vh: 11 },
  mid: { size: [50, 64], opacity: 0.55, blur: 0.6, depth: 15, dur: [60, 82], vw: 10, vh: 9 },
  bg: { size: [30, 42], opacity: 0.3, blur: 1.6, depth: 7, dur: [84, 112], vw: 7, vh: 6 },
}

const FLOATERS: Floater[] = [
  { kind: 0, layer: 'fg', left: 5, top: 15, mobile: true },
  { kind: 4, layer: 'fg', left: 86, top: 21, mobile: true },
  { kind: 5, layer: 'fg', left: 81, top: 71, mobile: true },
  { kind: 3, layer: 'fg', left: 8, top: 66, mobile: true },
  { kind: 2, layer: 'fg', left: 60, top: 84, mobile: true },
  { kind: 1, layer: 'mid', left: 27, top: 9, mobile: true },
  { kind: 0, layer: 'mid', left: 69, top: 9 },
  { kind: 3, layer: 'mid', left: 92, top: 47 },
  { kind: 4, layer: 'mid', left: 2, top: 41 },
  { kind: 5, layer: 'mid', left: 34, top: 77, mobile: true },
  { kind: 2, layer: 'bg', left: 21, top: 35 },
  { kind: 1, layer: 'bg', left: 76, top: 45 },
  { kind: 3, layer: 'bg', left: 51, top: 19 },
  { kind: 0, layer: 'bg', left: 41, top: 60 },
]

/** Small deterministic generator so the motion is organic but identical on every render. */
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

function build() {
  const frames: string[] = []
  const items = FLOATERS.map((f, i) => {
    const L = LAYER[f.layer]
    const r = rng(7919 * (i + 3))
    const pick = (a: number, b: number) => a + (b - a) * r()
    const sign = () => (r() < 0.5 ? -1 : 1)
    const wp = () =>
      `translate3d(${(sign() * pick(0.35, 1) * L.vw).toFixed(1)}vw, ${(sign() * pick(0.3, 1) * L.vh).toFixed(1)}vh, ${Math.round(sign() * pick(0, 90))}px) ` +
      `rotateX(${Math.round(sign() * pick(2, 16))}deg) rotateY(${Math.round(sign() * pick(8, 38))}deg) rotateZ(${Math.round(sign() * pick(1, 12))}deg)`
    const start = `translate3d(0,0,0) rotateX(${Math.round(sign() * pick(2, 10))}deg) rotateY(${Math.round(sign() * pick(6, 24))}deg) rotateZ(${Math.round(sign() * pick(0, 8))}deg)`
    // Five waypoints with uneven spacing, so the path never settles into an obvious loop.
    frames.push(
      `@keyframes tk${i}{0%,100%{transform:${start}}18%{transform:${wp()}}41%{transform:${wp()}}67%{transform:${wp()}}84%{transform:${wp()}}}`,
    )
    return {
      ...f,
      size: Math.round(pick(L.size[0], L.size[1])),
      dur: pick(L.dur[0], L.dur[1]),
      delay: -pick(0, 60),
      glowDelay: -pick(0, 14),
      glowDur: pick(11, 19),
    }
  })
  return { css: frames.join(''), items }
}

export function FloatingTokens() {
  const { animations } = useSettings()
  const ref = useRef<HTMLDivElement>(null)
  const { css, items } = useMemo(() => build(), [])

  // Optional pointer parallax: fine pointers only, never re-renders React.
  useEffect(() => {
    const el = ref.current
    if (!el || !animations || !window.matchMedia('(pointer: fine)').matches) return
    const st = { raf: 0, x: 0, y: 0 }
    const onMove = (e: PointerEvent) => {
      st.x = (e.clientX / window.innerWidth - 0.5) * 2
      st.y = (e.clientY / window.innerHeight - 0.5) * 2
      if (!st.raf) {
        st.raf = requestAnimationFrame(() => {
          st.raf = 0
          el.style.setProperty('--mx', st.x.toFixed(3))
          el.style.setProperty('--my', st.y.toFixed(3))
        })
      }
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    return () => {
      window.removeEventListener('pointermove', onMove)
      if (st.raf) cancelAnimationFrame(st.raf)
    }
  }, [animations])

  return (
    <div ref={ref} aria-hidden="true" data-testid="floating-tokens" className="floaters pointer-events-none fixed inset-0 -z-[5] overflow-hidden">
      <style>{css}</style>
      {items.map((it, i) => {
        const L = LAYER[it.layer]
        return (
          <div
            key={i}
            className={`floater ${it.mobile ? '' : 'hidden sm:block'}`}
            style={{ left: `${it.left}%`, top: `${it.top}%`, width: it.size, height: it.size, ['--d' as string]: L.depth }}
          >
            <div
              className="floater-drift"
              style={{
                opacity: L.opacity,
                filter: L.blur ? `blur(${L.blur}px)` : undefined,
                animation: `tk${i} ${it.dur.toFixed(1)}s ease-in-out ${it.delay.toFixed(1)}s infinite`,
              }}
            >
              <span
                className="floater-glow"
                style={{
                  background: `radial-gradient(closest-side, ${GLOW[it.kind]}, transparent 70%)`,
                  animationDuration: `${it.glowDur.toFixed(1)}s`,
                  animationDelay: `${it.glowDelay.toFixed(1)}s`,
                }}
              />
              <TokenCoin kind={it.kind} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
