import { useMemo } from 'react'
import { NetworkArc } from '@web3icons/react'

/** Fixed Arc-inspired backdrop. Decorative only: sits behind everything and never takes input. */
export function Background() {
  const particles = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => ({
        left: (i * 37 + 11) % 100,
        size: 3 + ((i * 7) % 5),
        duration: 16 + ((i * 5) % 14),
        delay: -((i * 3) % 20),
      })),
    [],
  )

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(1200px 700px at 78% -10%, rgba(37,99,235,0.28), transparent 60%), radial-gradient(900px 600px at 5% 105%, rgba(30,64,175,0.30), transparent 60%), linear-gradient(180deg,#0d1b2f 0%,#0a1627 60%,#08111f 100%)',
        }}
      />
      <div
        className="absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage:
            'linear-gradient(rgba(172,198,233,0.6) 1px, transparent 1px), linear-gradient(90deg, rgba(172,198,233,0.6) 1px, transparent 1px)',
          backgroundSize: '56px 56px',
          maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
          WebkitMaskImage: 'radial-gradient(ellipse at center, black 30%, transparent 75%)',
        }}
      />
      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 opacity-[0.055]">
        <NetworkArc variant="mono" color="#acc6e9" size="min(110vw, 980px)" />
      </div>
      {particles.map((p, i) => (
        <span
          key={i}
          className="particle"
          style={{
            left: `${p.left}%`,
            width: p.size,
            height: p.size,
            animationDuration: `${p.duration}s`,
            animationDelay: `${p.delay}s`,
          }}
        />
      ))}
    </div>
  )
}
