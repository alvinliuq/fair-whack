-- Group chats (3 Dec): bring several friends together, share products to the group, rename it, and members can add
-- each other as friends. Messages live in chat_messages with pair = to_user = 'g:<group id>' (so the 1:1 queries,
-- which match on to_user = me or on friendships.pair, never pick them up). chat_reads / chat_reactions are reused.
CREATE TABLE IF NOT EXISTS chat_groups (
  id          TEXT PRIMARY KEY,
  name        TEXT,                   -- NULL: shown as the members' names
  created_by  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_group_members (
  group_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  added_by    TEXT,
  joined_at   TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_cgm_user ON chat_group_members (user_id);
