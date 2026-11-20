/**
 * Indexes ScoreSubmitted events from the Arc contract into a durable JSON file.
 * The contract stays the source of truth: this only caches what it emitted.
 * Starts at the contract's deployment block, never block 0, and reports its progress honestly.
 */
import { createPublicClient, http, parseAbiItem, type Hex } from 'viem'
import type { IndexedScore, IndexerStatus } from '../src/lib/indexTypes'
import { loadJson, saveJson } from './store'

const EVENT = parseAbiItem(
  'event ScoreSubmitted(address indexed player, bytes32 indexed sessionId, uint256 score, uint8 gameMode, uint256 timestamp)',
)

interface IndexFile {
  contract: string
  chainId: number
  startBlock: number
  lastBlock: number
  events: IndexedScore[]
}

export interface IndexerOptions {
  contract: Hex
  chainId: number
  rpcUrl: string
  file: string
  /** Deployment transaction hash, used to find the start block. */
  deployTxHash?: Hex
  /** Explicit override for the start block. */
  startBlock?: number
  pollMs?: number
}

export function createIndexer(opts: IndexerOptions) {
  const client = createPublicClient({ transport: http(opts.rpcUrl) })
  const loaded = loadJson<IndexFile | null>(opts.file, null)
  const data: IndexFile =
    loaded && loaded.contract.toLowerCase() === opts.contract.toLowerCase() && loaded.chainId === opts.chainId
      ? loaded
      : { contract: opts.contract, chainId: opts.chainId, startBlock: -1, lastBlock: -1, events: [] }
  const seen = new Set(data.events.map((e) => `${e.txHash}:${e.logIndex}`))

  let headBlock = 0
  let lastError: string | null = null
  let running: Promise<void> | null = null
  let span = 2000

  async function resolveStart(head: number): Promise<number> {
    if (opts.startBlock !== undefined) return opts.startBlock
    if (opts.deployTxHash) {
      try {
        const receipt = await client.getTransactionReceipt({ hash: opts.deployTxHash })
        return Number(receipt.blockNumber)
      } catch {
        // fall through to a bounded lookback
      }
    }
    return Math.max(0, head - 5000)
  }

  async function pollOnce(): Promise<void> {
    headBlock = Number(await client.getBlockNumber())
    if (data.startBlock < 0) {
      data.startBlock = await resolveStart(headBlock)
      data.lastBlock = data.startBlock - 1
      saveJson(opts.file, data)
    }
    while (data.lastBlock < headBlock) {
      const from = data.lastBlock + 1
      const to = Math.min(from + span - 1, headBlock)
      try {
        const logs = await client.getLogs({ address: opts.contract, event: EVENT, fromBlock: BigInt(from), toBlock: BigInt(to) })
        for (const log of logs) {
          const key = `${log.transactionHash}:${log.logIndex}`
          if (seen.has(key) || !log.args.player || !log.args.sessionId) continue
          seen.add(key)
          data.events.push({
            player: log.args.player,
            sessionId: log.args.sessionId,
            score: Number(log.args.score),
            mode: Number(log.args.gameMode),
            timestamp: Number(log.args.timestamp),
            blockNumber: Number(log.blockNumber),
            txHash: log.transactionHash,
            logIndex: log.logIndex,
          })
        }
        data.lastBlock = to
        saveJson(opts.file, data)
        lastError = null
        if (span < 2000) span = Math.min(2000, span * 2)
      } catch (e) {
        // Range too large or a transient RPC error: shrink and retry. Give up this round at the floor.
        if (span > 100) {
          span = Math.max(100, Math.floor(span / 2))
          continue
        }
        const msg = e instanceof Error ? e.message : 'RPC error'
        lastError = /401|expired/i.test(msg) ? 'RPC token expired. Restart the score server.' : 'Could not read logs from the RPC. Retrying.'
        throw e
      }
    }
    lastError = null
  }

  function poll(): Promise<void> {
    running ??= pollOnce()
      .catch(() => {
        lastError ??= 'Could not reach the RPC. Retrying.'
      })
      .finally(() => {
        running = null
      })
    return running
  }

  return {
    start() {
      const tick = () => void poll().finally(() => setTimeout(tick, opts.pollMs ?? 5000))
      tick()
    },
    refresh: poll,
    events: () => data.events,
    status(): IndexerStatus {
      const indexed = Math.max(0, data.lastBlock)
      return {
        ready: data.startBlock >= 0 && headBlock > 0 && data.lastBlock >= headBlock,
        startBlock: data.startBlock,
        indexedBlock: indexed,
        headBlock,
        blocksRemaining: Math.max(0, headBlock - data.lastBlock),
        events: data.events.length,
        lastError,
      }
    },
  }
}
