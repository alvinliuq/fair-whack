-- 3 Dec: a double tap on "Send to friends" stored the same share several times (friends saw it 2-3 times).
-- Keep only the newest share per (sharer, friend, product); the API now updates that one instead of adding copies.
DELETE FROM shares WHERE id IN (
  SELECT s.id FROM shares s
  WHERE EXISTS (
    SELECT 1 FROM shares n
    WHERE n.from_user = s.from_user AND n.to_user = s.to_user AND n.product_id = s.product_id
      AND (n.created_at > s.created_at OR (n.created_at = s.created_at AND n.id > s.id))
  )
);
CREATE INDEX IF NOT EXISTS idx_shares_trio ON shares (from_user, to_user, product_id);
