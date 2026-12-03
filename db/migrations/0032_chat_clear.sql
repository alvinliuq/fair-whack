-- Chats → swipe left → delete (3 Dec): the chat leaves my Chats list and its history is gone for me. It comes back
-- only when either of us sends something new. Messages both people have deleted are removed for good.
ALTER TABLE chat_reads ADD COLUMN cleared_at TEXT;
