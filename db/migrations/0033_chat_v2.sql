-- Chats, 3 Dec (evening): WhatsApp-style features and group rules agreed with Alvin.
-- Per person per chat: mute, pin, typing indicator.
ALTER TABLE chat_reads ADD COLUMN muted_until TEXT;      -- ISO time; '9999-12-31' = always
ALTER TABLE chat_reads ADD COLUMN pinned_at TEXT;        -- up to 3 pinned chats, top of Chats
ALTER TABLE chat_reads ADD COLUMN typing_at TEXT;        -- "typing…" while recent
-- Messages: quote-reply, edit (15 min), forwarded, @mentions (group).
ALTER TABLE chat_messages ADD COLUMN quote_id TEXT;
ALTER TABLE chat_messages ADD COLUMN edited_at TEXT;
ALTER TABLE chat_messages ADD COLUMN forwarded INTEGER NOT NULL DEFAULT 0;
ALTER TABLE chat_messages ADD COLUMN mentions TEXT;      -- JSON array of user ids
-- "Delete for me".
CREATE TABLE IF NOT EXISTS chat_hidden (
  user_id    TEXT NOT NULL,
  message_id TEXT NOT NULL,
  PRIMARY KEY (user_id, message_id)
);
-- Delivered ticks: when someone's app last fetched their chats.
ALTER TABLE users ADD COLUMN chat_seen_at TEXT;
-- Privacy: ask me before I'm added to a group.
ALTER TABLE users ADD COLUMN group_consent INTEGER NOT NULL DEFAULT 0;
-- Groups: owner approves people that members invite (set when the group is started, owner can change it).
ALTER TABLE chat_groups ADD COLUMN approve_invites INTEGER NOT NULL DEFAULT 0;
-- Invitations waiting for the owner (stage 'owner') or for the person invited (stage 'user').
CREATE TABLE IF NOT EXISTS chat_group_invites (
  id          TEXT PRIMARY KEY,
  group_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  invited_by  TEXT NOT NULL,
  stage       TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  UNIQUE (group_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_cgi_user ON chat_group_invites (user_id);
-- A group you were removed from, or that the owner dissolved, stays in your Chats as one row until you delete it.
CREATE TABLE IF NOT EXISTS chat_group_gone (
  group_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  title      TEXT NOT NULL,
  reason     TEXT NOT NULL,     -- dissolved | removed
  by_name    TEXT,
  at         TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
