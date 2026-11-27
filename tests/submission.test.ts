import { describe, expect, test } from 'bun:test'
import { withGasHeadroom } from '../src/blockchain/submitScore'
import { deriveSubmissionState } from '../src/blockchain/submissionState'
import { describeError, friendlyError } from '../src/lib/contract'

/** Shapes the way viem nests a wallet or contract error. */
const wrap = (inner: object, ...texts: string[]) => texts.reduceRight((cause, t) => ({ name: 'BaseError', shortMessage: t, message: t, cause }), inner as object)

describe('describeError: the real reason is never lost', () => {
  test('a wallet rejection, however deeply nested, is a cancellation', () => {
    expect(describeError(wrap({ code: 4001, message: 'MetaMask Tx Signature: User denied transaction signature.' }, 'An internal error was received.')).kind).toBe('rejected')
    expect(describeError({ name: 'UserRejectedRequestError', shortMessage: 'User rejected the request.' }).kind).toBe('rejected')
    expect(describeError({ code: 'ACTION_REJECTED' }).kind).toBe('rejected')
  })

  test('contract errors are named, from a decoded error or from the raw selector', () => {
    const decoded = (errorName: string) => wrap({ name: 'ContractFunctionRevertedError', shortMessage: `reverted with ${errorName}`, data: { errorName } }, 'The contract function "submitScore" reverted.')
    expect(describeError(decoded('SessionAlreadySubmitted')).kind).toBe('already-submitted')
    expect(describeError(decoded('DailyAlreadySubmitted')).kind).toBe('daily-used')
    expect(describeError(decoded('AuthorizationExpired')).kind).toBe('expired')
    expect(describeError(decoded('InvalidAuthorization')).kind).toBe('authorization')
    expect(describeError(decoded('InvalidScore')).kind).toBe('score')
    expect(describeError(decoded('EnforcedPause')).kind).toBe('paused')
    // What wallets report when they cannot decode the error: only the 4-byte selector.
    expect(describeError({ shortMessage: 'The contract function "submitScore" reverted with the following signature: 0x7a7e3dc6' }).kind).toBe('already-submitted')
  })

  test('fee, chain and network problems say what to do', () => {
    expect(describeError({ shortMessage: 'Insufficient funds for gas * price + value' }).message).toMatch(/Get test USDC/)
    expect(describeError({ shortMessage: 'insufficient funds for gas * price + value: have 0 want 100' }).kind).toBe('funds')
    expect(describeError({ name: 'ConnectorChainMismatchError', message: 'The current chain of the connector (id: 1) does not match the target chain for the transaction' }).kind).toBe('chain')
    expect(describeError({ shortMessage: 'HTTP request failed. Status: 429' }).kind).toBe('network')
    expect(describeError({ shortMessage: 'Request exceeds defined limit.' }).kind).toBe('network')
  })

  test('an unrecognised wallet error shows the wallet\'s own words, never a bare "something went wrong"', () => {
    const d = describeError(wrap({ code: -32603, message: 'Internal JSON-RPC error.' }, 'An unknown RPC error occurred.'))
    expect(d.kind).toBe('wallet')
    expect(d.message).toContain('An unknown RPC error occurred.')
    expect(d.detail).toContain('Internal JSON-RPC error.')
    expect(friendlyError(undefined)).not.toBe('Something went wrong. Please try again.')
  })

  test('technical details never contain URLs (RPC addresses can carry keys)', () => {
    expect(describeError({ shortMessage: 'failed at https://rpc.example/key-abc123?token=secret now' }).detail).not.toContain('secret')
  })
})

describe('gas headroom', () => {
  test('adds room but never less than 60k above the estimate', () => {
    expect(withGasHeadroom(100_000n)).toBe(160_000n)
    expect(withGasHeadroom(300_000n)).toBe(390_000n)
    expect(withGasHeadroom(283_169n)).toBeGreaterThan(283_169n * 12n / 10n)
  })
})

describe('submission states', () => {
  const base = { validation: 'authorized' as const, walletPending: false, hash: undefined, receiptStatus: undefined, sendFailed: false }
  test('checking with the chain comes before the wallet prompt', () => {
    expect(deriveSubmissionState({ ...base, preparing: true })).toBe('preparing')
    expect(deriveSubmissionState({ ...base, preparing: true, walletPending: true })).toBe('awaiting-wallet')
  })
  test('a score the contract already holds is confirmed, not an error', () => {
    expect(deriveSubmissionState({ ...base, alreadyRecorded: true })).toBe('confirmed')
  })
  test('a retry in progress is shown as checking, not as the previous failure', () => {
    expect(deriveSubmissionState({ ...base, hash: '0xabc', receiptStatus: 'reverted', preparing: true })).toBe('preparing')
  })
  test('a reverted receipt is a failure that can be retried, a mined success is final', () => {
    expect(deriveSubmissionState({ ...base, hash: '0xabc', receiptStatus: 'reverted' })).toBe('failed')
    expect(deriveSubmissionState({ ...base, hash: '0xabc', receiptStatus: 'success' })).toBe('confirmed')
    expect(deriveSubmissionState({ ...base, hash: '0xabc' })).toBe('pending')
  })
})
