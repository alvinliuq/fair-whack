-- Badges and points (phase 1, 4 Dec). Badges are worked out from what people already do in the app (list, alerts,
-- shares, chats, reports); these tables only remember what was unlocked, the points ledger, daily opens and the
-- few things the server can't see on its own (Home Screen install, Fuel and Bills visits, profile at 80%).

-- One row per badge level reached. tier: 0 for one-off, limited and hidden badges; 1-4 = Bronze, Silver, Gold, Legend.
CREATE TABLE IF NOT EXISTS badge_unlocks (
  user_id      TEXT NOT NULL,
  badge_id     TEXT NOT NULL,
  tier         INTEGER NOT NULL DEFAULT 0,
  unlocked_at  TEXT NOT NULL,
  seen_at      TEXT,                  -- NULL until the "Badge unlocked" pop-up was shown
  PRIMARY KEY (user_id, badge_id, tier)
);

-- Who can see each badge (everyone | friends | me; no row = friends) and up to 3 pinned to the showcase.
CREATE TABLE IF NOT EXISTS badge_prefs (
  user_id    TEXT NOT NULL,
  badge_id   TEXT NOT NULL,
  vis        TEXT NOT NULL DEFAULT 'friends',
  pinned_at  TEXT,
  PRIMARY KEY (user_id, badge_id)
);

-- Points ledger. ref is unique per person, so an award is never counted twice
-- (badge:<id>:<tier>, day:<date>, d7:<date>, w4:<week> ...).
CREATE TABLE IF NOT EXISTS points_ledger (
  user_id     TEXT NOT NULL,
  ref         TEXT NOT NULL,
  pts         INTEGER NOT NULL,
  kind        TEXT NOT NULL,          -- badge | checkin | streak7 | week
  created_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, ref)
);

-- Daily check-in: one row per Melbourne day the app was opened.
CREATE TABLE IF NOT EXISTS user_checkins (
  user_id  TEXT NOT NULL,
  day      TEXT NOT NULL,             -- YYYY-MM-DD, Melbourne time
  PRIMARY KEY (user_id, day)
);

-- Things only the app can tell: pwa (opened from the Home Screen), fuel (Fuel page), route (a Fuel route),
-- bills (Bills savings estimate), profile80 (profile 80% complete). One row per kind per day.
CREATE TABLE IF NOT EXISTS user_events (
  user_id  TEXT NOT NULL,
  kind     TEXT NOT NULL,
  day      TEXT NOT NULL,
  PRIMARY KEY (user_id, kind, day)
);
