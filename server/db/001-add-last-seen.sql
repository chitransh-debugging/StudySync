-- 001: last_seen_at — the heartbeat stamp the sweeper reads.
-- UTC like every timestamp in this database.
ALTER TABLE study_sessions
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Historical rows: pretend they were last seen when their story ended.
UPDATE study_sessions
   SET last_seen_at = COALESCE(ended_at, started_at);