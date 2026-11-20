import { describe, expect, test } from 'bun:test'
import { deriveSubmissionState, STATE_LABEL } from '../src/blockchain/submissionState'
import { buildShareText, buildXIntent } from '../src/components/results/share'

const base = { validation: 'authorized' as const, walletPending: false, hash: undefined, receiptStatus: undefined, sendFailed: false }
const HASH = '0x' + 'ab'.repeat(32)
const PLAYER = '0x1234567890abcdef1234567890abcdef12345678'

describe('submission state machine', () => {
  test('walks ready, awaiting wallet, pending, confirmed', () => {
    expect(deriveSubmissionState(base)).toBe('ready')
    expect(deriveSubmissionState({ ...base, walletPending: true })).toBe('awaiting-wallet')
    expect(deriveSubmissionState({ ...base, hash: HASH })).toBe('pending')
    expect(deriveSubmissionState({ ...base, hash: HASH, receiptStatus: 'success' })).toBe('confirmed')
  })

  test('never reports success without a successful receipt', () => {
    expect(deriveSubmissionState({ ...base, hash: HASH })).not.toBe('confirmed')
    expect(deriveSubmissionState({ ...base, hash: HASH, receiptStatus: 'reverted' })).toBe('failed')
    expect(deriveSubmissionState({ ...base, sendFailed: true })).toBe('failed')
  })

  test('validation states come first', () => {
    expect(deriveSubmissionState({ ...base, validation: 'validating' })).toBe('validating')
    expect(deriveSubmissionState({ ...base, validation: 'idle' })).toBe('validating')
    expect(deriveSubmissionState({ ...base, validation: 'rejected' })).toBe('rejected')
    expect(STATE_LABEL.confirmed).toBe('Transaction confirmed')
  })
})

describe('share text', () => {
  test('makes no onchain claim before confirmation', () => {
    const text = buildShareText({ score: 4210, modeName: 'Classic', player: PLAYER })
    expect(text).toContain('4,210')
    expect(text).toContain('Puzzle on ARC')
    expect(text).toContain('0x1234...5678')
    expect(text).not.toContain('onchain on Arc')
    expect(text).not.toContain('explorer')
  })

  test('includes the real hash and explorer link once confirmed', () => {
    const url = `https://explorer.testnet.arc.io/tx/${HASH}`
    const text = buildShareText({ score: 4210, modeName: 'Classic', player: PLAYER, confirmedTxHash: HASH, explorerTxUrl: url })
    expect(text).toContain(url)
    expect(text).toContain('Recorded onchain on Arc')
  })

  test('X intent encodes the text', () => {
    const href = buildXIntent('a b\nc', 'https://example.com/x')
    expect(href.startsWith('https://x.com/intent/post?')).toBe(true)
    expect(new URL(href).searchParams.get('text')).toBe('a b\nc')
  })
})
