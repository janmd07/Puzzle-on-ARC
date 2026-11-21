/**
 * Test database helper: creates a throwaway PostgreSQL database per test file and points the
 * server modules at it. Needs a reachable Postgres (TEST_DATABASE_ADMIN_URL, default local Docker).
 */
import pg from 'pg'
import { randomBytes } from 'node:crypto'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { closePool, ensureSchema } from '../../server/db'

const ADMIN_URL = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres:postgres@127.0.0.1:5432/postgres'
export const TEST_CONTRACT = '0x9a84014cf4fa85267486c714efe3e39afa142b06'

export const testSignerKey = generatePrivateKey()
export const testSigner = privateKeyToAccount(testSignerKey)

const SAVED = ['DATABASE_URL', 'SCORE_SIGNER_PRIVATE_KEY', 'VITE_SCORE_CONTRACT_ADDRESS', 'CRON_SECRET', 'RPC_URL_Arc_Testnet', 'INDEX_START_BLOCK', 'CORS_ORIGINS'] as const

export async function createTestDb() {
  const name = `ptest_${randomBytes(6).toString('hex')}`
  const admin = new pg.Client({ connectionString: ADMIN_URL })
  await admin.connect()
  await admin.query(`CREATE DATABASE ${name}`)
  await admin.end()
  const saved = Object.fromEntries(SAVED.map((k) => [k, process.env[k]]))
  await closePool()
  process.env.DATABASE_URL = ADMIN_URL.replace(/\/[^/]+$/, `/${name}`)
  process.env.SCORE_SIGNER_PRIVATE_KEY = testSignerKey
  process.env.VITE_SCORE_CONTRACT_ADDRESS = TEST_CONTRACT
  delete process.env.CRON_SECRET
  delete process.env.RPC_URL_Arc_Testnet
  delete process.env.INDEX_START_BLOCK
  delete process.env.CORS_ORIGINS
  await ensureSchema()
  return {
    url: process.env.DATABASE_URL,
    async drop() {
      await closePool()
      for (const k of SAVED) {
        if (saved[k] === undefined) delete process.env[k]
        else process.env[k] = saved[k]
      }
      const a = new pg.Client({ connectionString: ADMIN_URL })
      await a.connect()
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      await a.end()
    },
  }
}
