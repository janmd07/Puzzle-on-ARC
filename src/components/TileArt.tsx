import { useState } from 'react'
import { TokenBTC, TokenETH, TokenEURC, TokenUSDC, NetworkArc } from '@web3icons/react'
import { Bomb, MoveHorizontal, MoveVertical, Sparkles, type LucideIcon } from 'lucide-react'
import { SPECIAL, type Special } from '@/game/engine'

export interface KindMeta {
  name: string
  /** Tile surface gradient. */
  surface: string
  edge: string
  note?: string
}

/** Kind index order is part of the game seed contract. Do not reorder. */
export const KIND_META: KindMeta[] = [
  { name: 'USDC', surface: 'linear-gradient(145deg,#3d86d9,#1a5aa8)', edge: '#8cc0ff' },
  { name: 'EURC', surface: 'linear-gradient(145deg,#2f56c7,#1a2f86)', edge: '#8fa8ff' },
  {
    name: 'cirBTC',
    surface: 'linear-gradient(145deg,#f5a33a,#c2620f)',
    edge: '#ffd08a',
    note: 'Placeholder mark. Not the official cirBTC logo.',
  },
  { name: 'ETH', surface: 'linear-gradient(145deg,#59607f,#2c3047)', edge: '#c1c8f0' },
  {
    name: 'Circle',
    surface: 'linear-gradient(145deg,#e9f1fb,#a9c2e3)',
    edge: '#ffffff',
    note: 'Placeholder mark. Not the official Circle logo.',
  },
  { name: 'Arc', surface: 'linear-gradient(145deg,#f4f1ff,#bdb8ee)', edge: '#ffffff' },
]

/**
 * Official artwork lives in public/logos/. Until a file is there, the marked placeholder shows instead.
 * cirBTC: public/logos/cirbtc.png   Circle: public/logos/circle.png
 */
function OfficialLogo({ src, label, fallback }: { src: string; label: string; fallback: React.ReactNode }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <>{fallback}</>
  return <img src={src} alt={label} draggable={false} onError={() => setFailed(true)} className="h-full w-full select-none object-contain" />
}

function CirclePlaceholder() {
  return (
    <svg viewBox="0 0 48 48" width="100%" height="100%" aria-hidden="true">
      <circle cx="19" cy="24" r="12" fill="none" stroke="#1a5aa8" strokeWidth="5" />
      <circle cx="29" cy="24" r="12" fill="none" stroke="#2d7be0" strokeWidth="5" opacity="0.85" />
    </svg>
  )
}

function CirBtcPlaceholder() {
  return (
    <div className="relative h-full w-full">
      <TokenBTC variant="branded" size="100%" />
      <span className="absolute -bottom-1 -right-1 rounded-full bg-[#0d1b2f] px-1 text-[9px] font-bold leading-4 text-white ring-1 ring-white/50">
        cir
      </span>
    </div>
  )
}

function KindIcon({ kind }: { kind: number }) {
  switch (kind) {
    case 0:
      return <TokenUSDC variant="branded" size="100%" />
    case 1:
      return <TokenEURC variant="branded" size="100%" />
    case 2:
      return <OfficialLogo src="/logos/cirbtc.png" label="cirBTC" fallback={<CirBtcPlaceholder />} />
    case 3:
      return <TokenETH variant="branded" size="100%" />
    case 4:
      return <OfficialLogo src="/logos/circle.png" label="Circle" fallback={<CirclePlaceholder />} />
    default:
      return <NetworkArc variant="branded" size="100%" />
  }
}

const SPECIAL_ICON: Record<number, LucideIcon> = {
  [SPECIAL.ROW]: MoveHorizontal,
  [SPECIAL.COL]: MoveVertical,
  [SPECIAL.BOMB]: Sparkles,
  [SPECIAL.BLAST]: Bomb,
}

export const SPECIAL_NAME: Record<number, string> = {
  [SPECIAL.ROW]: 'Row clear',
  [SPECIAL.COL]: 'Column clear',
  [SPECIAL.BOMB]: 'Color bomb',
  [SPECIAL.BLAST]: 'Blast',
}

export function TileFace({ kind, special, selected }: { kind: number; special: Special; selected?: boolean }) {
  const meta = KIND_META[kind]
  const Badge = SPECIAL_ICON[special]
  return (
    <div
      role="img"
      aria-label={special ? `${meta.name} ${SPECIAL_NAME[special]}` : meta.name}
      className={`relative h-full w-full rounded-[22%] ${special ? 'special-ring' : ''}`}
      style={{
        background: meta.surface,
        border: `2px solid ${selected ? '#ffffff' : meta.edge}55`,
        boxShadow: selected
          ? '0 0 0 3px rgba(255,255,255,0.9), 0 8px 18px rgba(0,0,0,0.45)'
          : 'inset 0 2px 0 rgba(255,255,255,0.25), 0 4px 10px rgba(0,0,0,0.35)',
      }}
    >
      <div className="absolute inset-[18%]">
        <KindIcon kind={kind} />
      </div>
      {Badge && (
        <div className="absolute -right-1 -top-1 flex h-[38%] w-[38%] items-center justify-center rounded-full bg-white text-[#0d1b2f] shadow-md">
          <Badge size="70%" strokeWidth={2.6} />
        </div>
      )}
    </div>
  )
}
