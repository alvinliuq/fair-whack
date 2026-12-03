-- Recommend a friend to another friend (3 Dec): a 'contact' message carries the person recommended.
ALTER TABLE chat_messages ADD COLUMN contact_id TEXT;
CREATE INDEX IF NOT EXISTS idx_chat_contact ON chat_messages (to_user, contact_id);
