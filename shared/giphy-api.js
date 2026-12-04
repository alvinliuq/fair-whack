// Chat stickers and GIFs from GIPHY (4 Dec). The key lives on the server only (GIPHY_API_KEY, a Cloudflare secret
// set from the GitHub secret at deploy); without it the sticker button simply doesn't show.
//
// GET /api/giphy?type=stickers|gifs&q=&offset=  — trending when q is empty, otherwise search.
// The beta key allows 100 calls an hour for the whole app, so answers are cached at the edge (search 1 hour,
// trending 10 minutes): the same search by anyone costs one call. The panel shows 100px previews (fast to load). Content is limited to the "pg" rating.
// Sending one is POST /api/conv/:key { gif: { id, url, w, h, sticker, title } } (shared/convo-api.js).
const LIMIT = 24;
const RATING = 'pg';

/** Only GIPHY's own image addresses can be sent as a sticker/GIF message. */
export function cleanGif(g) {
  if (!g || typeof g !== 'object') return null;
  const id = String(g.id || '');
  const url = String(g.url || '');
  const w = Math.round(Number(g.w)), h = Math.round(Number(g.h));
  if (!/^[A-Za-z0-9]{1,40}$/.test(id)) return null;
  if (!/^https:\/\/(media\d*|i)\.giphy\.com\/[A-Za-z0-9_./-]+\.(gif|webp)(\?[A-Za-z0-9=&_.-]*)?$/.test(url)) return null;
  if (!(w > 0 && w <= 1000 && h > 0 && h <= 1000)) return null;
  return { id, url, w, h, s: g.sticker ? 1 : 0, t: String(g.title || '').replace(/\s+/g, ' ').trim().slice(0, 80) };
}

/** A GIPHY result → what the app needs (200px-wide version, webp when there is one). */
function pick(x) {
  const im = x.images?.fixed_width || {};
  const sm = x.images?.fixed_width_small || {};
  const url = im.webp || im.url;
  if (!url) return null;
  // The panel shows the small (100px) version so it fills fast; the message itself uses the 200px one.
  const preview = (sm.webp || sm.url || url).replace(/^http:/, 'https:');
  return { id: x.id, title: (x.title || '').replace(/\s+GIF.*$/i, '').replace(/\s+Sticker.*$/i, '').trim(), url: url.replace(/^http:/, 'https:'), preview, w: Number(im.width) || 200, h: Number(im.height) || 200 };
}

export function registerGiphyRoutes({ route, json, HttpError }) {
  route('GET', '/api/giphy', async ({ env, request }) => {
    if (!env.GIPHY_API_KEY) throw new HttpError(404, 'Stickers are not set up');
    const u = new URL(request.url);
    const type = u.searchParams.get('type') === 'gifs' ? 'gifs' : 'stickers';
    const q = (u.searchParams.get('q') || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 50);
    const offset = Math.max(0, Math.min(480, Math.floor(Number(u.searchParams.get('offset')) || 0)));
    const p = new URLSearchParams({ api_key: env.GIPHY_API_KEY, limit: String(LIMIT), offset: String(offset), rating: RATING, bundle: 'messaging_non_clips' });
    if (q) { p.set('q', q); p.set('lang', 'en'); }
    const api = `https://api.giphy.com/v1/${type}/${q ? 'search' : 'trending'}?${p}`;
    // Edge cache keyed without the key (and without anything about the person asking).
    const cacheKey = new Request(`https://giphy.cache/${type}/${q ? 's' : 't'}/${encodeURIComponent(q)}/${offset}`);
    const cache = typeof caches !== 'undefined' ? caches.default : null;
    const hit = cache && await cache.match(cacheKey).catch(() => null);
    if (hit) return json(await hit.json());
    let r;
    try { r = await fetch(api, { headers: { Accept: 'application/json' } }); } catch { throw new HttpError(502, 'Stickers are not available right now'); }
    if (r.status === 429) throw new HttpError(429, 'Too many sticker searches right now. Try again in a few minutes.');
    if (!r.ok) throw new HttpError(502, 'Stickers are not available right now');
    const d = await r.json();
    const items = (d.data || []).map(pick).filter(Boolean);
    const total = d.pagination?.total_count ?? items.length;
    const out = { type, q, offset, items, more: offset + LIMIT < Math.min(total, 500) && items.length > 0 };
    if (cache) await cache.put(cacheKey, new Response(JSON.stringify(out), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${q ? 3600 : 600}` } })).catch(() => {});
    return json(out);
  });
}
