// Live price check for products on people's lists (2 Dec): read the product's own page at the retailer and take
// the public price from it, so My List never shows a price the shop no longer charges.
//
// How a page is read (cheapest first):
//   1. fetched directly from Cloudflare (free) — many shops answer;
//   2. through Zyte as plain HTML (about US$0.002, recorded at that estimate);
//   3. through Zyte with a browser (about US$0.012) for shops whose price only appears once the page runs.
// The price comes from the page's schema.org Product data (offers.price). Member-only prices
// (priceSpecification with validForMemberTier, e.g. Petbarn's member price) are ignored on purpose: the public
// price is what anyone pays. Pages without that data fall back to itemprop="price" / product:price:amount.

export const VERIFY_TTL_MS = 60 * 60 * 1000; // a product checked in the last hour is not checked again (was 15 min until 2 Dec)

// Shops whose product pages only carry a price after the page runs: go straight to the browser step if direct fails.
const BROWSER_FIRST = new Set(['decathlon', 'ebgames', 'peto', 'petcircle']);
// Shops with no product page of our own to read (Kmart comes from Google Shopping and links to a search page).
export const UNVERIFIABLE = new Set(['kmart']);

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const isType = (o, t) => { const ty = o && o['@type']; return Array.isArray(ty) ? ty.includes(t) : ty === t; };
const OUT = /OutOfStock|SoldOut|Discontinued/i;

/** Every Product in the page's JSON-LD that has its own offer: [{ sku, url, name, size, price, inStock }]. */
export function ldProducts(html) {
  const out = [];
  const blocks = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi) || [];
  const seen = new Set();
  const walk = (o) => {
    if (!o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if ((isType(o, 'Product') || isType(o, 'IndividualProduct')) && o.offers) {
      const offers = (Array.isArray(o.offers) ? o.offers : [o.offers]).filter(Boolean);
      const prices = [], avail = [];
      for (const of of offers) {
        if (isType(of, 'AggregateOffer')) {
          const lo = num(of.lowPrice), hi = num(of.highPrice);
          if (lo != null && (hi == null || hi === lo)) prices.push(lo); else if (lo != null) prices.push(NaN); // a range: not one price
        } else {
          const p = num(of.price);
          if (p != null) prices.push(p);
        }
        if (of.availability) avail.push(String(of.availability));
      }
      const distinct = [...new Set(prices)];
      out.push({
        sku: o.sku != null ? String(o.sku) : null,
        url: typeof o.url === 'string' ? o.url : (offers[0] && typeof offers[0].url === 'string' ? offers[0].url : null),
        name: typeof o.name === 'string' ? o.name : '',
        size: typeof o.size === 'string' ? o.size : '',
        price: distinct.length === 1 && Number.isFinite(distinct[0]) ? distinct[0] : null,
        inStock: avail.length ? !avail.every((a) => OUT.test(a)) : null,
      });
    }
    for (const k of Object.keys(o)) if (k !== 'offers' && typeof o[k] === 'object') walk(o[k]);
  };
  for (const b of blocks) {
    const body = b.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '').trim();
    try { walk(JSON.parse(body)); } catch { /* a broken block is skipped */ }
  }
  return out;
}

/** itemprop="price" or product:price:amount, for pages without JSON-LD offers (EB Games, PetO). */
export function metaPrice(html) {
  const pats = [
    /<meta[^>]+itemprop=["']price["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*itemprop=["']price["']/i,
    /<meta[^>]+property=["']product:price:amount["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']product:price:amount["']/i,
    /itemprop=["']price["'][^>]*content=["']([^"']+)["']/i,
  ];
  for (const re of pats) { const m = html.match(re); const p = m && num(m[1]); if (p != null) return p; }
  return null;
}

const tail = (u) => { try { return new URL(u).pathname.replace(/\/+$/, '').toLowerCase(); } catch { return String(u || '').toLowerCase(); } };
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9.]/g, '');

/**
 * The live public price for one of our products from its page's HTML.
 * product: { id, product_url, size_text, name }. Returns { price (dollars), inStock } or null when the page gives
 * no single clear price for this product (then nothing is changed).
 */
export function readLivePrice(html, product) {
  const cands = ldProducts(html).filter((c) => c.price != null);
  let pick = null;
  if (cands.length === 1) pick = cands[0];
  else if (cands.length > 1) {
    const prices = new Set(cands.map((c) => c.price));
    const ourPath = tail(product.product_url);
    const ourKey = String(product.id || '').split(':').slice(1).join(':').toLowerCase();
    pick = cands.find((c) => c.url && tail(c.url) === ourPath)
      || cands.find((c) => c.sku && ourKey && (ourKey === c.sku.toLowerCase() || ourKey.endsWith(c.sku.toLowerCase())))
      || (product.size_text && cands.filter((c) => squash(`${c.size} ${c.name}`).includes(squash(product.size_text))).length === 1
        ? cands.find((c) => squash(`${c.size} ${c.name}`).includes(squash(product.size_text))) : null)
      || (prices.size === 1 ? cands[0] : null); // several variants at one price: that price
  }
  if (pick) return { price: pick.price, inStock: pick.inStock };
  if (cands.length > 1) return null; // several sizes at different prices and none is clearly ours
  const m = metaPrice(html);
  return m != null ? { price: m, inStock: null } : null;
}

/** "Was $x" next to the price, when the page shows one (most shops print it as text). */
export function wasPrice(html) {
  const text = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/\s+/g, ' ');
  const m = text.match(/\bWas\s*:?\s*\$\s?(\d[\d,]*(?:\.\d{2})?)/i);
  return m ? num(m[1]) : null;
}

// ---------- fetching ----------

async function direct(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-AU,en;q=0.9' }, signal: AbortSignal.timeout(8000) });
    const html = res.ok ? await res.text() : '';
    return { status: res.status, html, finalUrl: res.url };
  } catch (e) { return { status: 0, html: '', error: e.message }; }
}

async function viaZyte(env, url, browser) {
  try {
    const res = await fetch('https://api.zyte.com/v1/extract', {
      method: 'POST',
      headers: { Authorization: `Basic ${btoa(`${env.ZYTE_API_KEY}:`)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(browser ? { url, browserHtml: true, geolocation: 'AU' } : { url, httpResponseBody: true, geolocation: 'AU' }),
      signal: AbortSignal.timeout(browser ? 40000 : 20000),
    });
    const data = await res.json().catch(() => ({}));
    const status = data.statusCode || (res.ok ? 200 : res.status);
    let html = '';
    if (browser) html = data.browserHtml || '';
    else if (data.httpResponseBody) {
      const bin = atob(data.httpResponseBody);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      html = new TextDecoder('utf-8').decode(bytes);
    }
    // Zyte charges only for successful responses.
    return { status, html, charged: res.ok, detail: res.ok ? null : (data.detail || data.title || `HTTP ${res.status}`) };
  } catch (e) { return { status: 0, html: '', charged: false, detail: e.message }; }
}

export const ZYTE_COST = { http: 0.002, browser: 0.012 };
const goneStatus = (s) => s === 404 || s === 410;

/**
 * Check one product. allowZyte: false when the month's Zyte budget is used up (direct fetch only).
 * Returns { status: 'ok'|'gone'|'failed'|'unverifiable', price?, inStock?, was?, how, costUsd }.
 */
export async function checkProduct(env, product, { allowZyte = true } = {}) {
  if (UNVERIFIABLE.has(product.retailer) || !/^https?:\/\//.test(product.product_url || '') || /[?&]searchTerm=/.test(product.product_url)) {
    return { status: 'unverifiable', how: 'none', costUsd: 0 };
  }
  const url = product.product_url;
  let cost = 0;
  const attempts = [];
  if (!BROWSER_FIRST.has(product.retailer)) attempts.push('direct');
  if (allowZyte && env.ZYTE_API_KEY) {
    if (!BROWSER_FIRST.has(product.retailer)) attempts.push('zyte');
    attempts.push('zyte-browser');
  }
  if (BROWSER_FIRST.has(product.retailer) && !attempts.length) attempts.push('direct');
  let lastStatus = 0;
  const trail = [];
  for (const how of attempts) {
    const r = how === 'direct' ? await direct(url) : await viaZyte(env, url, how === 'zyte-browser');
    if (r.charged) cost += how === 'zyte-browser' ? ZYTE_COST.browser : ZYTE_COST.http;
    lastStatus = r.status;
    trail.push(`${how}:${r.status}:${r.html ? r.html.length : 0}${r.detail ? `:${String(r.detail).slice(0, 60)}` : ''}${r.html && !/ld\+json/i.test(r.html) ? ':no-ld' : ''}`);
    if (goneStatus(r.status) && how !== 'direct') return { status: 'gone', how, costUsd: cost };
    if (goneStatus(r.status) && how === 'direct') continue; // a 404 to Cloudflare may be a block page: confirm via Zyte
    // Sent back to the shop's home page: the product has been taken down.
    if (how === 'direct' && r.finalUrl && tail(r.finalUrl) === '' && tail(url) !== '') return { status: 'gone', how, costUsd: cost };
    if (!r.html) continue;
    const live = readLivePrice(r.html, product);
    if (live) return { status: 'ok', price: live.price, inStock: live.inStock, was: wasPrice(r.html), how, costUsd: cost };
  }
  return { status: 'failed', how: attempts.at(-1) || 'none', costUsd: cost, httpStatus: lastStatus, trail: trail.join(' ') };
}

/**
 * What the product row should become after a live price (cents). Keeps a special only when the live price is
 * still below the was-price; a page "Was $x" above the live price starts one.
 */
export function applyLive(p, liveCents, wasCents) {
  const same = p.cur_price_cents != null && Math.abs(p.cur_price_cents - liveCents) <= 1;
  if (same) return { changed: false };
  let was = null;
  if (wasCents && wasCents > liveCents * 1.01) was = wasCents;
  else if (p.cur_was_cents && p.cur_was_cents > liveCents * 1.01) was = p.cur_was_cents;
  const special = was != null;
  const half = special && liveCents * 2 <= was + 2;
  return {
    changed: true,
    cur_price_cents: liveCents,
    cur_was_cents: was,
    cur_is_special: special ? 1 : 0,
    cur_promo_type: special ? (half ? 'half_price' : (p.cur_promo_type && p.cur_promo_type !== 'multibuy' ? p.cur_promo_type : 'other')) : null,
    cur_promo_text: special ? (half ? '1/2 PRICE' : `Save $${((was - liveCents) / 100).toFixed(2)}`) : null,
  };
}

/** Is a live price believable next to what we had? A misread page (a finance figure, a bundle) is not applied. */
export function plausible(oldCents, liveCents) {
  if (!liveCents || liveCents <= 0 || liveCents > 10000000) return false;
  if (!oldCents) return true;
  return liveCents >= oldCents * 0.15 && liveCents <= oldCents * 8;
}
