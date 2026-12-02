// Cloudflare Pages Function: /s/<id>, a product shared outside the app (3 Dec). Serves public/share.html with the
// link-preview tags (title, description, card image) filled in, so iMessage, WhatsApp and Messenger show the card.
import { renderSharePage } from '../../shared/share-api.js';

export async function onRequestGet({ request, env, params }) {
  const url = new URL(request.url);
  let t = await env.ASSETS.fetch(new URL('/share', url.origin));
  if (t.status >= 300 && t.status < 400 && t.headers.get('Location')) t = await env.ASSETS.fetch(new URL(t.headers.get('Location'), url.origin));
  const html = await renderSharePage(env, String(params.id || ''), url.origin, await t.text());
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
