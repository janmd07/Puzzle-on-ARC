import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { setSoundEnabled } from './sound'

interface Settings {
  sound: boolean
  animations: boolean
  toggleSound: () => void
  toggleAnimations: () => void
}

const KEY = 'poa:settings'

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

function load(): { sound: boolean; animations: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { sound?: boolean; animations?: boolean } | null
    return {
      sound: saved?.sound ?? true,
      // An explicit choice wins; otherwise respect the OS reduced-motion setting.
      animations: saved?.animations ?? !prefersReducedMotion(),
    }
  } catch {
    return { sound: true, animations: !prefersReducedMotion() }
  }
}

const Ctx = createContext<Settings | null>(null)

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState(load)

  useEffect(() => {
    setSoundEnabled(state.sound)
    document.documentElement.dataset.motion = state.animations ? 'on' : 'off'
    try {
      localStorage.setItem(KEY, JSON.stringify(state))
    } catch {
      // storage unavailable: settings last for this session only
    }
  }, [state])

  const toggleSound = useCallback(() => setState((s) => ({ ...s, sound: !s.sound })), [])
  const toggleAnimations = useCallback(() => setState((s) => ({ ...s, animations: !s.animations })), [])
  const value = useMemo(() => ({ ...state, toggleSound, toggleAnimations }), [state, toggleSound, toggleAnimations])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSettings(): Settings {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSettings must be used inside SettingsProvider')
  return v
}
