/** describeError against real viem error objects, built through viem's own wallet and call paths. */
import { describe, expect, test } from 'bun:test'
import { createPublicClient, createWalletClient, custom, type Hex } from 'viem'
import { arcTestnet } from 'viem/chains'
import { describeError, scoreAbi } from '../src/lib/contract'

const CONTRACT = '0x9a84014cf4fa85267486c714efe3e39afa142b06' as Hex
const ACCOUNT = '0x00000000000000000000000000000000000000A1' as Hex
const args = [`0x${'11'.repeat(32)}`, 5n, 0, 0, 99n, '0x1234'] as const

const walletFailing = (err: { code: number; message: string }) =>
  createWalletClient({
    account: ACCOUNT,
    chain: arcTestnet,
    transport: custom({
      async request({ method }: { method: string }) {
        if (method === 'eth_chainId') return '0x4cef52'
        throw Object.assign(new Error(err.message), err)
      },
    }),
  })

const send = (err: { code: number; message: string }) =>
  walletFailing(err).writeContract({ address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args, gas: 100_000n }).then(
    () => null,
    (e: unknown) => describeError(e),
  )

describe('wallet errors as viem really shapes them', () => {
  test('rejection', async () => {
    expect((await send({ code: 4001, message: 'User rejected the request.' }))?.kind).toBe('rejected')
  })

  test('an internal wallet error shows the wallet wording and is not blamed on the contract', async () => {
    const d = await send({ code: -32603, message: 'Internal JSON-RPC error.' })
    expect(d?.kind).toBe('wallet')
    expect(d?.message).not.toContain('contract rejected')
    expect(d?.detail).toContain('Internal JSON-RPC error')
  })

  test('insufficient funds', async () => {
    expect((await send({ code: -32000, message: 'insufficient funds for gas * price + value' }))?.kind).toBe('funds')
  })

  test('a contract revert in a simulation is decoded to its name', async () => {
    const client = createPublicClient({
      chain: arcTestnet,
      transport: custom({
        async request({ method }: { method: string }) {
          if (method === 'eth_chainId') return '0x4cef52'
          // What a node returns for a reverted eth_call: code 3 with the 4-byte error selector as data.
          throw Object.assign(new Error('execution reverted'), { code: 3, data: '0x7a7e3dc6' })
        },
      }),
    })
    const d = await client.simulateContract({ account: ACCOUNT, address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args }).then(
      () => null,
      (e: unknown) => describeError(e),
    )
    expect(d?.kind).toBe('already-submitted')
  })

  test('a revert the ABI cannot name is still reported as the contract rejecting the score', async () => {
    const client = createPublicClient({
      chain: arcTestnet,
      transport: custom({
        async request({ method }: { method: string }) {
          if (method === 'eth_chainId') return '0x4cef52'
          throw Object.assign(new Error('execution reverted'), { code: 3, data: '0xdeadbeef' })
        },
      }),
    })
    const d = await client.simulateContract({ account: ACCOUNT, address: CONTRACT, abi: scoreAbi, functionName: 'submitScore', args }).then(
      () => null,
      (e: unknown) => describeError(e),
    )
    expect(d?.kind).toBe('reverted')
  })
})
