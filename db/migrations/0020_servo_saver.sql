-- FW2.x: Servo Saver (Service Victoria) fuel prices, copied a few times a day so the app reads them from here.
-- The Servo Saver Open Data API allows 10 requests a minute and its prices are about 24 hours old.
CREATE TABLE IF NOT EXISTS servo_station (
  id         TEXT PRIMARY KEY,  -- 'sv:' + Servo Saver station id
  name       TEXT NOT NULL,
  brand      TEXT,              -- brand name (from /fuel/reference-data/brands)
  address    TEXT,
  lat        REAL NOT NULL,
  lng        REAL NOT NULL,
  prices     TEXT NOT NULL,     -- JSON: { u91: { c: 189.9, at: '2026-11-30T…' }, … }
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS servo_station_lat ON servo_station (lat);
CREATE TABLE IF NOT EXISTS servo_meta (
  key   TEXT PRIMARY KEY,       -- 'ok_at', 'attempt_at', 'error', 'count'
  value TEXT
);
