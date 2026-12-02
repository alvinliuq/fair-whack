-- 2 Dec: products on people's lists are checked against the retailer's own page (live price).
-- verified_at: last live check; verify_status: ok | changed | gone | failed | unverifiable.
ALTER TABLE retailer_product ADD COLUMN verified_at TEXT;
ALTER TABLE retailer_product ADD COLUMN verify_status TEXT;
