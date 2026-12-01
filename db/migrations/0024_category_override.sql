-- 2 Dec: an admin can fix a product's category by hand (product page, admins only).
-- The fix survives every pipeline run: ingest and matching use it instead of the automatic rules.
CREATE TABLE IF NOT EXISTS category_override (
  product_id  TEXT PRIMARY KEY,
  category    TEXT NOT NULL,
  set_by      TEXT,
  set_at      TEXT NOT NULL
);
