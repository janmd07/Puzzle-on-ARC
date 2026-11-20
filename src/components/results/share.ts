/** Builds the text people share. Onchain claims appear only when a confirmed transaction hash is supplied. */
export interface ShareInput {
  score: number
  modeName: string
  player: string
  /** Pass only after the receipt shows success. */
  confirmedTxHash?: string
  explorerTxUrl?: string
}

const short = (a: string) => `${a.slice(0, 6)}...${a.slice(-4)}`

export function buildShareText(i: ShareInput): string {
  const lines = [`I scored ${i.score.toLocaleString()} in ${i.modeName} on Puzzle on ARC.`, `Wallet ${short(i.player)}`]
  if (i.confirmedTxHash && i.explorerTxUrl) {
    lines.push(`Recorded onchain on Arc: ${short(i.confirmedTxHash)}`, i.explorerTxUrl)
  }
  lines.push('Match. Play. Score. Go Onchain.')
  return lines.join('\n')
}

/** X intent URL. Text is capped well under the post limit. */
export function buildXIntent(text: string, appUrl?: string): string {
  const p = new URLSearchParams({ text })
  if (appUrl) p.set('url', appUrl)
  return `https://x.com/intent/post?${p.toString()}`
}
