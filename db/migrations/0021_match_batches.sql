-- Admin → Possible matches in batches: photo likeness saved by the review (for the suggestion),
-- and every batch decision kept so the last batch can be undone.
ALTER TABLE match_candidate ADD COLUMN shape_sim REAL;
ALTER TABLE match_candidate ADD COLUMN colour_sim REAL;
ALTER TABLE match_candidate ADD COLUMN decided_at TEXT;
ALTER TABLE match_candidate ADD COLUMN batch_id TEXT;
CREATE TABLE IF NOT EXISTS match_batch (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  action      TEXT NOT NULL,          -- approve | reject
  count       INTEGER NOT NULL,
  -- JSON: { candidates: [{ id, status }], products: [{ id, canonical_product_id, match_method, match_confidence }] } before the batch
  before_json TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  undone_at   TEXT
);
