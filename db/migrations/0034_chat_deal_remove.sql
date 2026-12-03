-- Group owner removes a shared deal (3 Dec): its messages leave the chat for everyone; replies quoting it say so.
ALTER TABLE chat_messages ADD COLUMN removed_by TEXT;
