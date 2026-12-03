// Share outside the app (3 Dec): a product sent as a link card (iMessage, WhatsApp, Messenger…) or as a poster
// (WeChat, RED). Registered from shared/api.js with its helpers.
//
// Rules (agreed 3 Dec):
//   - A share shows the deal Fair Whack found at ONE store: never a comparison with other stores.
//   - The price is a snapshot taken when shared, printed with its date. Only a confirmed price (read at the store in
//     the last 24 hours, re-checked live here when older) is printed; otherwise the card shows no price.
//   - Whoever opens the link sees today's price on the public page /s/<id>.
//   - Joining from a share, or scanning the QR code on it, sends the sharer a friend request (they still accept).
import { RETAILER_INFO } from './retailers.js';
import { previewText } from '../public/share-text.js';

const CODE_CHARS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const shortCode = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
const REUSE_MS = 24 * 3600000;
const CARD_MAX_BYTES = 700000;

export function registerShareRoutes(d) {
  const { route, json, HttpError, body, nowIso, COLS, pub, ACT, ensureSocial, requestFriend, readSession, verifyOne } = d;
  const storeName = (r) => RETAILER_INFO[r]?.name || r;

  async function productRow(env, id) {
    return env.DB.prepare(`SELECT ${COLS} FROM retailer_product WHERE id = ? AND ${ACT}`).bind(id).first();
  }

  /** The price to print: only a confirmed one, and the was-price only when on special. */
  function snapshotOf(p) {
    if (!p.trusted || !p.inStock || p.effective == null) return { price: null, was: null, promoType: null, priceAt: null };
    const special = p.special && p.saving > 0;
    return { price: p.effective, was: special ? p.was : null, promoType: special ? p.promoType : null, priceAt: p.checkedAt };
  }

  const linkOut = (l, me, origin) => ({
    id: l.id,
    url: `${origin}/s/${l.id}`,
    hasCard: !!l.has_card,
    from: { name: me.name, code: me.friend_code },
    snapshot: { name: l.name, retailer: l.retailer, store: storeName(l.retailer), image: l.image_url, price: l.price_cents, was: l.was_cents, promoType: l.promo_type, priceAt: l.price_at },
  });

  // Make (or reuse) the share link for a product. The app then draws the card and uploads it before sharing.
  route('POST', '/api/share-links', async ({ env, user, request, url }) => {
    const b = await body(request);
    let row = await productRow(env, String(b.product_id || ''));
    if (!row) throw new HttpError(404, 'Product not found');
    let p = pub(row);
    if (!p.trusted) {
      // Older than a day: read the price at the store now, so the card never prints a stale price.
      await verifyOne(env, row).catch(() => null);
      row = (await productRow(env, row.id)) || row;
      p = pub(row);
    }
    const s = snapshotOf(p);
    const me = await ensureSocial(env, user);
    const since = new Date(Date.now() - REUSE_MS).toISOString();
    let link = await env.DB.prepare(`SELECT *, card_data IS NOT NULL AS has_card FROM share_links
        WHERE user_id = ? AND product_id = ? AND created_at > ? AND price_cents IS ? AND was_cents IS ? ORDER BY created_at DESC LIMIT 1`)
      .bind(me.id, row.id, since, s.price, s.was).first();
    if (!link) {
      link = { id: shortCode(), name: row.name, retailer: row.retailer, image_url: row.image_url, price_cents: s.price, was_cents: s.was, promo_type: s.promoType, price_at: s.priceAt, has_card: 0 };
      await env.DB.prepare(`INSERT INTO share_links (id, user_id, product_id, name, retailer, image_url, price_cents, was_cents, promo_type, price_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(link.id, me.id, row.id, link.name, link.retailer, link.image_url, s.price, s.was, s.promoType, s.priceAt, nowIso()).run();
    }
    return json(linkOut(link, me, url.origin));
  });

  async function ownLink(env, user, id) {
    const l = await env.DB.prepare('SELECT * FROM share_links WHERE id = ?').bind(id).first();
    if (!l || l.user_id !== user.id) throw new HttpError(404, 'Not found');
    return l;
  }

  // The link-preview image drawn in the app (1200x630 JPEG or PNG).
  route('PUT', '/api/share-links/:id/card', async ({ env, user, request, params }) => {
    await ownLink(env, user, params.id);
    const { dataUrl } = await body(request);
    const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw new HttpError(400, 'Send a JPEG or PNG image');
    if (Math.floor(m[2].length * 3 / 4) > CARD_MAX_BYTES) throw new HttpError(400, 'Image too large');
    await env.DB.prepare('UPDATE share_links SET card_mime = ?, card_data = ? WHERE id = ?').bind(m[1], m[2], params.id).run();
    return json({ ok: true });
  });

  // The product photo, served from our own address so the app can draw it on the card (shops don't allow that directly).
  route('GET', '/api/share-links/:id/photo', async ({ env, user, params }) => {
    const l = await ownLink(env, user, params.id);
    if (!/^https?:\/\//i.test(l.image_url || '')) throw new HttpError(404, 'No photo');
    const r = await fetch(l.image_url, { headers: { Accept: 'image/*', 'User-Agent': 'Mozilla/5.0 (compatible; FairWhack/1.0)' } }).catch(() => null);
    const type = r?.headers.get('Content-Type') || '';
    if (!r?.ok || !type.startsWith('image/')) throw new HttpError(404, 'Photo not available');
    const buf = await r.arrayBuffer();
    if (buf.byteLength > 5e6) throw new HttpError(404, 'Photo too large');
    return new Response(buf, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=3600' } });
  });

  // ----- public: the page behind /s/<id> -----
  route('GET', '/api/public/share/:id/card', async ({ env, params }) => {
    const l = await env.DB.prepare('SELECT card_mime, card_data FROM share_links WHERE id = ?').bind(params.id).first();
    if (!l?.card_data) return new Response('Not found', { status: 404 });
    const bin = Uint8Array.from(atob(l.card_data), (ch) => ch.charCodeAt(0));
    return new Response(bin, { headers: { 'Content-Type': l.card_mime, 'Cache-Control': 'public, max-age=31536000, immutable' } });
  }, { public: true });

  route('GET', '/api/public/share/:id', async ({ env, params, request }) => {
    const l = await env.DB.prepare(`SELECT s.*, u.name AS from_name, u.friend_code AS from_code FROM share_links s JOIN users u ON u.id = s.user_id WHERE s.id = ?`).bind(params.id).first();
    if (!l) return json({ error: 'This share link is not valid' }, 404);
    await env.DB.prepare('UPDATE share_links SET opens = opens + 1 WHERE id = ?').bind(l.id).run().catch(() => {});
    // Today's price: what we hold now, printed only when confirmed (no paid check for page visitors).
    const row = await productRow(env, l.product_id);
    const now = row ? snapshotOf(pub(row)) : null;
    // Someone signed in on this browser: are they friends with the sharer yet?
    const viewerId = await readSession(env, request).catch(() => null);
    let viewer = null;
    if (viewerId) {
      // People you may know: who opened whose share link.
      if (viewerId !== l.user_id) await env.DB.prepare('INSERT OR IGNORE INTO share_link_views (link_id, user_id, owner_id, created_at) VALUES (?, ?, ?, ?)').bind(l.id, viewerId, l.user_id, nowIso()).run().catch(() => {});
      const pair = viewerId < l.user_id ? `${viewerId}|${l.user_id}` : `${l.user_id}|${viewerId}`;
      const f = viewerId === l.user_id ? null : await env.DB.prepare('SELECT status, requested_by FROM friendships WHERE pair = ?').bind(pair).first();
      viewer = { self: viewerId === l.user_id, friend: !f ? 'none' : f.status === 'accepted' ? 'friends' : f.status === 'pending' && f.requested_by === viewerId ? 'requested' : 'none' };
    }
    return json({
      id: l.id,
      from: { name: l.from_name, code: l.from_code },
      product: { id: l.product_id, name: l.name, retailer: l.retailer, store: storeName(l.retailer), image: l.image_url, available: !!row },
      shared: { price: l.price_cents, was: l.was_cents, promoType: l.promo_type, priceAt: l.price_at },
      now,
      viewer,
      // Beta (3 Dec): the invite code is shown to visitors who aren't signed in, so friends can join straight away.
      inviteCode: viewer ? null : (env.INVITE_CODE || null),
    });
  }, { public: true });

  // Signed-in visitor taps "Add <name> as a friend", or opened the page from the QR code (?add=1).
  route('POST', '/api/share-links/:id/friend', async ({ env, user, params }) => {
    const l = await env.DB.prepare('SELECT user_id FROM share_links WHERE id = ?').bind(params.id).first();
    if (!l) throw new HttpError(404, 'Not found');
    if (l.user_id === user.id) return json({ ok: true, status: 'self' });
    const them = await env.DB.prepare('SELECT id, name, handle FROM users WHERE id = ?').bind(l.user_id).first();
    if (!them) throw new HttpError(404, 'Not found');
    const status = await requestFriend(env, user, them);
    await env.DB.prepare('UPDATE share_links SET friend_adds = friend_adds + 1 WHERE id = ?').bind(params.id).run().catch(() => {});
    return json({ ok: true, status, name: them.name });
  });
}

/**
 * The HTML of /s/<id>: the page template (public/share.html) with link-preview tags filled in.
 * Used by the Cloudflare Pages Function functions/s/[id].js and the local dev server.
 */
export async function renderSharePage(env, id, origin, template) {
  const l = /^[A-Za-z0-9]{4,16}$/.test(id)
    ? await env.DB.prepare('SELECT s.*, u.name AS from_name FROM share_links s JOIN users u ON u.id = s.user_id WHERE s.id = ?').bind(id).first().catch(() => null)
    : null;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let tags;
  if (l) {
    const snap = { name: l.name, price: l.price_cents, was: l.was_cents, promoType: l.promo_type, priceAt: l.price_at };
    const { title, description } = previewText(snap, l.from_name, RETAILER_INFO[l.retailer]?.name || l.retailer);
    const image = l.card_data ? `${origin}/api/public/share/${l.id}/card` : `${origin}/icons/icon-1024.png`;
    tags = `<title>${esc(title)}</title>
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Fair Whack">
  <meta property="og:url" content="${esc(`${origin}/s/${l.id}`)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:image" content="${esc(image)}">
  ${l.card_data ? '<meta property="og:image:width" content="1200">\n  <meta property="og:image:height" content="630">' : ''}
  <meta name="twitter:card" content="${l.card_data ? 'summary_large_image' : 'summary'}">
  <meta name="description" content="${esc(description)}">`;
  } else {
    tags = '<title>Fair Whack</title>\n  <meta property="og:title" content="Fair Whack">';
  }
  return template.replace(/<title>[^<]*<\/title>/, '').replace('<!--OG-->', tags);
}
