-- 5 Dec: a product removed by an admin (no longer sold) also leaves My List — unless the same product is still
-- sold at another store. Each removed list item is kept here, so the person is told on their next app open,
-- and so Admin's "Put back" can return it to their list.
CREATE TABLE IF NOT EXISTS list_removals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  list_id TEXT NOT NULL,
  product_id TEXT NOT NULL,         -- the list item's product (the removed one, or an earlier-removed twin)
  removed_product_id TEXT NOT NULL, -- the product whose removal took it off the list
  product_name TEXT,
  retailer TEXT,
  alert_mode TEXT,
  target_cents INTEGER,
  category TEXT,
  item_created_at TEXT,
  created_at TEXT NOT NULL,
  seen_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_list_removals_user ON list_removals (user_id, seen_at);
CREATE INDEX IF NOT EXISTS idx_list_removals_product ON list_removals (removed_product_id);
