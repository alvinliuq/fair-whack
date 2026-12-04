-- "Price not right?" (4 Dec): a tester saw a different price on the retailer's own website.
-- Each report triggers a live check of the product; what that check could not settle waits for an admin.
CREATE TABLE IF NOT EXISTS price_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL,            -- price | special_ended | special_missing | gone | other
  site_cents INTEGER,              -- the price the tester saw on the website (optional)
  note TEXT,
  app_cents INTEGER,               -- what Fair Whack showed when the report was made
  app_was_cents INTEGER,
  check_status TEXT,               -- live check right after the report: changed | ok | gone | failed | unverifiable | skipped
  check_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'open', -- open | fixed | dismissed
  resolution TEXT,                 -- live | manual | dismissed | recheck
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_price_reports_status ON price_reports (status, created_at);
CREATE INDEX IF NOT EXISTS idx_price_reports_product ON price_reports (product_id, status);
CREATE INDEX IF NOT EXISTS idx_price_reports_user ON price_reports (user_id, created_at);
