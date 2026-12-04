-- Group photos (5 Dec): set by the group owner; stored with profile photos in user_avatars under the key "g:<group id>".
ALTER TABLE chat_groups ADD COLUMN avatar_v TEXT;
