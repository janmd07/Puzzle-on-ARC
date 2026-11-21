import { describe, expect, test } from 'bun:test'
import { scoreAbi } from '../src/lib/contract'
import meta from '../contracts/contract-metadata/ArcMatch36Score.json'

type Param = { type: string; components?: Param[]; indexed?: boolean }
const sig = (ps: Param[] | undefined): string => (ps ?? []).map((p) => (p.type.startsWith('tuple') ? `(${sig(p.components)})${p.type.slice(5)}` : p.type) + (p.indexed ? ' indexed' : '')).join(',')

describe('frontend ABI matches the deployed contract ABI', () => {
  test('deployment record points at the documented Arc Testnet address', () => {
    expect(meta.network).toBe('ARC-TESTNET')
    expect(meta.contractAddress.toLowerCase()).toBe('0x9a84014cf4fa85267486c714efe3e39afa142b06')
  })

  for (const item of scoreAbi) {
    test(`${item.type} ${'name' in item ? item.name : ''}`, () => {
      const real = (meta.abi as { type: string; name?: string; inputs?: Param[]; outputs?: Param[]; stateMutability?: string }[]).find((x) => x.type === item.type && x.name === ('name' in item ? item.name : undefined))
      expect(real).toBeDefined()
      expect(sig(item.inputs as Param[])).toBe(sig(real?.inputs))
      if (item.type === 'function') {
        expect(sig(item.outputs as Param[])).toBe(sig(real?.outputs))
        expect(item.stateMutability).toBe(real?.stateMutability)
      }
    })
  }
})
