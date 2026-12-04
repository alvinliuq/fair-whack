-- Profile photos (5 Dec). Made on the phone (square, 256px and 128px, WebP or JPEG, a few KB each) and kept here as
-- base64. users.avatar_v changes with every new photo, so pictures can be cached for good under /api/avatar/:id/:size?v=.
ALTER TABLE users ADD COLUMN avatar_v TEXT;
CREATE TABLE IF NOT EXISTS user_avatars (
  user_id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  big TEXT NOT NULL,
  small TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
