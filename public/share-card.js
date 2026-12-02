// Share outside the app (3 Dec): draws the link-preview card (1200x630, iMessage / WhatsApp / Messenger…) and the
// poster (1080x1800, WeChat / RED) for a shared product. Design agreed 3 Dec: Grape purple card, the sharer's capsule
// top left, "Join / Fair Whack / & save with / <Name>!" stacked large, a QR code to add the sharer, and the product
// as a Home-style card (photo, discount tag, price, was price, Save). One store only, never a comparison.
import { dealOf, money, asOf, firstName } from './share-text.js?v=1';

const C = { pine: '#5B2BE0', deep: '#2E1270', lime: '#C8F169', ink: '#1B1530', ink3: '#6E6880', paper: '#F6F3FF', lilac: '#EEE7FB', red: '#E8341C', white: '#FFFFFF' };
const DISPLAY = "'Bricolage Grotesque', 'DM Sans', 'PingFang SC', 'Microsoft YaHei', sans-serif";
const TEXT = "'DM Sans', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
const font = (w, px, fam = TEXT) => `${w} ${Math.round(px)}px ${fam}`;

// The Fair Whack mark (public/icons/favicon.svg), drawn in a box of `size` px.
const STAR = new Path2D('M76 59L89 79L111 66L108 91L132 101L113 115L124 138L99 134L88 157L76 136L52 145L58 119L36 106L58 92L52 68Z');
const ARROW = new Path2D('M84 82v37M69 106l15 16 15-16');
function mark(g, x, y, size, fill, stroke) {
  g.save(); g.translate(x, y); g.scale(size / 100, size / 100); g.translate(-34, -57);
  g.fillStyle = fill; g.fill(STAR);
  g.strokeStyle = stroke; g.lineWidth = 7; g.lineCap = 'round'; g.lineJoin = 'round'; g.stroke(ARROW);
  g.restore();
}

function rr(g, x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

/** Shrink a font until the text fits maxW. */
function fit(g, text, weight, px, maxW, fam = TEXT, min = 10) {
  let s = px;
  for (; s > min; s -= 2) { g.font = font(weight, s, fam); if (g.measureText(text).width <= maxW) break; }
  return s;
}

/** Wrap text into at most maxLines lines (words in English, characters in Chinese); the last line gets "…". */
function wrap(g, text, maxW, maxLines) {
  const parts = String(text).match(/[⺀-鿿＀-￯　-〿]|[^\s⺀-鿿＀-￯　-〿]+\s*|\s+/g) || [];
  const lines = []; let cur = '';
  for (const w of parts) {
    if (g.measureText(cur + w).width <= maxW || !cur) cur += w;
    else { lines.push(cur.trimEnd()); cur = w.trimStart(); }
  }
  if (cur) lines.push(cur.trimEnd());
  if (lines.length > maxLines) {
    const keep = lines.slice(0, maxLines);
    let last = keep[maxLines - 1];
    while (last && g.measureText(`${last}…`).width > maxW) last = last.slice(0, -1);
    keep[maxLines - 1] = `${last.trimEnd()}…`;
    return keep;
  }
  return lines;
}

function drawQr(g, qr, x, y, size, dark) {
  const n = qr.getModuleCount(), cell = size / n;
  g.fillStyle = dark;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect(x + c * cell, y + r * cell, Math.ceil(cell), Math.ceil(cell));
}

function contain(g, img, x, y, w, h) {
  if (!img) return;
  const k = Math.min(w / img.width, h / img.height);
  const dw = img.width * k, dh = img.height * k;
  g.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/** The product as a Home-style card: photo with the discount tag, store, name, price, was price, Save. */
function productCard(g, s, img, x, y, w, h, k, lang) {
  const deal = dealOf(s);
  g.save();
  g.shadowColor = 'rgba(27,21,48,0.18)'; g.shadowBlur = 24 * k; g.shadowOffsetY = 6 * k;
  rr(g, x, y, w, h, 26 * k); g.fillStyle = C.white; g.fill();
  g.restore();
  g.save(); rr(g, x, y, w, h, 26 * k); g.clip();
  const ph = Math.round(h * 0.56);
  g.fillStyle = C.paper; g.fillRect(x, y, w, ph);
  contain(g, img, x + w * 0.12, y + ph * 0.08, w * 0.76, ph * 0.84);
  if (deal?.special) {
    const tag = lang === 'zh' ? `${deal.zh} ${deal.en}` : deal.en;
    g.font = font(800, 26 * k);
    const tw = g.measureText(tag).width + 32 * k;
    rr(g, x + 18 * k, y + 18 * k, tw, 46 * k, 10 * k); g.fillStyle = C.red; g.fill();
    g.fillStyle = C.white; g.textBaseline = 'middle'; g.fillText(tag, x + 34 * k, y + 41 * k);
  }
  g.restore();
  g.textBaseline = 'alphabetic';
  const px = x + 24 * k, maxW = w - 48 * k;
  let ty = y + ph + 38 * k;
  g.fillStyle = C.ink3; g.font = font(700, 18 * k); g.fillText(s.store || '', px, ty);
  g.fillStyle = C.ink; g.font = font(700, 24 * k);
  for (const line of wrap(g, s.name || '', maxW, 2)) { ty += 31 * k; g.fillText(line, px, ty); }
  ty += 64 * k;
  if (!deal) {
    g.fillStyle = C.pine; g.font = font(800, 30 * k, DISPLAY);
    g.fillText(lang === 'zh' ? '扫码查看今日价格' : 'See today’s price', px, ty - 14 * k);
    return;
  }
  g.fillStyle = C.pine; g.font = font(800, 54 * k, DISPLAY);
  const p = money(s.price); g.fillText(p, px, ty);
  let cx = px + g.measureText(p).width + 14 * k;
  if (deal.special) {
    g.fillStyle = C.ink3; g.font = font(600, 22 * k);
    const was = money(s.was); g.fillText(was, cx, ty);
    const ww = g.measureText(was).width;
    g.fillRect(cx, ty - 8 * k, ww, 2 * k);
    cx += ww + 14 * k;
    const save = `${lang === 'zh' ? '省' : 'Save'} ${money(deal.save)}`;
    g.font = font(800, 22 * k);
    const sw = g.measureText(save).width + 28 * k;
    let sx = cx, sy = ty - 30 * k;
    if (sx + sw > x + w - 20 * k) { sx = px; sy = ty + 14 * k; } // no room beside the price: next line
    rr(g, sx, sy, sw, 38 * k, 19 * k); g.fillStyle = C.lime; g.fill();
    g.fillStyle = C.ink; g.textBaseline = 'middle'; g.fillText(save, sx + 14 * k, sy + 20 * k); g.textBaseline = 'alphabetic';
  }
}

/** Link-preview card, 1200x630. */
export function drawLinkCard({ snapshot: s, from, qr, img }) {
  const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 630;
  const g = cv.getContext('2d');
  const who = firstName(from.name);
  g.fillStyle = C.pine; g.fillRect(0, 0, 1200, 630);
  const L = 56, R = 1200 - 44 - 386 - 40; // left column 56..730
  // Capsule: who shared it.
  g.font = font(700, 24);
  const cap = `${who} shared a deal with you`;
  const capW = Math.min(R - L, 8 + 52 + 12 + g.measureText(cap).width + 24);
  rr(g, L, 46, capW, 68, 34); g.fillStyle = C.deep; g.fill();
  g.beginPath(); g.arc(L + 34, 80, 26, 0, Math.PI * 2); g.fillStyle = C.lime; g.fill();
  g.fillStyle = C.deep; g.font = font(800, 26, DISPLAY); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(who.slice(0, 1).toUpperCase(), L + 34, 82);
  g.textAlign = 'left'; g.fillStyle = C.white; g.font = font(700, fit(g, cap, 700, 24, capW - 96)); g.fillText(cap, L + 72, 81);
  g.textBaseline = 'alphabetic';
  // "Join / Fair Whack / & save with / <Name>!"
  const qrSize = 128, nameMax = R - L - qrSize - 30;
  const nameText = `${who}!`;
  const nameSize = fit(g, nameText, 800, 104, nameMax, DISPLAY, 44);
  const block = 64 + 116 + 67 + 6 + nameSize;
  let y = 114 + Math.max(0, (560 - 114 - block) / 2);
  g.fillStyle = C.white; g.font = font(800, 64, DISPLAY); y += 58; g.fillText('Join', L, y);
  g.fillStyle = C.lime; g.font = font(800, fit(g, 'Fair Whack', 800, 116, R - L, DISPLAY), DISPLAY); y += 108; g.fillText('Fair Whack', L - 4, y);
  g.fillStyle = C.white; g.font = font(800, 64, DISPLAY); y += 66; g.fillText('& save with', L, y);
  g.font = font(800, nameSize, DISPLAY); y += 6 + nameSize * 0.92; g.fillText(nameText, L - 2, y);
  // QR code: scan to add the sharer (bottom right of the left column, level with the name).
  if (qr) {
    const qx = R - qrSize, qy = y - qrSize - 26;
    rr(g, qx - 3, qy - 3, qrSize + 6, qrSize + 6, 14); g.fillStyle = C.lime; g.fill();
    rr(g, qx, qy, qrSize, qrSize, 12); g.fillStyle = C.white; g.fill();
    drawQr(g, qr, qx + 8, qy + 8, qrSize - 16, C.deep);
    g.fillStyle = C.lime; g.font = font(800, fit(g, `Scan to add ${who}`, 800, 16, qrSize + 40)); g.textAlign = 'center';
    g.fillText(`Scan to add ${who}`, qx + qrSize / 2, qy + qrSize + 24); g.textAlign = 'left';
  }
  // Footer.
  mark(g, L, 572, 34, C.white, C.pine);
  g.fillStyle = C.white; g.font = font(800, 22, DISPLAY); g.fillText('Fair Whack', L + 44, 598);
  if (s.price != null && s.priceAt) { g.fillStyle = '#E6DBF6'; g.font = font(600, 16); g.textAlign = 'right'; g.fillText(`Price as of ${asOf(s.priceAt)}`, R, 596); g.textAlign = 'left'; }
  productCard(g, s, img, 770, 36, 386, 558, 1, 'en');
  return cv;
}

/** WeChat / RED poster, 1080x1800 (Chinese). */
export function drawPoster({ snapshot: s, from, qr, img }) {
  const W = 1080, H = 1800, k = 1.8, P = 58;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const who = firstName(from.name);
  g.fillStyle = '#F1EAFB'; g.fillRect(0, 0, W, H);
  // Header: who shared it.
  g.fillStyle = C.pine; g.fillRect(0, 0, W, 330);
  mark(g, P, 46, 54, C.white, C.pine);
  g.fillStyle = C.white; g.font = font(800, 36, DISPLAY); g.fillText('Fair Whack', P + 66, 86);
  g.beginPath(); g.arc(P + 65, 216, 65, 0, Math.PI * 2); g.fillStyle = C.lime; g.fill();
  g.fillStyle = C.deep; g.font = font(800, 60, DISPLAY); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(who.slice(0, 1).toUpperCase(), P + 65, 220);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillStyle = '#E6DBF6'; g.font = font(600, 31); g.fillText('你的好友', P + 160, 186);
  const head = `${who} 给你分享了一个好价`;
  g.fillStyle = C.white; g.font = font(800, fit(g, head, 800, 58, W - P - (P + 160)), DISPLAY); g.fillText(head, P + 160, 258);
  // Product card.
  const cardY = 330 + 44, cardH = 900;
  productCard(g, s, img, P, cardY, W - 2 * P, cardH, k, 'zh');
  // Call to action.
  const cta = `快来加入 Fair Whack，跟 ${who} 一起省钱！`;
  const ctaY = cardY + cardH + 36;
  // One line when it fits at a readable size (long names wrap onto two).
  const ctaSize = fit(g, cta, 800, 48, W - 2 * P - 72, DISPLAY, 34);
  g.font = font(800, ctaSize, DISPLAY);
  const lines = wrap(g, cta, W - 2 * P - 72, 2);
  const ctaH = 40 + lines.length * 62;
  rr(g, P, ctaY, W - 2 * P, ctaH, 32); g.fillStyle = C.lime; g.fill();
  g.fillStyle = C.ink; g.textAlign = 'center';
  lines.forEach((l, i) => g.fillText(l, W / 2, ctaY + 66 + i * 62));
  g.textAlign = 'left';
  // Footer: QR code (opens the deal and sends the friend request).
  const fy = H - 290;
  g.fillStyle = C.white; g.fillRect(0, fy, W, H - fy);
  const qs = 206, qx = P, qy = fy + 42;
  rr(g, qx, qy, qs, qs, 20); g.fillStyle = C.white; g.fill(); g.strokeStyle = '#E3D9F0'; g.lineWidth = 4; g.stroke();
  if (qr) drawQr(g, qr, qx + 12, qy + 12, qs - 24, C.ink);
  const tx = qx + qs + 36, tw = W - P - tx;
  g.fillStyle = C.ink; g.font = font(800, fit(g, `扫码看好价，加 ${who} 为好友`, 800, 38, tw)); g.fillText(`扫码看好价，加 ${who} 为好友`, tx, qy + 52);
  g.fillStyle = '#4A3D5C'; g.font = font(500, 27);
  let ly = qy + 100;
  for (const l of wrap(g, `一扫就能看到这个商品，同时自动向 ${who} 发出好友申请`, tw, 2)) { g.fillText(l, tx, ly); ly += 38; }
  if (s.price != null && s.priceAt) { g.fillStyle = C.ink3; g.font = font(500, 23); g.fillText(`价格截至 ${asOf(s.priceAt, 'zh')}，以商家实时价格为准`, tx, ly + 10); }
  return cv;
}

/** Fonts, photo and QR code for a share link, then both pictures. */
export async function makePictures(link, { loadQr }) {
  await Promise.all([
    document.fonts?.load(font(800, 60, "'Bricolage Grotesque'")),
    document.fonts?.load(font(700, 24, "'DM Sans'")),
    document.fonts?.load(font(800, 24, "'DM Sans'")),
  ].map((p) => Promise.resolve(p).catch(() => null)));
  const [img, qrcode] = await Promise.all([
    link.snapshot.image ? fetch(`/api/share-links/${encodeURIComponent(link.id)}/photo`, { credentials: 'same-origin' })
      .then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? createImageBitmap(b) : null)).catch(() => null) : null,
    loadQr().catch(() => null),
  ]);
  let qr = null;
  if (qrcode) { qr = qrcode(0, 'M'); qr.addData(`${link.url}?add=1`); qr.make(); }
  const args = { snapshot: link.snapshot, from: link.from, qr, img };
  return { card: drawLinkCard(args), poster: drawPoster(args) };
}

export const toBlob = (cv, type = 'image/jpeg', q = 0.88) => new Promise((res) => cv.toBlob(res, type, q));
