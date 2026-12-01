-- My List: each person's own order of categories (fixed and their own), set in the Categories sheet.
-- keys: JSON array of category keys in order; a fixed category's key is its name, a person's own is "c:<id>".
CREATE TABLE IF NOT EXISTS list_cat_order (
  user_id     TEXT PRIMARY KEY,
  keys        TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
