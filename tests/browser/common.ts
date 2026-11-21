import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
export const BASE = process.env.BASE ?? 'http://127.0.0.1:4173'
export const ADDR = '0x1111111111111111111111111111111111111111'
export const MOCK = `
(() => {
  const state = { chainId: '0x1', accounts: [], sendMode: 'reject', sendDelay: 0, hashN: 0, lastHash: null, log: [] }
  window.__mock = state
  const listeners = {}
  const emit = (e, v) => (listeners[e] || []).forEach((f) => f(v))
  state.emit = emit
  window.ethereum = {
    isMetaMask: true,
    on(e, f) { (listeners[e] ||= []).push(f) },
    removeListener(e, f) { listeners[e] = (listeners[e] || []).filter((x) => x !== f) },
    async request({ method, params }) {
      state.log.push(method)
      switch (method) {
        case 'eth_requestAccounts': state.accounts = ['${ADDR}']; return state.accounts
        case 'eth_accounts': return state.accounts
        case 'eth_chainId': return state.chainId
        case 'net_version': return String(parseInt(state.chainId, 16))
        case 'wallet_requestPermissions': state.accounts = ['${ADDR}']; return [{ parentCapability: 'eth_accounts' }]
        case 'wallet_getPermissions': return state.accounts.length ? [{ parentCapability: 'eth_accounts' }] : []
        case 'wallet_revokePermissions': state.accounts = []; return null
        case 'wallet_switchEthereumChain': state.chainId = params[0].chainId; setTimeout(() => emit('chainChanged', state.chainId), 50); return null
        case 'wallet_addEthereumChain': state.chainId = params[0].chainId; setTimeout(() => emit('chainChanged', state.chainId), 50); return null
        case 'eth_sendTransaction': {
          if (state.sendDelay) await new Promise((r) => setTimeout(r, state.sendDelay))
          if (state.sendMode === 'reject') { const e = new Error('User rejected the request.'); e.code = 4001; throw e }
          state.hashN++
          state.lastHash = '0x' + state.hashN.toString(16).padStart(2, '0').repeat(32)
          return state.lastHash
        }
        case 'eth_estimateGas': return '0x30d40'
        case 'eth_gasPrice': return '0x3b9aca00'
        case 'eth_maxPriorityFeePerGas': return '0x3b9aca00'
        case 'eth_getTransactionCount': return '0x0'
        case 'personal_sign': return '0x' + '11'.repeat(65)
        default: throw new Error('mock wallet: unsupported ' + method)
      }
    },
  }
})()
`
export async function launch(): Promise<Browser> {
  return chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] })
}
export async function newPage(b: Browser, opts: { width: number; height: number; touch?: boolean; reduced?: boolean }): Promise<{ ctx: BrowserContext; page: Page; errors: string[] }> {
  const ctx = await b.newContext({
    viewport: { width: opts.width, height: opts.height },
    hasTouch: opts.touch,
    isMobile: opts.touch,
    reducedMotion: opts.reduced ? 'reduce' : 'no-preference',
  })
  await ctx.addInitScript(MOCK)
  const page = await ctx.newPage()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 200)))
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)) })
  page.on('crash', () => errors.push('PAGE CRASH'))
  return { ctx, page, errors }
}
export const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
