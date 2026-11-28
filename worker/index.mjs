const categories = new Set(['food', 'fun', 'travel', 'stay', 'other', 'sports', 'wellness', 'shopping', 'events', 'learning', 'services']);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const meals = new Set(['lunch', 'dinner', 'both']);
const iso = time => new Date(time).toISOString();
const json = (data, status = 200) => Response.json(data, {
  status,
  headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}

function requireValid(valid) {
  if (!valid) throw new ApiError(400, 'INVALID_INPUT');
}

function string(value, min, max) {
  requireValid(typeof value === 'string');
  const cleaned = value.trim();
  requireValid(cleaned.length >= min && cleaned.length <= max);
  return cleaned;
}

function number(value, min, max, integer = false) {
  requireValid(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max);
  if (integer) requireValid(Number.isInteger(value));
  return value;
}

async function body(request, limit = 8192) {
  const reader = request.body?.getReader();
  requireValid(reader);
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new ApiError(413, 'INVALID_INPUT');
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    const parsed = JSON.parse(text + decoder.decode());
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch {
    // All malformed payloads receive the same response.
  }
  throw new ApiError(400, 'INVALID_INPUT');
}

async function actor(request, env) {
  if (!env.FIREBASE_API_KEY) throw new ApiError(503, 'AUTH_UNCONFIGURED');
  const token = /^Bearer (\S{20,4096})$/.exec(request.headers.get('Authorization') || '')?.[1];
  if (!token) throw new ApiError(401, 'AUTH_REQUIRED');
  const reply = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' +
    encodeURIComponent(env.FIREBASE_API_KEY), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken: token }),
  });
  if (!reply.ok) {
    if (reply.status === 400 || reply.status === 401) throw new ApiError(401, 'AUTH_REQUIRED');
    throw new ApiError(503, 'AUTH_UNAVAILABLE');
  }
  const user = (await reply.json()).users?.[0];
  if (!user?.localId || user.disabled) throw new ApiError(401, 'AUTH_REQUIRED');
  if (user.emailVerified !== true && !/^\+9665\d{8}$/.test(user.phoneNumber || '')) {
    throw new ApiError(403, 'EMAIL_UNVERIFIED');
  }
  return user.localId;
}

async function search(params, db) {
  const start = Date.parse(params.get('day') + 'T00:00:00+03:00');
  const people = number(Number(params.get('people')), 1, 100, true);
  const budget = number(Number(params.get('budget')), 100, 10000000, true);
  const meal = params.get('meal');
  const legacy = !params.has('category');
  const area = params.get('area') ?? 'all';
  const category = params.get('category') ?? 'food';
  const city = params.get('city')?.trim() || (legacy ? 'الرياض' : '');
  const query = params.get('q')?.trim() || '';
  requireValid((category === 'all' || categories.has(category)) && city.length <= 80 && query.length <= 100);
  requireValid(Number.isFinite(start) && meals.has(meal) && ['all', 'north'].includes(area));
  const { results } = await db.prepare(`
    SELECT o.id, o.name, o.venue, o.city, o.category, o.district, o.address, o.latitude, o.longitude,
           o.price_halalas, o.people, o.meal, o.inclusions, o.image_url, o.merchant_terms, o.starts_at, o.ends_at
    FROM offers o JOIN merchants m ON m.user_id = o.merchant_id
    WHERE o.published = 1 AND m.approved = 1 AND o.starts_at < ? AND o.ends_at > ?
      AND o.price_halalas <= ? AND o.people >= ?
      AND (? = 'all' OR o.category = ?)
      AND (? = '' OR o.city = ? COLLATE NOCASE)
      AND (o.category <> 'food' OR ? = 'both' OR o.meal IN (?, 'both'))
      AND instr(lower(o.name || ' ' || o.venue || ' ' || o.district || ' ' || o.inclusions), lower(?)) > 0
      AND (? = 'all' OR o.north = 1)
    ORDER BY o.price_halalas, o.id LIMIT 100
  `).bind(iso(start + 86400000), iso(Math.max(start, Date.now())), budget, people, category, category, city, city, meal, meal, query, area).all();
  return results;
}

async function publicRestaurant(db, offerId) {
  const restaurant = await db.prepare(`
    SELECT m.name FROM merchants m JOIN offers o ON o.merchant_id = m.user_id
    WHERE o.id = ? AND o.published = 1 AND m.approved = 1
  `).bind(offerId).first();
  if (!restaurant) throw new ApiError(404, 'OFFER_UNAVAILABLE');
  const { results } = await db.prepare(`
    SELECT o.id, o.name, o.venue, o.city, o.category, o.district, o.address, o.latitude, o.longitude,
           o.price_halalas, o.people, o.meal, o.inclusions, o.image_url, o.merchant_terms, o.starts_at, o.ends_at
    FROM offers o JOIN offers selected ON o.merchant_id = selected.merchant_id
    JOIN merchants m ON m.user_id = o.merchant_id
    WHERE selected.id = ? AND selected.published = 1 AND m.approved = 1
      AND o.published = 1 AND o.ends_at > ?
    ORDER BY o.starts_at, o.price_halalas, o.id LIMIT 100
  `).bind(offerId, iso(Date.now())).all();
  return { name: restaurant.name, offers: results };
}

function offerValues(input) {
  const category = input.category ?? 'food';
  const city = string(input.city ?? 'الرياض', 2, 80);
  const meal = category === 'food' ? input.meal : 'both';
  requireValid(categories.has(category) && meals.has(meal) && typeof input.north === 'boolean');
  const starts = Date.parse(string(input.starts_at, 16, 32));
  const ends = Date.parse(string(input.ends_at, 16, 32));
  requireValid(Number.isFinite(starts) && Number.isFinite(ends) && ends > Math.max(starts, Date.now()));
  return [
    string(input.name, 2, 120), string(input.venue, 2, 120),
    string(input.district, 2, 80), string(input.address, 3, 240), Number(city === 'الرياض' && input.north),
    number(input.latitude, 16.3, 32.2), number(input.longitude, 34.4, 56.0),
    number(input.price_halalas, 100, 10000000, true), number(input.people, 1, 100, true),
    meal, string(input.inclusions, 3, 1800), iso(starts), iso(ends), city, category,
  ];
}

function offerImage(value) {
  if (value == null || value === '') return null;
  const text = string(value, 8, 2048);
  let url;
  try { url = new URL(text); } catch { throw new ApiError(400, 'INVALID_IMAGE_URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new ApiError(400, 'INVALID_IMAGE_URL');
  }
  return url.href;
}

const terms = value => value == null || value === '' ? null : string(value, 1, 600);

function jpeg(value) {
  if (value == null) return null;
  if (typeof value !== 'string' || value.length > 450000 || value.length % 4 !== 0 ||
      !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(value)) {
    throw new ApiError(400, 'INVALID_OFFER_PHOTO');
  }
  return value;
}

async function createOffer(db, uid, input, origin) {
  const id = crypto.randomUUID();
  const photo = jpeg(input.photo_jpeg);
  const image = photo ? origin + '/api/offers/' + id + '/photo' : offerImage(input.image_url);
  const result = await db.prepare(`
    INSERT INTO offers (
      id, merchant_id, name, venue, district, address, north, latitude, longitude,
      price_halalas, people, meal, inclusions, starts_at, ends_at, city, category, image_url, merchant_terms, photo_jpeg
    )
    SELECT ?, m.user_id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    FROM merchants m WHERE m.user_id = ? AND m.approved = 1
      AND (SELECT count(*) FROM offers WHERE merchant_id = m.user_id AND ends_at > ?) < 100
    RETURNING id
  `).bind(id, ...offerValues(input), image, terms(input.merchant_terms), photo, uid, iso(Date.now())).first();
  if (!result) {
    const merchant = await db.prepare('SELECT approved FROM merchants WHERE user_id = ?').bind(uid).first();
    if (!merchant?.approved) throw new ApiError(403, 'MERCHANT_REQUIRED');
    throw new ApiError(409, 'OFFER_LIMIT');
  }
  return result;
}

async function editOffer(db, uid, id, input, origin) {
  const photo = jpeg(input.photo_jpeg);
  const image = photo ? origin + '/api/offers/' + id + '/photo' : offerImage(input.image_url);
  const imageChanged = Boolean(photo) || Object.hasOwn(input, 'image_url');
  const result = await db.prepare(`
    UPDATE offers SET name = ?, venue = ?, district = ?, address = ?, north = ?,
      latitude = ?, longitude = ?, price_halalas = ?, people = ?, meal = ?,
      inclusions = ?, starts_at = ?, ends_at = ?, city = ?, category = ?,
      image_url = CASE WHEN ? THEN ? ELSE image_url END,
      merchant_terms = CASE WHEN ? THEN ? ELSE merchant_terms END,
      photo_jpeg = CASE WHEN ? AND (? IS NOT image_url OR ? IS NOT NULL) THEN ? ELSE photo_jpeg END
    WHERE id = ? AND merchant_id = ?
      AND EXISTS (SELECT 1 FROM merchants WHERE user_id = ? AND approved = 1)
      AND NOT EXISTS (
        SELECT 1 FROM vouchers WHERE offer_id = offers.id AND redeemed_at IS NULL AND expires_at > ?
      )
    RETURNING id
  `).bind(...offerValues(input), Number(imageChanged), image, Number(Object.hasOwn(input, 'merchant_terms')), terms(input.merchant_terms), Number(imageChanged), image, photo, photo, id, uid, uid, iso(Date.now())).first();
  if (result) return result;
  const own = await db.prepare(`
    SELECT o.id FROM offers o JOIN merchants m ON m.user_id = o.merchant_id
    WHERE o.id = ? AND m.user_id = ? AND m.approved = 1
  `).bind(id, uid).first();
  if (!own) throw new ApiError(404, 'OFFER_UNAVAILABLE');
  throw new ApiError(409, 'ACTIVE_VOUCHERS');
}

async function hash(code) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function issue(db, uid, offer) {
  requireValid(typeof offer === 'string' && uuid.test(offer));
  const code = crypto.randomUUID();
  const now = Date.now();
  const result = await db.prepare(`
    INSERT INTO vouchers (token_hash, customer_id, offer_id, issued_at, expires_at)
    SELECT ?, ?, o.id, ?, min(o.ends_at, ?)
    FROM offers o JOIN merchants m ON m.user_id = o.merchant_id
    WHERE o.id = ? AND o.merchant_id <> ? AND o.published = 1 AND m.approved = 1
      AND o.starts_at <= ? AND o.ends_at > ?
      AND (SELECT count(*) FROM vouchers WHERE customer_id = ? AND issued_at > ?) < 10
      AND NOT EXISTS (
        SELECT 1 FROM vouchers WHERE customer_id = ? AND offer_id = o.id
          AND expires_at > ? AND redeemed_at IS NULL
      )
    RETURNING issued_at, expires_at
  `).bind(await hash(code), uid, iso(now), iso(now + 1800000), offer, uid, iso(now),
    iso(now), uid, iso(now - 3600000), uid, iso(now)).first();
  if (!result) {
    const current = await db.prepare(`
      SELECT o.merchant_id, o.published, m.approved, o.starts_at, o.ends_at,
        EXISTS (
          SELECT 1 FROM vouchers WHERE customer_id = ? AND offer_id = o.id
            AND expires_at > ? AND redeemed_at IS NULL
        ) AS has_active,
        (SELECT count(*) FROM vouchers WHERE customer_id = ? AND issued_at > ?) AS recent_count
      FROM offers o JOIN merchants m ON m.user_id = o.merchant_id
      WHERE o.id = ?
    `).bind(uid, iso(now), uid, iso(now - 3600000), offer).first();
    if (!current?.published || !current.approved || current.ends_at <= iso(now)) {
      throw new ApiError(409, 'OFFER_UNAVAILABLE');
    }
    if (current.merchant_id === uid) throw new ApiError(403, 'OWN_OFFER');
    if (current.starts_at > iso(now)) throw new ApiError(409, 'OFFER_NOT_STARTED');
    if (current.has_active) throw new ApiError(409, 'VOUCHER_ALREADY_ACTIVE');
    if (current.recent_count >= 10) throw new ApiError(429, 'VOUCHER_RATE_LIMIT');
    throw new ApiError(409, 'ISSUE_DENIED');
  }
  return [{ code, issued_at: result.issued_at, expires_at: result.expires_at }];
}

async function listVouchers(db, uid) {
  const now = iso(Date.now());
  const { results } = await db.prepare(`
    SELECT v.offer_id, o.name, o.venue, v.issued_at, v.expires_at, v.redeemed_at,
      CASE WHEN v.redeemed_at IS NOT NULL THEN 'used'
           WHEN v.expires_at <= ? THEN 'expired'
           WHEN o.published = 0 OR m.approved = 0 THEN 'unavailable'
           ELSE 'active' END AS status
    FROM vouchers v JOIN offers o ON o.id = v.offer_id
    JOIN merchants m ON m.user_id = o.merchant_id
    WHERE v.customer_id = ?
    ORDER BY v.issued_at DESC, v.offer_id LIMIT 50
  `).bind(now, uid).all();
  return results;
}

async function redeem(db, uid, code) {
  requireValid(typeof code === 'string' && uuid.test(code));
  const now = iso(Date.now());
  const used = await db.prepare(`
    UPDATE vouchers SET redeemed_at = ?
    WHERE token_hash = ? AND redeemed_at IS NULL AND expires_at > ?
      AND offer_id IN (
        SELECT o.id FROM offers o JOIN merchants m ON m.user_id = o.merchant_id
        WHERE o.merchant_id = ? AND o.published = 1 AND m.approved = 1
      )
    RETURNING (SELECT name FROM offers WHERE id = offer_id) AS offer_name
  `).bind(now, await hash(code), now, uid).first();
  return used ? [used] : [];
}

function adminUids(env) {
  return (env.BAQAT_ADMIN_UIDS || '').split(',').map(uid => uid.trim()).filter(Boolean);
}

async function reviewMerchants(request, db, uid, env) {
  if (!adminUids(env).includes(uid)) throw new ApiError(403, 'ADMIN_REQUIRED');
  if (request.method === 'GET') {
    const params = new URL(request.url).searchParams;
    if (params.has('status')) {
      const state = params.get('status');
      requireValid(state === 'pending' || state === 'approved');
      const query = params.get('q') || '';
      const details = params.get('details') === '1';
      requireValid(query.length <= 100);
      const approved = Number(state === 'approved');
      const [counts, list] = await db.batch([
        db.prepare('SELECT count(*) AS total, coalesce(sum(approved), 0) AS approved FROM merchants'),
        db.prepare(`SELECT user_id, name${details ? ' , submitted_at, application_city, application_branch, review_reason' : ''} FROM merchants
          WHERE approved = ? AND instr(lower(name), lower(?)) > 0
          ORDER BY name, user_id LIMIT 100`).bind(approved, query.trim()),
      ]);
      const summary = counts.results[0];
      return json({ merchants: list.results, pending: summary.total - summary.approved, approved: summary.approved });
    }
    const { results } = await db.prepare(
      'SELECT user_id, name FROM merchants WHERE approved = 0 ORDER BY name, user_id LIMIT 100',
    ).all();
    return json(results);
  }
  if (request.method === 'POST') {
    const input = await body(request);
    const userId = string(input.user_id, 1, 128);
    const approved = input.approved ?? true;
    requireValid(typeof approved === 'boolean');
    const merchant = await db.prepare(
      'UPDATE merchants SET approved = ?, review_reason = ?, reviewed_by = ? WHERE user_id = ? AND approved <> ? RETURNING user_id',
    ).bind(Number(approved), approved ? null : string(input.reason ?? 'أوقفت الإدارة اعتماد المنشأة للمراجعة.', 3, 300),
      uid, userId, Number(approved)).first();
    if (!merchant) throw new ApiError(409, 'MERCHANT_STATUS_CHANGED');
    return json({ approved });
  }
  return json({ message: 'NOT_FOUND' }, 404);
}

async function merchantActivity(db, uid) {
  if (!(await db.prepare('SELECT approved FROM merchants WHERE user_id = ?').bind(uid).first())?.approved) {
    throw new ApiError(403, 'MERCHANT_REQUIRED');
  }
  const now = iso(Date.now());
  const [summary, recent] = await db.batch([
    db.prepare(`SELECT count(*) AS issued, count(v.redeemed_at) AS redeemed,
      count(CASE WHEN v.redeemed_at IS NULL AND v.expires_at > ?
        AND o.published = 1 AND o.ends_at > ? THEN 1 END) AS active
      FROM vouchers v JOIN offers o ON o.id = v.offer_id WHERE o.merchant_id = ?`)
      .bind(now, now, uid),
    db.prepare(`SELECT o.name AS offer_name, o.city, v.redeemed_at
      FROM vouchers v JOIN offers o ON o.id = v.offer_id
      WHERE o.merchant_id = ? AND v.redeemed_at IS NOT NULL
      ORDER BY v.redeemed_at DESC, v.token_hash LIMIT 20`).bind(uid),
  ]);
  return { ...summary.results[0], recent: recent.results };
}

async function manageCatalog(request, db, uid, env) {
  if (!adminUids(env).includes(uid)) throw new ApiError(403, 'ADMIN_REQUIRED');
  if (request.method === 'GET') {
    const query = new URL(request.url).searchParams.get('q')?.trim() || '';
    requireValid(query.length <= 100);
    const [summary, list] = await db.batch([
      db.prepare(`SELECT count(*) AS total, count(CASE WHEN o.published = 1 AND m.approved = 1
        AND o.ends_at > ? THEN 1 END) AS published
        FROM offers o JOIN merchants m ON m.user_id = o.merchant_id`).bind(iso(Date.now())),
      db.prepare(`SELECT o.id, o.name, o.city, o.category, o.published, o.starts_at, o.ends_at, o.moderation_reason,
        m.name AS merchant_name, m.approved
        FROM offers o JOIN merchants m ON m.user_id = o.merchant_id
        WHERE instr(lower(o.name || ' ' || m.name || ' ' || o.city), lower(?)) > 0
        ORDER BY o.published DESC, o.starts_at DESC, o.id LIMIT 100`).bind(query),
    ]);
    return { ...summary.results[0], offers: list.results };
  }
  if (request.method === 'PATCH') {
    const { id, approved, reason } = await body(request);
    requireValid(typeof id === 'string' && uuid.test(id) && (approved === undefined || typeof approved === 'boolean'));
    const message = approved ? null : string(reason ?? 'أوقفت الإدارة نشر الباقة للمراجعة.', 3, 300);
    const offer = await db.prepare(`
      UPDATE offers SET published = 0, moderation_reason = ?, moderated_by = ?
      WHERE id = ? AND moderation_reason IS NOT ? RETURNING id
    `).bind(message, uid, id, message).first();
    if (!offer) throw new ApiError(409, 'OFFER_UNAVAILABLE');
    return offer;
  }
  throw new ApiError(404, 'NOT_FOUND');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      if (method === 'GET' && path === '/api/config') return json({ apiKey: env.FIREBASE_API_KEY || '' });
      if (method === 'GET' && path === '/api/offers') return json(await search(url.searchParams, env.DB));
      const restaurant = /^\/api\/offers\/([0-9a-f-]{36})\/restaurant$/.exec(path);
      if (method === 'GET' && restaurant) return json(await publicRestaurant(env.DB, restaurant[1]));
      const photo = /^\/api\/offers\/([0-9a-f-]{36})\/photo$/.exec(path);
      if (method === 'GET' && photo) {
        const item = await env.DB.prepare(`SELECT o.photo_jpeg FROM offers o JOIN merchants m ON m.user_id = o.merchant_id
          WHERE o.id = ? AND o.published = 1 AND m.approved = 1`).bind(photo[1]).first();
        if (!item?.photo_jpeg) throw new ApiError(404, 'OFFER_UNAVAILABLE');
        return new Response(Uint8Array.from(atob(item.photo_jpeg), c => c.charCodeAt(0)), {
          headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
        });
      }
      const uid = await actor(request, env);
      const db = env.DB;
      if (path === '/api/account' && method === 'GET') {
        const merchant = await db.prepare('SELECT name, approved, review_reason FROM merchants WHERE user_id = ?').bind(uid).first();
        const profile = merchant ? {
          name: merchant.name, approved: merchant.approved,
          ...(merchant.review_reason ? { review_reason: merchant.review_reason } : {}),
        } : null;
        return json({ merchant: profile, admin: adminUids(env).includes(uid) });
      }
      if (path === '/api/admin/merchants') return await reviewMerchants(request, db, uid, env);
      if (path === '/api/admin/decisions' && method === 'GET') {
        if (!adminUids(env).includes(uid)) throw new ApiError(403, 'ADMIN_REQUIRED');
        const { results } = await db.prepare(`SELECT 'offer-' || l.id AS id, o.name, l.reason, l.changed_at,
            CASE WHEN l.reason IS NULL THEN 'رُفع تعليق الباقة' ELSE 'عُلّقت الباقة' END AS action
          FROM offer_moderation_log l JOIN offers o ON o.id = l.offer_id
          UNION ALL
          SELECT 'merchant-' || l.id, m.name, l.reason, l.changed_at,
            CASE WHEN l.approved = 1 THEN 'اعتُمدت المنشأة' ELSE 'أُوقف اعتماد المنشأة' END
          FROM merchant_review_log l JOIN merchants m ON m.user_id = l.merchant_id
          ORDER BY changed_at DESC, id DESC LIMIT 50`).all();
        return json(results);
      }
      if (path === '/api/admin/offers') return json(await manageCatalog(request, db, uid, env));
      if (path === '/api/merchant/activity' && method === 'GET') return json(await merchantActivity(db, uid));
      if (path === '/api/merchant') {
        if (method === 'GET') {
          const profile = await db.prepare('SELECT name, approved FROM merchants WHERE user_id = ?').bind(uid).first();
          return json(profile ? [profile] : []);
        }
        if (method === 'POST') {
          const input = await body(request);
          const added = await db.prepare('INSERT INTO merchants (user_id, name, submitted_at, application_city, application_branch) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING RETURNING user_id')
            .bind(uid, string(input.name, 2, 100), iso(Date.now()),
              input.city ? string(input.city, 2, 80) : null, input.branch ? string(input.branch, 2, 120) : null).first();
          return json({ created: Boolean(added) }, added ? 201 : 200);
        }
      }
      if (path === '/api/merchant/offers') {
        if (method === 'GET') {
          const { results } = await db.prepare('SELECT id, name, venue, city, category, district, address, north, latitude, longitude, price_halalas, people, meal, inclusions, image_url, merchant_terms, starts_at, ends_at, published, moderation_reason FROM offers WHERE merchant_id = ? ORDER BY starts_at DESC')
            .bind(uid).all();
          return json(results);
        }
        if (method === 'POST') return json(await createOffer(db, uid, await body(request, 470000), url.origin), 201);
      }
      const update = /^\/api\/merchant\/offers\/([a-f0-9-]+)$/.exec(path);
      if (update && method === 'PUT') {
        requireValid(uuid.test(update[1]));
        return json(await editOffer(db, uid, update[1], await body(request, 470000), url.origin));
      }
      if (update && method === 'PATCH') {
        const input = await body(request);
        requireValid(uuid.test(update[1]) && typeof input.published === 'boolean');
        const edited = await db.prepare(`
          UPDATE offers SET published = ?
          WHERE id = ? AND merchant_id = ? AND (? = 0 OR (ends_at > ? AND moderation_reason IS NULL))
            AND EXISTS (SELECT 1 FROM merchants WHERE user_id = ? AND approved = 1)
          RETURNING id
        `).bind(Number(input.published), update[1], uid, Number(input.published), iso(Date.now()), uid).first();
        if (!edited) throw new ApiError(404, 'OFFER_UNAVAILABLE');
        return json(edited);
      }
      if (method === 'GET' && path === '/api/vouchers') return json(await listVouchers(db, uid));
      if (method === 'POST' && path === '/api/vouchers') return json(await issue(db, uid, (await body(request)).offer), 201);
      if (method === 'POST' && path === '/api/vouchers/redeem') return json(await redeem(db, uid, (await body(request)).code));
      return json({ message: 'NOT_FOUND' }, 404);
    } catch (error) {
      if (error instanceof ApiError) return json({ message: error.message }, error.status);
      console.error(JSON.stringify({ event: 'baqat_api_failed', method, errorType: error?.name || 'Error' }));
      return json({ message: 'REQUEST_FAILED' }, 500);
    }
  },
};
