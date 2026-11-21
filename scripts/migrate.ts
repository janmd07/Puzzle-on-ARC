/** Apply database migrations: `bun run db:migrate`. Reads DATABASE_URL. */
import { closePool, migrate } from '../server/db'

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set.')
  process.exit(1)
}
const applied = await migrate()
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.')
await closePool()
