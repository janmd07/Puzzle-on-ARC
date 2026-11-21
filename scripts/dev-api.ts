/**
 * Local development only: serves the same API handler that runs on Vercel, so the Vite dev proxy
 * has something to call. Production uses api/index.ts. Needs DATABASE_URL, SCORE_SIGNER_PRIVATE_KEY
 * and VITE_SCORE_CONTRACT_ADDRESS in .env. Run: bun run server
 */
import { handle } from '../server/handler'

declare const Bun: { serve(options: { port: number; fetch: (req: Request) => Response | Promise<Response> }): unknown }

const port = Number(process.env.PORT ?? 3001)
Bun.serve({ port, fetch: (req) => handle(req) })
console.log(`Puzzle on ARC API (local dev) listening on :${port}`)
