-- Share outside the app (3 Dec): a product shared as a link card (iMessage, WhatsApp, Messenger…) or a poster (WeChat,
-- RED). Each share gets a short public page /s/<id> with link-preview tags. The price is a snapshot taken when shared,
-- printed on the card with its date; the page shows today's price. No store comparison is ever shown on a share.
CREATE TABLE IF NOT EXISTS share_links (
  id            TEXT PRIMARY KEY,      -- short code in /s/<id>
  user_id       TEXT NOT NULL,         -- who shared it
  product_id    TEXT NOT NULL,
  name          TEXT,
  retailer      TEXT,
  image_url     TEXT,
  price_cents   INTEGER,               -- NULL when the price was not confirmed: the card then shows no price
  was_cents     INTEGER,               -- set only when on special
  promo_type    TEXT,
  price_at      TEXT,                  -- when that price was read at the store
  card_mime     TEXT,                  -- link-preview image (1200x630) drawn in the app, base64
  card_data     TEXT,
  opens         INTEGER NOT NULL DEFAULT 0,
  friend_adds   INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_share_links_user ON share_links (user_id, product_id, created_at);
