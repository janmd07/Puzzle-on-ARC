import { useState } from 'react'
import { useAccount } from 'wagmi'
import { ConnectKitButton } from 'connectkit'
import { ExternalLink, Loader2, Search } from 'lucide-react'
import { isAddress } from 'viem'
import { buildAddressExplorerUrl, buildTxExplorerUrl } from '@/onchain-facts'
import { MODES, type GameMode } from '@/game/modes'
import { ARC_CHAIN_ID, shortAddress } from '@/lib/contract'
import { useProfile } from '@/hooks/useProfile'
import { AchievementBadges } from '../achievements/AchievementBadges'

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="glass rounded-2xl px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--subtle)]">{label}</p>
      <p className="display mt-0.5 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  )
}

export function ProfileView() {
  const { address } = useAccount()
  const [input, setInput] = useState('')
  const lookup = isAddress(input.trim()) ? input.trim() : undefined
  const target = lookup ?? address
  const { profile, isLoading, isError, refetch } = useProfile(target)
  const own = !!address && !!target && address.toLowerCase() === target.toLowerCase()

  return (
    <div className="mx-auto max-w-3xl px-4 pb-16 pt-10">
      <h1 className="display text-4xl font-bold">Player profile</h1>
      <p className="mt-2 text-[var(--muted)]">Built from games the server verified and scores the Arc contract accepted.</p>

      <label className="glass mt-5 flex min-h-12 items-center gap-2 rounded-full px-4">
        <Search size={16} className="text-[var(--subtle)]" />
        <span className="sr-only">Look up a wallet</span>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={address ? 'Look up another wallet (0x...)' : 'Look up a wallet (0x...)'}
          className="mono min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-[var(--subtle)]"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      {input.trim() && !lookup && <p className="mt-2 text-xs text-[var(--danger)]">That is not a valid wallet address.</p>}

      {!target && (
        <div className="glass mt-6 rounded-3xl p-6 text-center">
          <p className="text-[var(--muted)]">Connect your wallet to see your profile.</p>
          <ConnectKitButton.Custom>
            {({ show }) => (
              <button onClick={show} className="btn-primary mt-4 min-h-12 rounded-full px-6 text-base">
                Connect wallet
              </button>
            )}
          </ConnectKitButton.Custom>
        </div>
      )}

      {target && isLoading && (
        <p className="mt-6 flex items-center gap-2 text-sm text-[var(--muted)]">
          <Loader2 size={16} className="animate-spin" /> Loading profile...
        </p>
      )}
      {target && isError && (
        <div className="mt-6 text-sm">
          <p className="text-[var(--danger)]">Could not load this profile.</p>
          <button onClick={() => void refetch()} className="btn-ghost mt-3 min-h-11 rounded-full px-4">
            Retry
          </button>
        </div>
      )}

      {target && profile && (
        <div className="mt-6 space-y-6">
          <div className="glass rounded-3xl p-5">
            <p className="mono text-xs uppercase tracking-[0.14em] text-[var(--subtle)]">{own ? 'Your wallet' : 'Wallet'}</p>
            <a
              href={buildAddressExplorerUrl(ARC_CHAIN_ID, target)}
              target="_blank"
              rel="noopener noreferrer"
              className="mono mt-1 inline-flex min-h-11 items-center gap-2 break-all text-lg hover:underline"
            >
              {target} <ExternalLink size={14} className="shrink-0" />
            </a>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat label="Verified games" value={profile.verifiedGames.toLocaleString()} />
            <Stat label="Highest score" value={profile.highestScore > 0 ? profile.highestScore.toLocaleString() : '-'} />
            <Stat label="Accepted onchain" value={profile.acceptedSubmissions.toLocaleString()} />
            <Stat label="Favorite mode" value={profile.favoriteMode !== null ? MODES[profile.favoriteMode as GameMode].name : '-'} />
            <Stat label="Global rank" value={profile.globalRank ? `#${profile.globalRank}` : '-'} />
          </div>

          <section>
            <h2 className="display text-xl font-semibold">Achievements</h2>
            <div className="mt-3">
              <AchievementBadges achievements={profile.achievements} />
            </div>
          </section>

          <section>
            <h2 className="display text-xl font-semibold">Transaction history</h2>
            <div className="glass mt-3 overflow-hidden rounded-3xl">
              {profile.recent.length === 0 ? (
                <p className="p-5 text-sm text-[var(--muted)]">No scores accepted onchain for this wallet yet.</p>
              ) : (
                <ul className="divide-y divide-white/10">
                  {profile.recent.map((r) => (
                    <li key={r.txHash} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold">{MODES[r.mode as GameMode]?.name ?? 'Unknown'}</p>
                        <a
                          href={buildTxExplorerUrl(ARC_CHAIN_ID, r.txHash)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mono inline-flex min-h-8 items-center gap-1 text-xs text-[var(--accent)] hover:underline"
                        >
                          {shortAddress(r.txHash)} <ExternalLink size={11} />
                        </a>
                      </div>
                      <div className="text-right">
                        <p className="display text-lg font-bold tabular-nums">{r.score.toLocaleString()}</p>
                        <p className="text-xs text-[var(--subtle)]">{new Date(r.timestamp * 1000).toLocaleDateString()}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
