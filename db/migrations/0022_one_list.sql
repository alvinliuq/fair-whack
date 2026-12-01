-- One list per person ("My List"), sorted into categories.
-- Fixed categories are the 8 Top 20 groups + Other; a person can add their own (list_categories).
-- list_items.category: the category picked for the item; NULL = worked out from the product (its Top 20 group, else Other).
ALTER TABLE list_items ADD COLUMN category TEXT;

CREATE TABLE IF NOT EXISTS list_categories (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  sort_order  INTEGER,
  created_at  TEXT NOT NULL,
  UNIQUE (user_id, name)
);

-- Everyone keeps their first list; items on their other lists move onto it (an item already there keeps
-- the first list's alert settings), then the other lists go. Items are sorted by their product (category NULL).
CREATE TABLE IF NOT EXISTS list_keep AS
  SELECT u.user_id,
         (SELECT l2.id FROM lists l2 WHERE l2.user_id = u.user_id ORDER BY COALESCE(l2.sort_order, 1000000), l2.created_at, l2.id LIMIT 1) AS keep_id
    FROM (SELECT DISTINCT user_id FROM lists) u;
UPDATE OR IGNORE list_items
   SET list_id = (SELECT k.keep_id FROM list_keep k JOIN lists l ON l.user_id = k.user_id WHERE l.id = list_items.list_id)
 WHERE list_id NOT IN (SELECT keep_id FROM list_keep)
   AND list_id IN (SELECT id FROM lists);
DELETE FROM list_items WHERE list_id NOT IN (SELECT keep_id FROM list_keep);
DELETE FROM lists WHERE id NOT IN (SELECT keep_id FROM list_keep);
UPDATE lists SET name = 'My List', sort_order = 1;
DROP TABLE list_keep;
