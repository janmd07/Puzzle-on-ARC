import { useMemo } from 'react'
import { NetworkArc } from '@web3icons/react'

/**
 * Cinematic Arc backdrop. Decorative only: it sits behind everything and never takes input.
 * Every moving part animates transform or opacity only. `calm` dials it down for game and data pages.
 */
export function Background({ calm = false }: { calm?: boolean }) {
  const particles = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => ({
        left: (i * 37 + 11) % 100,
        size: 2 + ((i * 7) % 4),
        duration: 18 + ((i * 5) % 16),
        delay: -((i * 3) % 24),
        extra: i >= 12,
      })),
    [],
  )
  const dust = useMemo(
    () =>
      Array.from({ length: 8 }, (_, i) => ({
        left: (i * 53 + 7) % 96,
        size: 10 + ((i * 9) % 16),
        duration: 34 + ((i * 11) % 26),
        delay: -((i * 7) % 40),
        extra: i >= 3,
      })),
    [],
  )

  return (
    <div aria-hidden="true" className={`pointer-events-none fixed inset-0 -z-10 overflow-hidden ${calm ? 'bg-calm' : ''}`}>
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(1200px 700px at 78% -10%, rgba(37,99,235,0.26), transparent 60%), radial-gradient(900px 600px at 5% 105%, rgba(30,64,175,0.28), transparent 60%), linear-gradient(180deg,#0b1830 0%,#09142a 55%,#060e1d 100%)',
        }}
      />
      <div className="aurora aurora-a" />
      <div className="aurora aurora-b" />
      <div className="aurora aurora-c" />
      <div className="beam beam-a" />
      <div className="beam beam-b" />
      <div className="floor">
        <div className="floor-plane">
          <div className="floor-grid" />
        </div>
      </div>
      <div
        className="absolute inset-0 opacity-[0.05]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(172,198,233,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(172,198,233,0.6) 1px, transparent 1px)',
          backgroundSize: '56px 56px',
          maskImage: 'radial-gradient(ellipse at center, black 25%, transparent 72%)',
          WebkitMaskImage: 'radial-gradient(ellipse at center, black 25%, transparent 72%)',
        }}
      />
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-[0.05]">
        <NetworkArc variant="mono" color="#acc6e9" size="min(110vw, 980px)" />
      </div>
      {dust.map((d, i) => (
        <span
          key={`d${i}`}
          className={`dust ${d.extra ? 'dust-extra' : ''}`}
          style={{ left: `${d.left}%`, width: d.size, height: d.size, animationDuration: `${d.duration}s`, animationDelay: `${d.delay}s` }}
        />
      ))}
      {particles.map((p, i) => (
        <span
          key={i}
          className={`particle ${p.extra ? 'particle-extra' : ''}`}
          style={{ left: `${p.left}%`, width: p.size, height: p.size, animationDuration: `${p.duration}s`, animationDelay: `${p.delay}s` }}
        />
      ))}
    </div>
  )
}
