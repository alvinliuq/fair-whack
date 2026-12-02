-- 2 Dec accuracy spot-check: Harvey Norman's OPPO A6 5G showed $30 (was $367) — a misread figure, not the price.
-- Any current price under 15% of its was-price is treated the same way: the price is cleared, so the product is
-- hidden from browse and search until a run reads its real price. Price history is kept (nothing deleted).
UPDATE retailer_product SET cur_price_cents = NULL, cur_was_cents = NULL, cur_is_special = 0, cur_promo_text = NULL, cur_promo_type = NULL, cur_unit_cents = NULL, price_flag = 'anomaly'
  WHERE cur_price_cents IS NOT NULL AND cur_was_cents IS NOT NULL AND cur_was_cents > 0 AND cur_price_cents < cur_was_cents * 0.15;
