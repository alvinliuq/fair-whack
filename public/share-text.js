// Words for a shared product (3 Dec): used by the link card and poster (public/share-card.js), the public page
// (public/share.html) and the link-preview tags (shared/share-api.js). No store comparison is ever written here:
// a share shows the deal Fair Whack found at one store, with the date its price was read.

export const money = (c) => (c == null ? '' : `$${(c / 100).toFixed(2)}`);

/** The deal in a snapshot { price, was, promoType }: null without a confirmed price. */
export function dealOf(s) {
  if (!s || s.price == null) return null;
  if (!s.was || s.was <= s.price) return { special: false };
  const save = s.was - s.price;
  const pct = Math.round((save * 100) / s.was);
  const half = s.promoType === 'half_price' || (pct >= 49 && pct <= 51);
  return {
    special: true, save, pct, half,
    en: half ? 'HALF PRICE' : `${pct}% OFF`,
    zh: half ? '半价' : `${zhe(pct)}折`,
  };
}
// 40% off = 6折, 35% off = 6.5折.
const zhe = (pct) => String(Math.round(100 - pct) / 10);

const TZ = 'Australia/Melbourne';
export function asOf(iso, lang = 'en') {
  if (!iso) return '';
  const d = new Date(iso);
  if (lang === 'zh') {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-AU', { timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d).map((x) => [x.type, x.value]));
    return `${p.year}年${Number(p.month)}月${Number(p.day)}日`;
  }
  return new Intl.DateTimeFormat('en-AU', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }).format(d);
}

export const firstName = (n) => String(n || '').trim().split(/\s+/)[0] || 'A friend';

/** Link-preview title and description (iMessage, WhatsApp, Messenger…). */
export function previewText(s, from, store) {
  const d = dealOf(s);
  const who = firstName(from);
  const title = d?.special ? `${who} shared a deal: ${d.half ? 'Half price' : `${d.pct}% off`} ${s.name}` : `${who} shared ${s.name}`;
  const price = d ? (d.special ? `${money(s.price)} (was ${money(s.was)}, save ${money(d.save)})` : money(s.price)) : '';
  const description = [store, price, s.priceAt && d ? `price as of ${asOf(s.priceAt)}` : ''].filter(Boolean).join(' · ')
    + `. Join Fair Whack and save with ${who}!`;
  return { title, description };
}
