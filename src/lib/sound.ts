/**
 * Tiny synthesized sound effects (Web Audio). No audio files, nothing autoplays:
 * the AudioContext is created on the first sound, which always follows a user action.
 */
export type SoundName = 'select' | 'swap' | 'match' | 'combo' | 'special' | 'gameover' | 'wallet' | 'confirmed' | 'error'

let ctx: AudioContext | null = null
let enabled = false

export function setSoundEnabled(on: boolean) {
  enabled = on
}

function context(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  ctx ??= new Ctor()
  if (ctx.state === 'suspended') void ctx.resume()
  return ctx
}

function tone(c: AudioContext, freq: number, start: number, dur: number, type: OscillatorType, gain: number, slideTo?: number) {
  const osc = c.createOscillator()
  const g = c.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, c.currentTime + start)
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, c.currentTime + start + dur)
  g.gain.setValueAtTime(0.0001, c.currentTime + start)
  g.gain.exponentialRampToValueAtTime(gain, c.currentTime + start + 0.015)
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur)
  osc.connect(g).connect(c.destination)
  osc.start(c.currentTime + start)
  osc.stop(c.currentTime + start + dur + 0.02)
}

const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5]

/** level: chain level for 'combo' and 'match' (higher is brighter). */
export function playSound(name: SoundName, level = 0) {
  if (!enabled) return
  const c = context()
  if (!c) return
  const n = Math.min(level, NOTES.length - 1)
  switch (name) {
    case 'select':
      tone(c, 660, 0, 0.08, 'sine', 0.08)
      break
    case 'swap':
      tone(c, 380, 0, 0.12, 'triangle', 0.09, 520)
      break
    case 'match':
      tone(c, NOTES[n], 0, 0.14, 'sine', 0.1)
      tone(c, NOTES[n] * 1.5, 0.07, 0.16, 'sine', 0.07)
      break
    case 'combo':
      for (let i = 0; i <= n; i++) tone(c, NOTES[i], i * 0.06, 0.16, 'triangle', 0.09)
      break
    case 'special':
      tone(c, 220, 0, 0.35, 'sawtooth', 0.07, 880)
      tone(c, 1320, 0.1, 0.25, 'sine', 0.06)
      break
    case 'gameover':
      ;[523.25, 440, 349.23, 261.63].forEach((f, i) => tone(c, f, i * 0.16, 0.3, 'triangle', 0.1))
      break
    case 'wallet':
      tone(c, 523.25, 0, 0.12, 'sine', 0.08)
      tone(c, 783.99, 0.1, 0.18, 'sine', 0.08)
      break
    case 'confirmed':
      ;[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, f, i * 0.09, 0.28, 'sine', 0.09))
      break
    case 'error':
      tone(c, 180, 0, 0.25, 'square', 0.05)
      break
  }
}
