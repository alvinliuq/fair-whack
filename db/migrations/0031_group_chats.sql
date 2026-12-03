-- Group chats (3 Dec): bring several friends together, share products to the group, rename it, and members can add
-- each other as friends. The owner (creator, or whoever it was handed to) sets the group notice and can remove people. Messages live in chat_messages with pair = to_user = 'g:<group id>' (so the 1:1 queries,
-- which match on to_user = me or on friendships.pair, never pick them up). chat_reads / chat_reactions are reused.
CREATE TABLE IF NOT EXISTS chat_groups (
  id          TEXT PRIMARY KEY,
  name        TEXT,                   -- NULL: shown as the members' names
  created_by  TEXT NOT NULL,
  owner_id    TEXT NOT NULL,          -- the group owner (starts as the creator; can hand it to another member)
  notice      TEXT,                   -- one-line group notice, set by the owner
  notice_by   TEXT,
  notice_at   TEXT,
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
