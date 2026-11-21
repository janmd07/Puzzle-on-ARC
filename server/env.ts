/** Server configuration, read lazily from environment variables. Secrets never leave this module's callers. */
import { isAddress, type Hex } from 'viem'
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { arcTestnet } from 'viem/chains'
import { requireChain } from '../src/onchain-facts.js'
import { ConfigError } from './db.js'

export const CHAIN_ID = arcTestnet.id
const CHAIN_KEY = 'Arc_Testnet'

export interface ServerConfig {
  signer: PrivateKeyAccount
  signerKey: Hex
  contract: Hex
}

/** Names of required variables that are unset or malformed. Names only, never values. */
export function missingConfig(): string[] {
  const missing: string[] = []
  if (!/^0x[0-9a-fA-F]{64}$/.test(process.env.SCORE_SIGNER_PRIVATE_KEY ?? '')) missing.push('SCORE_SIGNER_PRIVATE_KEY')
  const contract = process.env.VITE_SCORE_CONTRACT_ADDRESS
  if (!contract || !isAddress(contract)) missing.push('VITE_SCORE_CONTRACT_ADDRESS')
  if (!process.env.DATABASE_URL) missing.push('DATABASE_URL')
  return missing
}

let cached: { key: string; config: ServerConfig } | undefined
export function getConfig(): ServerConfig {
  const missing = missingConfig()
  if (missing.length) throw new ConfigError(`Missing configuration: ${missing.join(', ')}`)
  const signerKey = process.env.SCORE_SIGNER_PRIVATE_KEY as Hex
  const contract = process.env.VITE_SCORE_CONTRACT_ADDRESS as Hex
  const key = `${signerKey}:${contract}`
  if (cached?.key !== key) cached = { key, config: { signer: privateKeyToAccount(signerKey), signerKey, contract } }
  return cached.config
}

/** RPC for log reads: an explicit RPC_URL_Arc_Testnet, else a Studio proxy when present, else the public RPC from the chain registry. */
export function resolveRpcUrl(): string {
  const direct = process.env[`RPC_URL_${CHAIN_KEY}`]
  if (direct) return direct
  const covered = (process.env.RPC_PROXY_CHAINS ?? '').split(',').includes(CHAIN_KEY)
  if (process.env.RPC_PROXY_BASE_URL && process.env.RPC_PROXY_TOKEN && covered) {
    return `${process.env.RPC_PROXY_BASE_URL}/api/rpc/${CHAIN_KEY}?_rpc_token=${process.env.RPC_PROXY_TOKEN}`
  }
  return requireChain(CHAIN_ID).rpcUrls[0]
}

/**
 * CORS_ORIGINS: comma-separated browser origins allowed to call this API from another site.
 * Only needed when the frontend is hosted on a different origin. Exact origins or a single
 * leading wildcard such as https://*.vercel.app. Unset means same-origin only.
 */
export function corsRules(): RegExp[] {
  return (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
    .map((o) => new RegExp('^' + o.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[a-z0-9-]+') + '$', 'i'))
}
