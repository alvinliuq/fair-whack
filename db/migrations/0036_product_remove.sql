-- Admin removes a product that is no longer sold (4 Dec, from Price reports or the product page).
-- A removed product leaves search, Browse, Home, deals and comparisons; pipeline runs never bring it back
-- (only Admin's "Put back" does). People who had it on My List see it as no longer sold.
ALTER TABLE retailer_product ADD COLUMN removed_at TEXT;
ALTER TABLE retailer_product ADD COLUMN removed_by TEXT;
