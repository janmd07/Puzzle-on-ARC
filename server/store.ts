/** Small durable JSON store. Writes go to a temp file first, then rename, so a crash never leaves half a file. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function loadJson<T>(file: string, fallback: T): T {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    console.warn(`Could not read ${file}; starting empty.`)
    return fallback
  }
}

export function saveJson(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, JSON.stringify(data))
  renameSync(tmp, file)
}

/** Coalesces bursts of writes into one. */
export function debouncedSaver(file: string, getData: () => unknown, delayMs = 500): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  return () => {
    timer ??= setTimeout(() => {
      timer = undefined
      try {
        saveJson(file, getData())
      } catch (e) {
        console.warn(`Could not save ${file}`, e)
      }
    }, delayMs)
  }
}

export interface PlayerRecord {
  /** Games the server replayed and accepted. */
  verifiedGames: number
  bestChain: number
  /** Most distinct token kinds cleared in a single game. */
  bestKindCount: number
  everMatched: boolean
  everCombo: boolean
}

export const emptyPlayer = (): PlayerRecord => ({ verifiedGames: 0, bestChain: 0, bestKindCount: 0, everMatched: false, everCombo: false })
