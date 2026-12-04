-- Badge page speed (4 Dec): lookups the badge page makes for each person.
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users (referred_by);
CREATE INDEX IF NOT EXISTS idx_match_candidate_reported_by ON match_candidate (reported_by);
CREATE INDEX IF NOT EXISTS idx_chat_groups_created_by ON chat_groups (created_by);
