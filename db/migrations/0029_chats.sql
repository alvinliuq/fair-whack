-- Social loop P1 (3 Dec): every pair of friends has one chat. Shared products are messages in it, friends can
-- reply, react, add a shared product to their list in one tap (the sharer is told), report or block.
-- Only friends (accepted) can chat; a chat is keyed by the friendship pair "<a>|<b>" (a < b).
CREATE TABLE IF NOT EXISTS chat_messages (
  id          TEXT PRIMARY KEY,
  pair        TEXT NOT NULL,          -- friendships.pair
  from_user   TEXT NOT NULL,
  to_user     TEXT NOT NULL,
  kind        TEXT NOT NULL,          -- text | product | added (to_user's shared product went onto from_user's list)
  body        TEXT,                   -- the text, or the note sent with a product
  product_id  TEXT,
  reply_to    TEXT,                   -- 'added': the product message it answers
  created_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_chat_pair ON chat_messages (pair, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_to ON chat_messages (to_user, created_at);
CREATE INDEX IF NOT EXISTS idx_chat_from ON chat_messages (from_user, created_at);

-- One reaction per person per message: like (good deal) | want (I want this too) | bought (bought it).
CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id  TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  emoji       TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id)
);

-- Per person per chat: read up to, and when they were last pushed about it (chat pushes are spaced out).
CREATE TABLE IF NOT EXISTS chat_reads (
  user_id      TEXT NOT NULL,
  pair         TEXT NOT NULL,
  read_at      TEXT,
  last_push_at TEXT,
  PRIMARY KEY (user_id, pair)
);

-- Reports from a chat (Admin → Chat reports).
CREATE TABLE IF NOT EXISTS chat_reports (
  id           TEXT PRIMARY KEY,
  reporter     TEXT NOT NULL,
  reported     TEXT NOT NULL,
  message_id   TEXT,
  reason       TEXT NOT NULL,
  note         TEXT,
  status       TEXT NOT NULL DEFAULT 'open',   -- open | done
  created_at   TEXT NOT NULL
);

-- Who (signed in) opened whose share link: "People you may know".
CREATE TABLE IF NOT EXISTS share_link_views (
  link_id     TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  owner_id    TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (link_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_slv_owner ON share_link_views (owner_id);
CREATE INDEX IF NOT EXISTS idx_slv_user ON share_link_views (user_id);

-- Suggestions someone dismissed.
CREATE TABLE IF NOT EXISTS friend_suggest_hidden (
  user_id     TEXT NOT NULL,
  other_id    TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, other_id)
);

-- Products already shared become the first messages of each chat (seen ones count as read).
INSERT OR IGNORE INTO chat_messages (id, pair, from_user, to_user, kind, body, product_id, created_at)
  SELECT 'sh_' || id, CASE WHEN from_user < to_user THEN from_user || '|' || to_user ELSE to_user || '|' || from_user END,
    from_user, to_user, 'product', note, product_id, created_at FROM shares;
INSERT OR IGNORE INTO chat_reads (user_id, pair, read_at)
  SELECT to_user, CASE WHEN from_user < to_user THEN from_user || '|' || to_user ELSE to_user || '|' || from_user END, MAX(created_at)
  FROM shares WHERE seen_at IS NOT NULL GROUP BY 1, 2;
