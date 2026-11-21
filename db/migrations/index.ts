/**
 * Versioned schema migrations, applied in order and recorded in `schema_migrations`.
 * They live in TypeScript strings so a serverless function carries them with no file reads.
 * Never edit a released migration: add a new one.
 */
export interface Migration {
  version: string
  sql: string
}

export const MIGRATIONS: Migration[] = [
  {
    version: '001_init',
    sql: `
CREATE TABLE players (
  address text PRIMARY KEY CHECK (address ~ '^0x[0-9a-f]{40}$'),
  verified_games integer NOT NULL DEFAULT 0,
  best_chain integer NOT NULL DEFAULT 0,
  best_kind_count integer NOT NULL DEFAULT 0,
  ever_matched boolean NOT NULL DEFAULT false,
  ever_combo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE daily_challenges (
  day_id integer PRIMARY KEY,
  seed bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- One row per game session. The id is the bytes32 session identifier the contract also tracks.
-- Status moves active -> validating -> validated | rejected. Only one request can claim a session.
CREATE TABLE sessions (
  id text PRIMARY KEY CHECK (id ~ '^0x[0-9a-f]{64}$'),
  player text NOT NULL CHECK (player ~ '^0x[0-9a-f]{40}$'),
  mode smallint NOT NULL CHECK (mode BETWEEN 0 AND 2),
  seed bigint NOT NULL,
  day_id integer NOT NULL,
  started_at_ms bigint NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'validating', 'validated', 'rejected')),
  claimed_at_ms bigint,
  score integer,
  error text,
  moves jsonb,
  stats jsonb,
  validated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Daily Challenge: at most one session per wallet per UTC day, enforced by the database.
CREATE UNIQUE INDEX sessions_one_daily_per_wallet ON sessions (player, day_id) WHERE mode = 2;
CREATE INDEX sessions_player_idx ON sessions (player, created_at DESC);
CREATE INDEX sessions_status_idx ON sessions (status, started_at_ms);

-- Signed score authorizations issued for validated sessions (one per session).
CREATE TABLE authorizations (
  session_id text PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
  player text NOT NULL,
  score integer NOT NULL,
  game_mode smallint NOT NULL,
  challenge_id integer NOT NULL,
  deadline bigint NOT NULL,
  signature text NOT NULL,
  issued_count integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX authorizations_player_idx ON authorizations (player);

-- ScoreSubmitted events read from the contract. The contract stays the source of truth.
CREATE TABLE score_events (
  tx_hash text NOT NULL,
  log_index integer NOT NULL,
  block_number bigint NOT NULL,
  player text NOT NULL,
  session_id text NOT NULL,
  score bigint NOT NULL,
  mode smallint NOT NULL,
  block_timestamp bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tx_hash, log_index)
);
CREATE UNIQUE INDEX score_events_session_idx ON score_events (session_id);
CREATE INDEX score_events_player_idx ON score_events (player, score DESC);
CREATE INDEX score_events_mode_time_idx ON score_events (mode, block_timestamp DESC);
CREATE INDEX score_events_block_idx ON score_events (block_number, log_index);

CREATE TABLE player_achievements (
  address text NOT NULL,
  achievement_id text NOT NULL,
  unlocked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (address, achievement_id)
);

-- Single-row cursor for the blockchain indexer plus its run lock.
CREATE TABLE indexer_state (
  id smallint PRIMARY KEY CHECK (id = 1),
  contract text NOT NULL,
  chain_id integer NOT NULL,
  start_block bigint NOT NULL,
  last_block bigint NOT NULL,
  head_block bigint NOT NULL DEFAULT 0,
  last_error text,
  last_run_at timestamptz,
  last_success_at timestamptz,
  lock_token text,
  lock_until timestamptz
);

CREATE TABLE rate_limits (
  key text PRIMARY KEY,
  count integer NOT NULL,
  reset_at_ms bigint NOT NULL
);
CREATE INDEX rate_limits_reset_idx ON rate_limits (reset_at_ms);
`,
  },
]
