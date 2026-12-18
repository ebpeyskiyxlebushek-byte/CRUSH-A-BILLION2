-- Run once in Neon SQL Editor, on the same database/branch used by Vercel.
CREATE TABLE IF NOT EXISTS crush_state (
  id integer PRIMARY KEY CHECK (id=1),
  data jsonb NOT NULL
);
INSERT INTO crush_state(id,data) VALUES (1,'{"orders":{},"users":{},"charges":{},"profiles":{},"clans":{},"saves":{}}'::jsonb) ON CONFLICT DO NOTHING;
