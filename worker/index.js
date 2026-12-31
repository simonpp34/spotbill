import { installScript, uninstallScript, REDIRECT_PAGES } from './routeros.js';

const SLOW_KBPS = 200;            // speed after the daily cap
// Usage not yet added to an account waits in routers.live, which is saved with every report, so nothing is lost by adding it rarely:
// every 2% of the daily cap, between 5 and 100 MB. The D1 free plan allows 100,000 row writes a day, for all routers together.
const flushAt = a => a.cap_mb ? Math.min(1e8, Math.max(5e6, a.cap_mb * 2e4)) : 1e8;
const DAY = 864e5, EAT = 3 * 36e5; // days start at midnight Kenyan time
export const dayOf = t => Math.floor((t + EAT) / DAY);

class Bad extends Error { constructor(status, msg, retry) { super(msg); this.status = status; this.retry = retry; } }
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,DELETE' };
const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { ...CORS, 'content-type': 'application/json', 'cache-control': 'no-store' } });
const text = (v, type = 'text/plain') => new Response(v, { headers: { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store' } });

const q = (env, sql, ...a) => env.DB.prepare(sql).bind(...a);
const one = (env, sql, ...a) => q(env, sql, ...a).first();
const all = async (env, sql, ...a) => (await q(env, sql, ...a).all()).results;
const run = (env, sql, ...a) => q(env, sql, ...a).run();

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const enc = s => new TextEncoder().encode(s);

// ---------- input checks ----------
const macOf = v => { const m = String(v || '').toUpperCase(); if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(m)) throw new Bad(400, 'Device address missing. Reconnect to the WiFi and try again.'); return m; };
export const phoneOf = v => {
  const m = String(v || '').replace(/[\s()+-]/g, '').match(/^(?:254|0)?([17]\d{8})$/);
  if (!m) throw new Bad(400, 'Enter a Safaricom number like 0712 345 678.');
  return '254' + m[1];
};
const intOf = (v, lo, hi, what) => { const n = Number(v); if (v === '' || v == null || !Number.isInteger(n) || n < lo || n > hi) throw new Bad(400, `${what} must be a whole number from ${lo} to ${hi}.`); return n; };
const strOf = (v, max, what) => { const s = String(v ?? '').trim(); if (!s || s.length > max) throw new Bad(400, `${what} is required (up to ${max} characters).`); return s; };
const userOf = v => { const u = strOf(v, 32, 'Username').toLowerCase(); return /^[a-z0-9._-]+$/.test(u) ? u : bad(400, 'Use only letters, numbers, dot, dash and underscore in the username.'); };
// Only devices the router has just reported may pay or sign in, so nobody can do it from outside the WiFi.
const presentOf = (router, v) => {
  const mac = macOf(v);
  if (!JSON.parse(router.live)[mac] && !(mac in JSON.parse(router.hosts))) throw new Bad(409, 'The router has not seen this device yet. Turn WiFi off and on, then try again.', true);
  return mac;
};
const routerOf = async (env, id) => (await one(env, 'SELECT * FROM routers WHERE id=?', Number(id) || 0)) || bad(404, 'This router is not registered.');
const myRouter = async (env, id, owner) => { const r = await routerOf(env, id); return r.owner_id === owner ? r : bad(404, 'This router is not registered.'); };
const packageOf = async (env, id, owner) => (await one(env, 'SELECT * FROM packages WHERE id=? AND owner_id=? AND active=1', Number(id) || 0, owner)) || bad(404, 'That package is no longer sold.');
const bad = (s, m) => { throw new Bad(s, m); };

async function limit(env, key, max, ms, msg) {
  const now = Date.now();
  const r = await one(env, `INSERT INTO limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET
    n=CASE WHEN reset_at<? THEN 1 ELSE n+1 END, reset_at=CASE WHEN reset_at<? THEN ? ELSE reset_at END RETURNING n`, key, now + ms, now, now, now + ms);
  if (r.n > max) throw new Bad(429, msg);
}

// ---------- passwords and admin session ----------
async function hashPass(pass, salt = randomHex(16)) {
  const key = await crypto.subtle.importKey('raw', enc(pass), 'PBKDF2', false, ['deriveBits']);
  // shortcut: 10,000 rounds fits the free plan's 10 ms CPU limit, raise to 100,000 on a paid Workers plan
  return salt + ':' + hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc(salt), iterations: 10000 }, key, 256));
}
// A router can only check a PPPoE login if it knows the real password, so that one is kept readable: revision:password.
async function passFor(kind, v) {
  const p = String(v || '');
  if (p.length < 4) throw new Bad(400, 'The password needs 4 characters or more.');
  if (kind !== 'pppoe') return hashPass(p);
  if (!/^[\w.-]{4,32}$/.test(p)) throw new Bad(400, 'A PPPoE password can have up to 32 letters, numbers, dots, dashes and underscores.');
  return `r${randomHex(4)}:${p}`;
}
async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc(msg)));
}
const same = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

// ---------- admins ----------
// Every admin has their own routers, packages, customers, payments and M-Pesa (owner_id). Number 1 is the main admin, who adds and removes the others.
const MAIN = 1;
// Sessions of added admins are signed with their own random key: signed with ADMIN_PASSWORD, they could use theirs to guess it offline.
const keyOf = (env, o) => o.id !== MAIN ? o.key : env.ADMIN_PASSWORD?.length >= 10 ? env.ADMIN_PASSWORD : bad(500, 'Set ADMIN_PASSWORD on the server (10 characters or more).');
const adminPass = v => String(v || '').length >= 8 ? hashPass(String(v)) : bad(400, 'The password needs 8 characters or more.');
async function signIn(env, req, b, now) {
  const user = String(b.username || '').trim().toLowerCase().slice(0, 32), pass = String(b.password || ''), tries = `admin:${user}:${ipOf(req)}`;
  await limit(env, tries, 20, 6e5, 'Too many wrong tries from this network. Wait ten minutes, or sign in over mobile data.');
  const o = await one(env, 'SELECT * FROM owners WHERE username=?', user);
  const ok = o?.id === MAIN ? same(await hmac(keyOf(env, o), 'pw'), await hmac(pass || '-', 'pw')) : same(await hashPass(pass, (o?.pass || '').split(':')[0]), o?.pass || '');
  if (!ok) throw new Bad(403, 'Wrong username or password.');
  if (!o.active) throw new Bad(403, 'This member was removed. Contact the main admin.');
  if ((o.id === MAIN) !== (b.site === 'admin')) throw new Bad(403, o.id === MAIN ? 'You are the main admin. Sign in on the admin website.' : 'You are a member. Sign in on the members website.');
  await run(env, 'DELETE FROM limits WHERE key=?', tries);
  const exp = `${o.id}.${now + 7 * DAY}`;
  return { token: exp + '.' + await hmac(keyOf(env, o), 'session:' + exp) };
}
const isOpen = (env, owner) => one(env, 'SELECT 1 FROM owners WHERE id=? AND active=1', owner);
async function signedIn(env, req, now) {
  const [id, exp, sig] = (req.headers.get('authorization') || '').replace('Bearer ', '').split('.');
  const o = sig && Number(exp) > now && await one(env, 'SELECT * FROM owners WHERE id=? AND active=1', Number(id) || 0);
  if (!o || !same(sig, await hmac(keyOf(env, o), `session:${id}.${exp}`))) throw new Bad(401, 'Sign in again.');
  return o.id;
}

// ---------- accounts ----------
const ACCT = `SELECT a.*, p.name plan, p.mbps, p.cap_mb, p.hours FROM accounts a JOIN packages p ON p.id=a.package_id`;
// The newest right on a device wins; an older one resumes when the newer one ends.
const currentFor = (env, routerId, mac, now) =>
  one(env, `${ACCT} WHERE a.router_id=? AND a.mac=? AND a.paused=0 AND a.expires_at>? ORDER BY a.activated_at DESC, a.id DESC LIMIT 1`, routerId, mac, now);
const usedToday = (a, entry, day) => (a.day === day ? a.used : 0) + (entry && entry.id === a.id && entry.day === day ? entry.pend : 0);
const liveKey = a => a.kind === 'pppoe' ? 'ppp:' + a.username : a.mac; // where routers.live keeps the running session
const isCapped = (a, used) => a.cap_mb > 0 && used >= a.cap_mb * 1e6;
const view = (a, entry, now) => {
  const used = usedToday(a, entry, dayOf(now));
  return { plan: a.plan, mbps: a.mbps, cap_mb: a.cap_mb, used_mb: Math.round(used / 1e6), slowed: isCapped(a, used), expires_at: a.expires_at };
};

// ---------- router sync ----------
// The router posts who is connected; the answer lists only the changes it must make:
// Lines it posts: V version, A active session, H waiting device, G session that ended since the last report.
//   L,mac,ip,3000k  log this device in at this speed      K,mac  kick this device out
// PPPoE lines it posts: S login stored on the router with its rate and password revision, P running session.
//   U,=user,=password,3000k,revision  store this login and restart its session      X,=user  remove this login
//   (the = keeps RouterOS from reading a name like 0712345678 as a number)
export async function sync(env, router, body, now) {
  const day = dayOf(now), old = JSON.parse(router.live), live = {}, hosts = new Map(), act = new Map(), gone = [], ppp = new Map(), secrets = new Map(), seen = {}; // seen: devices without a session, 1 = has not paid
  let info = router.info;
  for (const line of body.split('\n')) {
    const f = line.trim().split(',');
    if (f[0] === 'V') info = f.slice(1).join(' · ').slice(0, 80);
    else if (f[0] === 'S') secrets.set(f[1], f[2]);
    else if (f[0] === 'P') ppp.set(f[1], { ip: f[2], n: (Number(f[3]) || 0) + (Number(f[4]) || 0) });
    else if (!/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(f[1]) || !/^[\d.]+$/.test(f[2])) continue;
    else if (f[0] === 'H') hosts.set(f[1], f[2]);
    else if (f[0] === 'G') gone.push([f[1], (Number(f[2]) || 0) + (Number(f[3]) || 0)]);
    else if (f[0] === 'A') act.set(f[1], { ip: f[2], user: f[3] || '', n: (Number(f[4]) || 0) + (Number(f[5]) || 0) });
  }
  const want = new Map((await all(env, `${ACCT} WHERE a.router_id=? AND a.paused=0 AND a.expires_at>? AND a.kind<>'pppoe' ORDER BY a.activated_at, a.id`, router.id, now)).map(a => [a.mac, a]));
  const out = [], writes = [];
  const flush = o => o.pend > 0 && writes.push(q(env, 'UPDATE accounts SET used=CASE WHEN day=? THEN used+? ELSE ? END, day=? WHERE id=?', o.day, o.pend, o.pend, o.day, o.id));
  const rate = (a, used) => (isCapped(a, used) ? SLOW_KBPS : Math.round(a.mbps * 1000)) + 'k';

  // Adds a session's new traffic to its account and keeps the session for the next report.
  const track = (key, a, ip, n) => {
    const o = old[key], delta = o && n >= o.n ? n - o.n : n; // counters restart at zero with every new session
    const e = { id: a.id, ip, n, day, pend: delta, kbps: Math.round(delta * 8 / Math.max(1000, now - router.seen_at)) };
    if (o && o.id === a.id && o.day === day) e.pend += o.pend; else if (o) flush(o);
    delete old[key];
    const used = usedToday(a, e, day);
    if (e.pend >= flushAt(a)) { flush(e); e.pend = 0; }
    live[key] = e;
    return { used, delta };
  };
  const drop = (key, n) => { const o = old[key]; if (o) flush({ ...o, pend: o.pend + (n >= o.n ? n - o.n : n) }); delete old[key]; };

  // Without this a device could log itself out just before every report and never be counted.
  for (const [mac, n] of gone) {
    const a = want.get(mac), o = old[mac] || (a && (old[mac] = { id: a.id, n: 0, day, pend: 0 }));
    if (o) { o.pend += n >= o.n ? n - o.n : n; o.n = 0; }
  }
  for (const [mac, x] of act) {
    if (!x.user.startsWith('sb-')) continue; // a login the owner made by hand on the router
    const a = want.get(mac);
    if (!a) { drop(mac, x.n); out.push(`K,${mac}`); seen[mac] = 1; continue; }
    const { used, delta } = track(mac, a, x.ip, x.n), r = rate(a, used);
    // The device has a new address and the old one is silent: move the session.
    const ip = delta === 0 && hosts.get(mac) || x.ip;
    if (x.user !== 'sb-' + r || ip !== x.ip) out.push(`L,${mac},${ip},${r}`);
  }
  for (const [mac, ip] of hosts) {
    if (act.has(mac)) continue;
    const a = want.get(mac);
    if (a) out.push(`L,${mac},${ip},${rate(a, usedToday(a, old[mac], day))}`); 
    seen[mac] = a ? 0 : 1;
  }

  const subs = new Map((await all(env, `${ACCT} WHERE a.router_id=? AND a.kind='pppoe'`, router.id)).map(a => [a.username, a]));
  const allowed = a => a && !a.paused && (!a.expires_at || a.expires_at > now), speed = new Map();
  for (const [name, x] of ppp) {
    const a = subs.get(name);
    if (!a) { drop('ppp:' + name, x.n); continue; } // deleted here, or a login the owner made by hand on the router
    if (!allowed(a)) { drop('ppp:' + name, x.n); if (!secrets.has(name)) out.push(`X,=${name}`); continue; }
    if (!a.expires_at) writes.push(q(env, 'UPDATE accounts SET activated_at=?, expires_at=? WHERE id=? AND expires_at IS NULL', now, now + a.hours * 36e5, a.id));
    speed.set(name, rate(a, track('ppp:' + name, a, x.ip, x.n).used));
  }
  for (const name of secrets.keys()) if (!allowed(subs.get(name))) out.push(`X,=${name}`);
  let room = 40; // a new router gets its logins in portions, so one answer stays small
  for (const [name, a] of subs) {
    if (!allowed(a)) continue;
    const r = speed.get(name) || rate(a, usedToday(a, old['ppp:' + name], day)), [rev, pass] = a.pass.split(':');
    if (secrets.get(name) !== `${r}-${rev}` && room-- > 0) out.push(`U,=${name},=${pass},${r},${rev}`);
  }

  for (const o of Object.values(old)) flush(o); // sessions that ended since the last report
  writes.push(q(env, 'UPDATE routers SET live=?, info=?, hosts=?, seen_at=? WHERE id=?', JSON.stringify(live), info, JSON.stringify(seen), now, router.id));
  await env.DB.batch(writes);
  return out.map(l => l + '\n').join('');
}

// ---------- M-Pesa ----------
const settings = async (env, owner) => Object.fromEntries((await all(env, 'SELECT key,value FROM settings WHERE owner_id=?', owner)).map(r => [r.key, JSON.parse(r.value)]));
const LIPA = { shortcode: 'Paybill or store number', key: 'consumer key', secret: 'consumer secret', passkey: 'passkey' };
const needs = m => m?.type === 'paystack' ? { paystack: 'Paystack secret key' } : LIPA;
const lacks = m => Object.entries(needs(m)).filter(([k]) => !m?.[k]).map(([, name]) => name); // what is still missing before customers can pay
const mpesaUrl = (env, m) => env.MPESA_BASE || (m.mode === 'live' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke');

async function mpesaToken(env, m) {
  const r = await fetch(mpesaUrl(env, m) + '/oauth/v1/generate?grant_type=client_credentials', { headers: { authorization: 'Basic ' + btoa(`${m.key}:${m.secret}`) }, signal: AbortSignal.timeout(20000) });
  const t = r.ok && (await r.json().catch(() => ({}))).access_token;
  return t || bad(502, 'M-Pesa refused the consumer key or secret.');
}
async function mpesaCall(env, m, path, extra) {
  const stamp = new Date(Date.now() + EAT).toISOString().replace(/\D/g, '').slice(0, 14);
  const r = await fetch(mpesaUrl(env, m) + path, {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { authorization: 'Bearer ' + await mpesaToken(env, m), 'content-type': 'application/json' },
    body: JSON.stringify({ BusinessShortCode: m.shortcode, Password: btoa(m.shortcode + m.passkey + stamp), Timestamp: stamp, ...extra })
  });
  return r.json().catch(() => ({ errorMessage: 'M-Pesa sent an unreadable answer (' + r.status + ')' }));
}

// Paystack sends the same M-Pesa request to the phone and pays the money out to the owner's bank account.
async function paystack(m, path, body) {
  const r = await fetch('https://api.paystack.co' + path, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(20000), headers: { authorization: 'Bearer ' + m.paystack, 'content-type': 'application/json' }, body: body && JSON.stringify(body)
  });
  if (r.status === 401) throw new Bad(502, 'Paystack refused the secret key.');
  return r.json(); // an unreadable answer throws, and counts as no answer
}

async function pay(env, origin, b) {
  const router = await routerOf(env, b.router), mac = presentOf(router, b.mac), phone = phoneOf(b.phone), pkg = await packageOf(env, b.package, router.owner_id);
  const { mpesa: m, business } = await settings(env, router.owner_id);
  if (lacks(m).length) throw new Bad(503, 'M-Pesa payments are not set up yet. Use a voucher or ask the owner.');
  await limit(env, 'stk:' + phone, 2, 6e4, 'A request was just sent to this phone. Wait one minute, then try again.');
  await limit(env, 'stk-day:' + phone, 10, DAY, 'Too many requests to this phone today. Use a voucher or ask the owner.');
  await limit(env, 'stk-mac:' + mac, 3, 6e4, 'Wait one minute, then try again.');
  await limit(env, 'stk-router:' + router.id, 30, 6e4, 'Many people are paying right now. Try again in one minute.');
  const token = randomHex(16), hook = randomHex(24);
  await run(env, 'INSERT INTO payments (owner_id,token,hook,router_id,mac,phone,package_id,amount,created_at) VALUES (?,?,?,?,?,?,?,?,?)', router.owner_id, token, hook, router.id, mac, phone, pkg.id, pkg.price, Date.now());
  let r;
  try {
    if (m.type === 'paystack') {
      // The reference is the customer's own token, never the hook: whoever knows the hook can report a payment as paid.
      const { status, message, data } = await paystack(m, '/charge', { email: phone + '@' + new URL(origin).hostname, amount: pkg.price * 100, currency: 'KES', reference: token, mobile_money: { phone: '+' + phone, provider: 'mpesa' } });
      r = status && data?.status !== 'failed' ? { ResponseCode: 0 } : { errorMessage: data?.message || message };
    } else r = await mpesaCall(env, m, '/mpesa/stkpush/v1/processrequest', {
      TransactionType: m.type === 'till' ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline',
      Amount: pkg.price, PartyA: phone, PartyB: m.type === 'till' ? m.till : m.shortcode, PhoneNumber: phone,
      CallBackURL: `${origin}/cb/${hook}`, AccountReference: (m.account || business || 'WiFi').slice(0, 12), TransactionDesc: 'WiFi package'
    });
  } catch (e) {
    if (e instanceof Bad) { await fail(env, hook, e.message); throw new Bad(502, 'M-Pesa is not accepting this shop\'s details. Tell the owner.'); }
    return { payment: token }; // no answer in time: the prompt may still reach the phone, so keep waiting for the callback
  }
  if (String(r.ResponseCode) !== '0') {
    await fail(env, hook, r.errorMessage || r.ResponseDescription || 'Rejected');
    throw new Bad(502, 'M-Pesa could not send the request to this phone. Check the number and try again.');
  }
  if (r.CheckoutRequestID) await run(env, 'UPDATE payments SET checkout_id=? WHERE hook=?', r.CheckoutRequestID, hook);
  return { payment: token };
}

const REASONS = { 1: 'Not enough money in M-Pesa.', 1032: 'You cancelled the request.', 1037: 'The phone did not answer. Check that it is on, then try again.', 2001: 'Wrong M-Pesa PIN.' };
const fail = (env, hook, why) => run(env, "UPDATE payments SET status='failed', error=? WHERE hook=? AND status='pending'", String(why).slice(0, 200), hook);

// Runs as one transaction and gives access only once, however many times M-Pesa reports the same payment.
async function settle(env, p, receipt, now) {
  const unpaid = "EXISTS (SELECT 1 FROM payments WHERE id=? AND status<>'paid')";
  const pkg = await one(env, 'SELECT * FROM packages WHERE id=?', p.package_id), ms = pkg.hours * 36e5;
  const cur = await currentFor(env, p.router_id, p.mac, now);
  // Time is added only to an M-Pesa package: a voucher or username can be used by someone else later.
  const extend = cur?.kind === 'mpesa' && cur.package_id === p.package_id, code = voucherCode();
  await env.DB.batch([
    extend
      ? q(env, `UPDATE accounts SET expires_at=expires_at+?, used=0, day=? WHERE id=? AND ${unpaid}`, ms, dayOf(now), cur.id, p.id)
      : q(env, `INSERT INTO accounts (owner_id,kind,username,phone,package_id,router_id,mac,created_at,activated_at,expires_at) SELECT ?,'mpesa',?,?,?,?,?,?,?,? WHERE ${unpaid}`, p.owner_id, code, p.phone, p.package_id, p.router_id, p.mac, now, now, now + ms, p.id),
    q(env, "UPDATE payments SET status='paid', error=NULL, paid_at=COALESCE(paid_at,?), receipt=COALESCE(?,receipt), account_id=COALESCE(account_id,?,(SELECT id FROM accounts WHERE owner_id=? AND username=?)) WHERE id=?", now, receipt, extend ? cur.id : null, p.owner_id, code, p.id)
  ]);
}

async function callback(env, hook, b) {
  const p = await one(env, 'SELECT * FROM payments WHERE hook=?', hook), c = b?.Body?.stkCallback;
  if (!p || !c || (p.checkout_id && c.CheckoutRequestID !== p.checkout_id)) throw new Bad(404, 'Unknown payment');
  if (String(c.ResultCode) === '0') {
    const item = n => c.CallbackMetadata?.Item?.find(i => i.Name === n)?.Value;
    if (Number(item('Amount')) < p.amount) await fail(env, hook, `Paid KES ${item('Amount')}, expected ${p.amount}`);
    else await settle(env, p, item('MpesaReceiptNumber') ?? null, Date.now());
  } else await fail(env, hook, REASONS[c.ResultCode] || c.ResultDesc);
  return { ResultCode: 0, ResultDesc: 'Accepted' };
}

// Asks M-Pesa directly, for when a callback never arrives.
async function verify(env, p) {
  const now = Date.now();
  const mine = await run(env, "UPDATE payments SET checked_at=? WHERE id=? AND status='pending' AND checked_at<?", now, p.id, now - (p.checkout_id ? 1e4 : 1500));
  if (!mine.meta.changes) return;
  const { mpesa: m } = await settings(env, p.owner_id);
  if (!p.checkout_id) { // sent through Paystack, or M-Pesa never answered the request
    if (m?.type !== 'paystack') return;
    const { data: d } = await paystack(m, '/transaction/verify/' + p.token);
    if (d?.status === 'success') {
      if (d.currency === 'KES' && d.amount >= p.amount * 100) await settle(env, p, d.receipt_number || null, now);
      else await fail(env, p.hook, `Paid ${d.currency} ${d.amount / 100}, expected ${p.amount}`);
    } else if (d?.status === 'failed' || d?.status === 'reversed') await fail(env, p.hook, d.message || d.gateway_response || 'The payment did not go through.');
    return; // any other status means: customer has not finished
  }
  const r = await mpesaCall(env, m, '/mpesa/stkpushquery/v1/query', { CheckoutRequestID: p.checkout_id });
  const code = r.ResultCode == null ? '' : String(r.ResultCode);
  if (code === '0') await settle(env, p, null, now);
  else if (code && code !== '4999') await fail(env, p.hook, REASONS[code] || r.ResultDesc); // 4999 and errorCode answers mean: customer has not finished
}
// While a customer is paying, the router's report is answered up to 6 seconds late, so the answer can already let that customer in.
// Not longer: the router gives up after 10 seconds without an answer, and reports every 10 seconds.
async function awaitPayment(env, router, now) {
  const look = async () => {
    const open = await all(env, "SELECT * FROM payments WHERE status='pending' AND created_at>? AND router_id=? ORDER BY checked_at LIMIT 2", now - 3e5, router.id);
    for (const p of open) if (!p.checkout_id) await verify(env, p).catch(e => console.error('verify', p.id, e.message));
    return !open.length || !!await one(env, 'SELECT 1 FROM accounts WHERE router_id=? AND expires_at>? AND activated_at>=? LIMIT 1', router.id, now, router.seen_at);
  };
  for (let i = 0; i < 3; i++) {
    let timer; const tick = new Promise(r => { timer = setTimeout(r, 2000); });
    if (await Promise.race([look().catch(() => true), tick])) return clearTimeout(timer); // a slow Paystack must not hold the router longer
    await tick;
  }
}
async function checkPending(env) {
  const now = Date.now();
  for (const p of await all(env, "SELECT * FROM payments WHERE status='pending' AND created_at<? ORDER BY checked_at LIMIT 15", now - 6e4)) {
    await verify(env, p).catch(e => console.error('verify', p.id, e.message));
    if (p.created_at < now - 9e5) await fail(env, p.hook, 'No answer from M-Pesa');
  }
  await run(env, 'DELETE FROM limits WHERE reset_at<?', now);
}

// ---------- customer page ----------
async function portal(env, req, url, path) {
  const now = Date.now();
  if (path === 'info') {
    const router = await routerOf(env, url.searchParams.get('router')), mac = macOf(url.searchParams.get('mac'));
    const s = await settings(env, router.owner_id), a = await currentFor(env, router.id, mac, now), open = !!await isOpen(env, router.owner_id);
    const blocked = !a && !!await one(env, 'SELECT 1 FROM accounts WHERE router_id=? AND mac=? AND paused=1 AND expires_at>? LIMIT 1', router.id, mac, now);
    // The owner does not want customers to know about the daily cap, so nothing about it or about data used is sent here.
    return {
      business: s.business || 'WiFi', support: s.support || '', mpesa: open && !lacks(s.mpesa).length, now, blocked,
      packages: open ? await all(env, 'SELECT id,name,mbps,price,hours FROM packages WHERE owner_id=? AND active=1 ORDER BY mbps, price', router.owner_id) : [],
      me: a && { plan: a.plan, mbps: a.mbps, expires_at: a.expires_at, adds: a.kind === 'mpesa' ? a.package_id : 0 } // paying for this package adds time, see settle()
    };
  }
  if (path === 'pay' && req.method === 'GET') {
    const find = () => one(env, 'SELECT * FROM payments WHERE token=?', url.searchParams.get('id') || '');
    let p = await find() || bad(404, 'Unknown payment');
    if (p.status === 'pending' && (!p.checkout_id || p.created_at < now - 15e3)) { // Paystack is only asked, it does not report back here
      await verify(env, p).catch(e => console.error('verify', p.id, e.message));
      p = await find();
    }
    return { status: p.status, error: p.error };
  }
  if (req.method !== 'POST') throw new Bad(404, 'Not found');
  const b = await req.json().catch(() => ({}));
  // A removed admin sells nothing new. Customers whose time already started keep it, also on a new device address.
  const mustBeOpen = async () => { if (!await isOpen(env, (await routerOf(env, b.router)).owner_id)) throw new Bad(403, 'This WiFi no longer sells internet. Contact the owner.'); };
  if (path === 'pay') { await mustBeOpen(); return pay(env, url.origin, b); }
  if (path === 'login') {
    const router = await routerOf(env, b.router), mac = presentOf(router, b.mac), tries = `login:${router.id}:${mac}`;
    await limit(env, tries, 10, 3e5, 'Too many wrong tries. Wait five minutes.');
    await limit(env, 'login-ip:' + ipOf(req), 300, 3e5, 'Too many tries from this network. Wait five minutes.');
    const code = String(b.voucher || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const a = b.voucher ? await one(env, `${ACCT} WHERE a.kind IN ('mpesa','voucher') AND ((a.owner_id=? AND a.username=?) OR a.id=(SELECT account_id FROM payments WHERE receipt=? AND owner_id=?)) LIMIT 1`, router.owner_id, code, code, router.owner_id)
      : await one(env, `${ACCT} WHERE a.owner_id=? AND a.username=? AND a.kind='login'`, router.owner_id, String(b.username || '').trim().toLowerCase());
    if (!a || (!b.voucher && !same(a.pass, await hashPass(String(b.password || ''), a.pass.split(':')[0]))))
      throw new Bad(403, b.voucher ? 'That code is not valid.' : 'Wrong username or password.');
    if (a.paused) throw new Bad(403, 'This account was disconnected. Contact the owner.');
    if (a.expires_at && a.expires_at <= now) throw new Bad(403, b.voucher ? 'This code has expired.' : 'This account has expired. Contact the owner to renew.');
    if (!a.expires_at) await mustBeOpen();
    // One device at a time: signing in on a new device moves the account there.
    await run(env, 'UPDATE accounts SET router_id=?, mac=?, activated_at=?, expires_at=COALESCE(expires_at,?) WHERE id=?', router.id, mac, now, now + a.hours * 36e5, a.id);
    await run(env, 'DELETE FROM limits WHERE key=?', tries); // only wrong tries count
    return { ok: true };
  }
  throw new Bad(404, 'Not found');
}

// ---------- admin ----------
const CODE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const voucherCode = () => { let s = ''; while (s.length < 8) { const b = crypto.getRandomValues(new Uint8Array(1))[0]; if (b < 248) s += CODE[b % 31]; } return s; };
const ipOf = req => req.headers.get('cf-connecting-ip') || '';
const SECRETS = ['key', 'secret', 'passkey', 'paystack'];

async function admin(env, req, url, [what, id]) {
  const now = Date.now(), get = req.method === 'GET', b = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  if (what === 'login') return signIn(env, req, b, now);
  let me = await signedIn(env, req, now);
  // The main admin may look at a member's devices and payments, never change them, and only while that member's invite is on.
  const member = url.searchParams.get('member');
  if (member !== null) {
    if (me !== MAIN || !get || !['online', 'payments'].includes(what)) throw new Bad(403, 'You can only look at a member\'s devices and payments.');
    const s = await isOpen(env, Number(member) || 0) && await settings(env, Number(member));
    if (!s?.shared) throw new Bad(403, 'This member has not invited you to see their devices and money.');
    me = Number(member);
  }

  if (what === 'members') {
    if (me !== MAIN) throw new Bad(403, 'Only the main admin can do this.');
    if (get) return (await all(env, "SELECT o.id,o.username,o.name,o.active,o.created_at,COUNT(r.id) routers,COALESCE(SUM(r.seen_at>?),0) up, o.active AND EXISTS (SELECT 1 FROM settings s WHERE s.owner_id=o.id AND s.key='shared' AND s.value='true') shared FROM owners o LEFT JOIN routers r ON r.owner_id=o.id GROUP BY o.id ORDER BY o.active DESC, o.id", now - 6e4)).map(o => ({ ...o, main: o.id === MAIN }));
    if (!id) {
      const user = userOf(b.username), name = strOf(b.name, 40, 'Business name'), pass = await adminPass(b.password), mine = '(SELECT id FROM owners WHERE username=?)';
      if (await one(env, 'SELECT 1 FROM owners WHERE username=?', user)) throw new Bad(409, 'That username is taken.');
      // A new admin starts with a copy of the main admin's packages and then changes their own.
      await env.DB.batch([
        q(env, 'INSERT INTO owners (username,name,pass,key,created_at) VALUES (?,?,?,?,?)', user, name, pass, randomHex(32), now),
        q(env, `INSERT INTO packages (owner_id,name,mbps,price,hours,cap_mb) SELECT ${mine},name,mbps,price,hours,cap_mb FROM packages WHERE owner_id=? AND active=1`, user, MAIN),
        q(env, `INSERT INTO settings (owner_id,key,value) VALUES (${mine},'business',?)`, user, JSON.stringify(name))
      ]);
      return { ok: true };
    }
    const o = Number(id) !== MAIN && await one(env, 'SELECT id FROM owners WHERE id=?', Number(id) || 0) || bad(404, 'Admin not found.');
    // Removing keeps their data, so a mistake can be undone. A new key ends every open session.
    if (b.action === 'remove' || b.action === 'restore') await run(env, 'UPDATE owners SET active=?, key=? WHERE id=?', b.action === 'restore' ? 1 : 0, randomHex(32), o.id);
    else if (b.action === 'password') await run(env, 'UPDATE owners SET pass=?, key=? WHERE id=?', await adminPass(b.password), randomHex(32), o.id);
    else throw new Bad(400, 'Unknown action');
    return { ok: true };
  }

  if (what === 'share' && req.method === 'POST') {
    if (me === MAIN) throw new Bad(403, 'Only a member can invite the main admin.');
    await run(env, "INSERT INTO settings (owner_id,key,value) VALUES (?,'shared',?) ON CONFLICT(owner_id,key) DO UPDATE SET value=excluded.value", me, JSON.stringify(b.on === true));
    return { ok: true };
  }

  if (what === 'online' && get) {
    const routers = await all(env, 'SELECT * FROM routers WHERE owner_id=?', me), today = dayOf(now) * DAY - EAT;
    const byId = new Map(routers.map(r => [r.id, { ...r, live: JSON.parse(r.live) }]));
    const rows = (await all(env, `${ACCT} WHERE a.owner_id=? AND a.router_id IS NOT NULL AND a.expires_at>? ORDER BY a.activated_at DESC LIMIT 1000`, me, now)).map(a => {
      const r = byId.get(a.router_id), e = r?.live[liveKey(a)], on = !a.paused && e?.id === a.id && r.seen_at > now - 6e4;
      return { id: a.id, who: a.kind === 'mpesa' ? a.phone : a.username, code: a.kind === 'mpesa' ? a.username : '', kind: a.kind, mac: a.mac, ip: on ? e.ip : '', router: r?.name || '', kbps: on ? e.kbps : 0, paused: !!a.paused, online: on, ...view(a, e, now) };
    });
    const paid = await one(env, 'SELECT COALESCE(SUM(amount),0) s, COUNT(*) n FROM payments WHERE owner_id=? AND paid_at>=?', me, today);
    const total = member === null ? undefined : (await one(env, 'SELECT COALESCE(SUM(amount),0) s FROM payments WHERE owner_id=? AND paid_at>0', me)).s;
    return { rows, total, revenue: paid.s, sales: paid.n, waiting: routers.reduce((n, r) => n + (r.seen_at > now - 6e4 ? Object.values(JSON.parse(r.hosts)).filter(Boolean).length : 0), 0), routers: routers.length, routersUp: routers.filter(r => r.seen_at > now - 6e4).length, now };
  }

  if (what === 'accounts') {
    if (get) return all(env, `SELECT a.id,a.kind,a.username,a.mac,a.created_at,a.activated_at,a.expires_at,a.paused,p.name plan,p.mbps FROM accounts a JOIN packages p ON p.id=a.package_id WHERE a.owner_id=? AND a.kind=? ORDER BY a.id DESC LIMIT 500`, me, url.searchParams.get('kind') || 'login');
    if (req.method === 'POST' && !id) {
      const user = userOf(b.username), pkg = await packageOf(env, b.package_id, me);
      const kind = b.kind === 'pppoe' ? 'pppoe' : 'login', router = kind === 'pppoe' ? (await myRouter(env, b.router_id, me)).id : null, pass = await passFor(kind, b.password);
      if (await one(env, 'SELECT 1 FROM accounts WHERE owner_id=? AND username=?', me, user)) throw new Bad(409, 'That username is taken.');
      await run(env, 'INSERT INTO accounts (owner_id,kind,username,pass,package_id,router_id,created_at) VALUES (?,?,?,?,?,?,?)', me, kind, user, pass, pkg.id, router, now);
      return { ok: true };
    }
    const a = await one(env, `${ACCT} WHERE a.id=? AND a.owner_id=?`, Number(id) || 0, me) || bad(404, 'Account not found.');
    if (req.method === 'DELETE') await run(env, 'DELETE FROM accounts WHERE id=?', a.id);
    // Disconnect covers every package on that device, or an older one would let it straight back in.
    else if (b.action === 'disconnect' || b.action === 'reconnect') await run(env, 'UPDATE accounts SET paused=? WHERE id=? OR (router_id=? AND mac=? AND expires_at>?)', b.action === 'disconnect' ? 1 : 0, a.id, a.router_id, a.mac, now);
    else if (b.action === 'renew') await run(env, 'UPDATE accounts SET expires_at=CASE WHEN expires_at IS NULL THEN NULL ELSE MAX(expires_at,?)+? END, used=0, paused=0 WHERE id=?', now, a.hours * 36e5, a.id);
    else if (b.action === 'password') await run(env, 'UPDATE accounts SET pass=? WHERE id=?', await passFor(a.kind, b.password), a.id);
    else throw new Bad(400, 'Unknown action');
    return { ok: true };
  }

  if (what === 'vouchers' && req.method === 'POST') {
    const pkg = await packageOf(env, b.package_id, me), codes = Array.from({ length: intOf(b.count, 1, 200, 'Number of vouchers') }, voucherCode);
    await env.DB.batch(codes.map(c => q(env, "INSERT INTO accounts (owner_id,kind,username,package_id,created_at) VALUES (?,'voucher',?,?,?)", me, c, pkg.id, now)));
    return { codes, plan: pkg };
  }

  if (what === 'packages') {
    if (get) return all(env, 'SELECT * FROM packages WHERE owner_id=? AND active=1 ORDER BY mbps, price', me);
    // Hidden, not deleted: customers who already bought it keep it.
    if (req.method === 'DELETE') { await run(env, 'UPDATE packages SET active=0 WHERE id=? AND owner_id=?', Number(id), me); return { ok: true }; }
    const mbps = Number(b.mbps);
    if (!(mbps >= 0.1 && mbps <= 1000)) throw new Bad(400, 'Speed must be from 0.1 to 1000 Mb/s.');
    const v = [strOf(b.name, 24, 'Name'), mbps, intOf(b.price, 1, 250000, 'Price'), intOf(b.hours, 1, 8784, 'Hours'), intOf(b.cap_mb, 0, 1e7, 'Daily cap')];
    if (id) await run(env, 'UPDATE packages SET name=?,mbps=?,price=?,hours=?,cap_mb=? WHERE id=? AND owner_id=?', ...v, Number(id), me);
    else await run(env, 'INSERT INTO packages (name,mbps,price,hours,cap_mb,owner_id) VALUES (?,?,?,?,?,?)', ...v, me);
    return { ok: true };
  }

  if (what === 'payments') {
    if (get) return all(env, 'SELECT y.id,y.phone,y.mac,y.amount,y.status,y.receipt,y.error,y.created_at,y.paid_at,p.name plan FROM payments y JOIN packages p ON p.id=y.package_id WHERE y.owner_id=? ORDER BY y.id DESC LIMIT 300', me);
    // For money that arrived while M-Pesa never confirmed it: the owner checks their M-Pesa statement first.
    const p = await one(env, 'SELECT * FROM payments WHERE id=? AND owner_id=?', Number(id) || 0, me) || bad(404, 'Payment not found.');
    await settle(env, p, 'Confirmed by you', now); // spaces: can never be typed in as a code
    return { ok: true };
  }

  if (what === 'routers') {
    if (get) return (await all(env, 'SELECT id,name,token,iface,admin_mac,info,seen_at FROM routers WHERE owner_id=? ORDER BY id', me)).map(({ token, ...r }) => ({ ...r, online: r.seen_at > now - 6e4, install: `${url.origin}/r/${token}/install.rsc`, remove: `${url.origin}/r/${token}/uninstall.rsc` }));
    if (id) await myRouter(env, id, me);
    if (req.method === 'DELETE') {
      const { n } = await one(env, "SELECT COUNT(*) n FROM accounts WHERE router_id=? AND (expires_at>? OR kind='pppoe')", Number(id), now);
      if (n) throw new Bad(409, `${n} ${n === 1 ? 'customer still has' : 'customers still have'} time left or a PPPoE login on this router. Replacing the hardware? Keep this entry and run its install command on the new MikroTik.`);
      if (await one(env, "SELECT 1 FROM payments WHERE status='pending' AND router_id=? LIMIT 1", Number(id))) throw new Bad(409, 'A customer is paying on this router right now. Try again in 15 minutes.');
      await env.DB.batch([q(env, 'UPDATE accounts SET router_id=NULL, mac=NULL WHERE router_id=?', Number(id)), q(env, 'DELETE FROM routers WHERE id=?', Number(id))]);
      return { ok: true };
    }
    // Both end up inside a script the router runs, so only plain characters are allowed.
    const name = strOf(b.name, 40, 'Name'), iface = strOf(b.iface, 40, 'Interface');
    if (![name, iface].every(s => /^[\w .+-]+$/.test(s))) throw new Bad(400, 'Use only letters, numbers, spaces, dots and dashes.');
    if (iface === 'bridge' && !b.admin_mac) throw new Bad(400, 'Enter your computer\'s MAC address. "bridge" is usually your own network too, and you would be locked out.');
    const mac = b.admin_mac ? macOf(String(b.admin_mac).trim().replace(/-/g, ':')) : '';
    if (id) await run(env, 'UPDATE routers SET name=?, iface=?, admin_mac=? WHERE id=?', name, iface, mac, Number(id));
    // The number is the time, so a deleted router's number never goes to another owner: a late payment or an old customer page may still use it.
    else await run(env, 'INSERT INTO routers (id,owner_id,name,iface,admin_mac,token) SELECT MAX(?,COALESCE(MAX(id),0)+1),?,?,?,?,? FROM routers', now, me, name, iface, mac, randomHex(20));
    return { ok: true };
  }

  if (what === 'settings') {
    const s = await settings(env, me), m = s.mpesa || {};
    if (get) return { business: s.business || '', support: s.support || '', shared: !!s.shared, mpesa: { ...m, ...Object.fromEntries(SECRETS.map(k => [k, ''])), saved: SECRETS.filter(k => m[k]) } };
    const n = b.mpesa || {}, clean = k => String(n[k] ?? '').trim();
    const next = { mode: n.mode === 'live' ? 'live' : 'sandbox', type: ['till', 'paystack'].includes(n.type) ? n.type : 'paybill', shortcode: clean('shortcode'), till: clean('till'), account: clean('account') };
    for (const k of SECRETS) next[k] = clean(k) || m[k] || ''; // an empty box keeps the saved value
    if (![next.shortcode, next.till].every(v => /^\d{0,10}$/.test(v))) throw new Bad(400, 'Business and till numbers contain digits only.');
    if (next.paystack && !/^sk_(live|test)_\w+$/.test(next.paystack)) throw new Bad(400, 'The Paystack secret key starts with sk_live_ or sk_test_. The one that starts with pk_ is the public key.');
    if (next.type === 'till' && next.shortcode && !next.till) throw new Bad(400, 'Enter the till number too.');
    const put = (k, v) => q(env, 'INSERT INTO settings (owner_id,key,value) VALUES (?,?,?) ON CONFLICT(owner_id,key) DO UPDATE SET value=excluded.value', me, k, JSON.stringify(v));
    await env.DB.batch([put('business', String(b.business || '').trim().slice(0, 40)), put('support', String(b.support || '').trim().slice(0, 20)), put('mpesa', next)]);
    if (lacks(next).length) return { ok: true, mpesa: 'Customers cannot pay by M-Pesa yet. Still missing: ' + lacks(next).join(', ') + '.' };
    if (next.type === 'paystack') return { ok: true, mpesa: await paystack(next, '/transaction?perPage=1').then(
      () => next.paystack.startsWith('sk_live_') ? 'Paystack accepted the secret key. Make one small payment to check it.' : 'Paystack accepted the key, but it is a test key: customers get internet without real money. Use the sk_live_ key to sell.',
      e => 'Saved, but: ' + (e instanceof Bad ? e.message : 'Paystack did not answer. Try again.')) };
    return { ok: true, mpesa: await mpesaToken(env, next).then(() => 'M-Pesa accepted the consumer key and secret. Make one small payment to check the number and passkey.', e => 'Saved, but: ' + e.message) };
  }
  throw new Bad(404, 'Not found');
}

// ---------- files for the router ----------
async function routerFiles(env, req, url, [token, file]) {
  const router = await one(env, 'SELECT * FROM routers WHERE token=?', token || '') || bad(404, 'Unknown router');
  if (file === 'sync' && req.method === 'POST') {
    const report = await req.text(), now = Date.now();
    await awaitPayment(env, router, now);
    return text(await sync(env, router, report, now));
  }
  if (file === 'install.rsc') return text(!await isOpen(env, router.owner_id) ? ':error "SpotBill: this member was removed. Contact the main admin."\n' : installScript(router, url.origin, randomHex(12)));
  if (file === 'uninstall.rsc') return text(uninstallScript(router));
  if (REDIRECT_PAGES[file]) return text(REDIRECT_PAGES[file], 'text/html');
  if (file === 'login.html' || file === 'status.html') {
    const r = await fetch(env.SITE.replace(/\/$/, '') + '/portal/login.html');
    if (!r.ok) throw new Bad(502, 'Customer page not found on GitHub Pages. Check SITE in wrangler.toml.');
    return text((await r.text()).replaceAll('__API__', url.origin).replaceAll('__ROUTER__', router.id), 'text/html');
  }
  throw new Bad(404, 'Not found');
}

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url), [, area, ...rest] = url.pathname.split('/');
    try {
      if (area === 'p') return json(await portal(env, req, url, rest[0]));
      if (area === 'a') return json(await admin(env, req, url, rest));
      if (area === 'r') return await routerFiles(env, req, url, rest);
      if (area === 'cb' && req.method === 'POST') return json(await callback(env, rest[0], await req.json().catch(() => null)));
      return json({ error: 'Not found' }, 404);
    } catch (e) {
      if (e instanceof Bad) return json({ error: e.message, retry: e.retry }, e.status);
      console.error(e);
      return json({ error: 'Something went wrong. Try again.' }, 500);
    }
  },
  scheduled: (_, env, ctx) => ctx.waitUntil(checkPending(env))
};
