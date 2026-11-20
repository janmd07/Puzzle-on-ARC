import { MODE_LIST } from '@/game/modes'
import { SCORING } from '@/game/engine'
import { SPECIAL_NAME } from './TileArt'

const SCORE_ROWS: [string, string][] = [
  ['Match of 3', `${SCORING.match3}`],
  ['Match of 4', `${SCORING.match4}`],
  ['Match of 5 or more', `${SCORING.match5}`],
  ['Special tile fires', `+${SCORING.activation}`],
  ['Tile cleared by a special', `+${SCORING.perSpecialTile} each`],
  ['Two specials combined', `+${SCORING.comboLine} to +${SCORING.comboDoubleBomb}`],
  ['Chain reaction', 'x1.5, x2, x2.5 ... up to x5'],
]

const SPECIALS: [string, string][] = [
  ['Match 4', `${SPECIAL_NAME[1]} or ${SPECIAL_NAME[2].toLowerCase()}. A horizontal four clears a column. A vertical four clears a row.`],
  ['Match 5 in a line', `${SPECIAL_NAME[3]}. Swap it with any tile to clear every tile of that asset.`],
  ['L or T shape', `${SPECIAL_NAME[4]}. Clears the 3x3 area around it.`],
  ['Two specials swapped', 'A bigger combined effect and a combo bonus. Two color bombs clear the whole board.'],
]

export function HowToView() {
  return (
    <div className="mx-auto max-w-3xl space-y-8 px-4 pb-16 pt-10">
      <div>
        <h1 className="display text-4xl font-bold">How to play</h1>
        <p className="mt-2 text-pretty text-[var(--muted)]">
          Swap two neighbouring tiles, or drag one tile toward its neighbour. A swap only counts if it makes a match of 3 or more, or involves a special tile. Bad swaps bounce back and cost nothing.
        </p>
      </div>

      <section className="glass rounded-3xl p-5">
        <h2 className="display text-xl font-semibold">Special tiles</h2>
        <dl className="mt-3 space-y-3 text-sm">
          {SPECIALS.map(([k, v]) => (
            <div key={k}>
              <dt className="font-semibold">{k}</dt>
              <dd className="text-[var(--muted)]">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="glass rounded-3xl p-5">
        <h2 className="display text-xl font-semibold">Scoring</h2>
        <table className="mt-3 w-full text-sm">
          <tbody className="divide-y divide-white/10">
            {SCORE_ROWS.map(([k, v]) => (
              <tr key={k}>
                <td className="py-2 text-[var(--muted)]">{k}</td>
                <td className="py-2 text-right font-semibold tabular-nums">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="glass rounded-3xl p-5">
        <h2 className="display text-xl font-semibold">Modes</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {MODE_LIST.map((m) => (
            <li key={m.id}>
              <span className="font-semibold">{m.name}.</span> <span className="text-[var(--muted)]">{m.blurb}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="glass rounded-3xl p-5">
        <h2 className="display text-xl font-semibold">Putting a score onchain</h2>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-[var(--muted)]">
          <li>Your game starts a session on the score server, which hands out the board seed.</li>
          <li>When you finish, your moves are sent back. The server replays them itself and works out the score. It never trusts a number from your browser.</li>
          <li>If the replay is legal, the server signs an approval for that exact score and wallet.</li>
          <li>You submit the approval to the Arc contract. The contract rejects anything without a valid signature, repeats of the same session, and a second Daily run.</li>
        </ol>
        <p className="mt-3 text-xs text-[var(--subtle)]">
          This makes casual cheating hard, but it is not a cryptographic proof of play. The score server is a trusted party, and a determined player could still script legal moves.
        </p>
      </section>
    </div>
  )
}
