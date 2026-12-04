// Profile photos (5 Dec). The phone crops and shrinks the photo (256px and 128px, WebP or JPEG) before upload, so
// the original never leaves it. Stored in D1 (user_avatars, base64); users.avatar_v is the version that goes in the
// picture's address, so a picture can be cached for good and a new photo shows everywhere at once.
//   PUT    /api/me/avatar            { big, small, type }  (base64)   -> { v }
//   DELETE /api/me/avatar
//   GET    /api/avatar/:id/:size     size l (256px) or s (128px), ?v= the version
//   GET    /api/avatars?ids=a,b,c    -> { avatars: { id: v } } for those who have a photo ("g:<id>" for a group)
//   PUT/DELETE /api/groups/:id/avatar  group photo, owner only (group-api.js)
const MAX_BYTES = 60 * 1024;
const TYPES = { 'image/webp': (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff };

function decode(s) {
  const bin = atob(String(s || '').replace(/^data:[^,]+,/, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Checks an uploaded photo and stores it under key ("<user id>" or "g:<group id>"). Returns the new version. */
export async function storePhoto(env, request, key, HttpError) {
    let b;
    try { b = await request.json(); } catch { throw new HttpError(400, 'Invalid JSON'); }
    const type = String(b.type || '');
    if (!TYPES[type]) throw new HttpError(400, 'That photo type is not supported');
    let big, small;
    try { big = decode(b.big); small = decode(b.small); } catch { throw new HttpError(400, 'That photo could not be read'); }
    for (const x of [big, small]) {
      if (!x.length || x.length > MAX_BYTES) throw new HttpError(400, 'That photo is too large');
      if (!TYPES[type](x)) throw new HttpError(400, 'That photo could not be read');
    }
    const v = Date.now().toString(36);
    const now = new Date().toISOString();
    const b64 = (x) => btoa(Array.from(x, (c) => String.fromCharCode(c)).join(''));
    const isGroup = key.startsWith('g:');
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO user_avatars (user_id, mime, big, small, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, big = excluded.big, small = excluded.small, updated_at = excluded.updated_at`).bind(key, type, b64(big), b64(small), now),
      isGroup ? env.DB.prepare('UPDATE chat_groups SET avatar_v = ? WHERE id = ?').bind(v, key.slice(2)) : env.DB.prepare('UPDATE users SET avatar_v = ? WHERE id = ?').bind(v, key),
    ]);
    return v;
}
export async function dropPhoto(env, key) {
  const isGroup = key.startsWith('g:');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM user_avatars WHERE user_id = ?').bind(key),
    isGroup ? env.DB.prepare('UPDATE chat_groups SET avatar_v = NULL WHERE id = ?').bind(key.slice(2)) : env.DB.prepare('UPDATE users SET avatar_v = NULL WHERE id = ?').bind(key),
  ]);
}

export function registerAvatarRoutes({ route, json, HttpError }) {
  route('PUT', '/api/me/avatar', async ({ env, user, request }) => json({ ok: true, v: await storePhoto(env, request, user.id, HttpError) }));

  route('DELETE', '/api/me/avatar', async ({ env, user }) => { await dropPhoto(env, user.id); return json({ ok: true }); });

  route('GET', '/api/avatars', async ({ env, request }) => {
    const ids = [...new Set((new URL(request.url).searchParams.get('ids') || '').split(',').map((x) => x.trim()).filter(Boolean))].slice(0, 300);
    const avatars = {};
    const people = ids.filter((x) => !x.startsWith('g:')), groups = ids.filter((x) => x.startsWith('g:')).map((x) => x.slice(2));
    for (const [list, sql, pre] of [[people, 'SELECT id, avatar_v FROM users', ''], [groups, 'SELECT id, avatar_v FROM chat_groups', 'g:']]) {
      for (let i = 0; i < list.length; i += 90) {
        const chunk = list.slice(i, i + 90);
        const rows = (await env.DB.prepare(`${sql} WHERE avatar_v IS NOT NULL AND id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all()).results;
        for (const r of rows) avatars[pre + r.id] = r.avatar_v;
      }
    }
    return json({ avatars });
  });

  route('GET', '/api/avatar/:id/:size', async ({ env, params, request }) => {
    const col = params.size === 'l' ? 'big' : 'small';
    const id = decodeURIComponent(params.id);
    const row = id.startsWith('g:')
      ? await env.DB.prepare(`SELECT a.mime, a.${col} AS data, g.avatar_v AS v FROM user_avatars a JOIN chat_groups g ON 'g:' || g.id = a.user_id WHERE a.user_id = ?`).bind(id).first()
      : await env.DB.prepare(`SELECT a.mime, a.${col} AS data, u.avatar_v AS v FROM user_avatars a JOIN users u ON u.id = a.user_id WHERE a.user_id = ?`).bind(id).first();
    if (!row) throw new HttpError(404, 'No photo');
    const asked = new URL(request.url).searchParams.get('v');
    return new Response(decode(row.data), { headers: {
      'Content-Type': row.mime,
      // The version is in the address: that exact picture never changes.
      'Cache-Control': asked && asked === row.v ? 'private, max-age=31536000, immutable' : 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    } });
  });
}
