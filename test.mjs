import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { dayOf, phoneOf } from './worker/index.js';
import { openDb } from './dev-db.mjs';

const MAC = 'AA:BB:CC:00:00:01', MAC2 = 'AA:BB:CC:00:00:02', realFetch = globalThis.fetch, realNow = Date.now;
let env, admin, router, clock, daraja;

const call = async (path, body, { method = body ? 'POST' : 'GET', auth = true } = {}) => {
  const r = await worker.fetch(new Request('https://api.test' + path, { method, headers: auth && admin ? { authorization: 'Bearer ' + admin } : {}, body: body && (typeof body === 'string' ? body : JSON.stringify(body)) }), env);
  const t = await r.text();
  return { status: r.status, body: r.headers.get('content-type').startsWith('application/json') ? JSON.parse(t) : t };
};
const sync = async (...lines) => { clock += 10_000; const r = await call(`/r/${router.token}/sync`, ['V,7.16,hAP', ...lines].join('\n')); assert.equal(r.status, 200); return r.body.split('\n').slice(0, -1); };
const info = async mac => (await call(`/p/info?router=${router.id}&mac=${mac}`)).body;
const paid = async (mac, pkg = 1) => {
  clock += 61_000;
  const p = (await call('/p/pay', { router: router.id, mac, phone: '0712345678', package: pkg })).body.payment;
  assert.ok(p);
  const row = env.DB.raw.prepare('SELECT * FROM payments WHERE token=?').get(p);
  return { token: p, row, cb: (code = 0, amount = row.amount) => call('/cb/' + row.hook, { Body: { stkCallback: { CheckoutRequestID: row.checkout_id, ResultCode: code, ResultDesc: 'x', ...(code ? {} : { CallbackMetadata: { Item: [{ Name: 'Amount', Value: amount }, { Name: 'MpesaReceiptNumber', Value: 'SLP1' }] } }) } } }) };
};

test.beforeEach(async () => {
  clock = Date.UTC(2026, 11, 24, 9); Date.now = () => clock;
  daraja = { sent: [], query: { errorCode: '500.001.1001' } };
  globalThis.fetch = async (u, o) => {
    if (u.includes('/oauth/')) return Response.json({ access_token: 't' });
    if (u.includes('/stkpush/')) { daraja.sent.push({ url: u, ...JSON.parse(o.body) }); return Response.json({ ResponseCode: '0', CheckoutRequestID: 'ws_' + daraja.sent.length }); }
    if (u.includes('/stkpushquery/')) return Response.json(daraja.query);
    return new Response('<body data-api="__API__" data-router="__ROUTER__">');
  };
  env = { DB: openDb(), ADMIN_PASSWORD: 'correct horse', SITE: 'https://x.github.io/spotbill' };
  admin = null;
  admin = (await call('/a/login', { password: 'correct horse' })).body.token;
  await call('/a/routers', { name: 'Shop', iface: 'wlan1', admin_mac: '' });
  router = env.DB.raw.prepare('SELECT * FROM routers').get();
  await call('/a/settings', { business: 'Test', mpesa: { mode: 'sandbox', type: 'till', shortcode: '600000', till: '512345', key: 'k', secret: 's', passkey: 'p' } });
  await sync(`H,${MAC},10.5.50.10`, `H,${MAC2},10.5.50.11`);
});
test.after(() => { globalThis.fetch = realFetch; Date.now = realNow; });

test('phone numbers', () => {
  for (const p of ['0712345678', '+254 712 345 678', '712345678', '254712345678']) assert.equal(phoneOf(p), '254712345678');
  assert.equal(phoneOf('0112345678'), '254112345678');
  for (const p of ['', '071234567', '0812345678', '2547123456789']) assert.throws(() => phoneOf(p));
});

test('admin pages need the password', async () => {
  const good = admin;
  for (const bad of [null, '9999999999999.abc', good.replace(/^\d/, '9')]) { admin = bad; for (const p of ['online', 'accounts', 'packages', 'payments', 'routers', 'settings']) assert.equal((await call('/a/' + p)).status, 401); }
  assert.equal((await call('/a/login', { password: 'wrong' })).status, 403);
  admin = good; clock += 8 * 864e5;
  assert.equal((await call('/a/online')).status, 401);
});

test('payment logs the device in at the paid speed, once', async () => {
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), []);
  const p = await paid(MAC);
  assert.equal(daraja.sent[0].PartyB, '512345'); assert.equal(daraja.sent[0].BusinessShortCode, '600000'); assert.equal(daraja.sent[0].Amount, 50);
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), []); // nothing before the money
  await p.cb(); await p.cb(); await p.cb(1032); // repeats and late failures change nothing
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM accounts').get().n, 1);
  assert.equal((await call('/p/pay?id=' + p.token)).body.status, 'paid');
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), [`L,${MAC},10.5.50.10,3000k`]);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,0,0`), []);
  assert.equal((await call('/a/online')).body.revenue, 50);
});

test('nobody can fake a payment', async () => {
  const p = await paid(MAC);
  assert.equal((await call('/cb/' + p.token, { Body: { stkCallback: { ResultCode: 0 } } })).status, 404); // the customer only knows this one
  await p.cb(0, 1);
  assert.equal((await call('/p/pay?id=' + p.token)).body.status, 'failed');
  assert.equal((await info(MAC)).me, null);
});

test('lost callback is found by asking M-Pesa', async () => {
  await paid(MAC); clock += 61_000;
  const tick = async () => { let w; worker.scheduled({}, env, { waitUntil: x => { w = x; } }); await w; };
  await tick(); assert.equal((await info(MAC)).me, null);
  daraja.query = { ResponseCode: '0', ResultCode: '4999' }; clock += 61_000; await tick(); assert.equal((await info(MAC)).me, null);
  daraja.query = { ResponseCode: '0', ResultCode: '0' }; clock += 61_000; await tick(); assert.equal((await info(MAC)).me.mbps, 3);
});

test('daily cap slows to 200k, midnight restores the speed', async () => {
  await (await paid(MAC)).cb();
  await sync(`A,${MAC},10.5.50.10,sb-3000k,1000000,4000000000`);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,1000000,4998000000`), []);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,1000000,4999000000`), [`L,${MAC},10.5.50.10,200k`]);
  assert.equal((await info(MAC)).me.slowed, true);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-200k,10,10`), []); // new session, counter restarted
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), [`L,${MAC},10.5.50.10,200k`]); // reconnecting does not reset the cap
  clock = (dayOf(clock) + 1) * 864e5 - 3 * 36e5;
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-200k,20,20`), [`L,${MAC},10.5.50.10,3000k`]);
});

test('small usage survives a session ending', async () => {
  await (await paid(MAC)).cb();
  for (let i = 0; i < 3; i++) { await sync(`A,${MAC},10.5.50.10,sb-3000k,0,3000000`); await sync(`H,${MAC},10.5.50.10`); }
  assert.equal((await info(MAC)).me.used_mb, 9);
});

test('buying the same package again adds time and a fresh cap', async () => {
  await (await paid(MAC)).cb();
  const first = (await info(MAC)).me.expires_at;
  await sync(`A,${MAC},10.5.50.10,sb-3000k,0,5000000000`);
  assert.equal((await info(MAC)).me.slowed, true);
  await (await paid(MAC)).cb();
  const me = (await info(MAC)).me;
  assert.equal(me.expires_at, first + 24 * 36e5); assert.equal(me.slowed, false);
  await (await paid(MAC, 3)).cb();
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-200k,0,0`), [`L,${MAC},10.5.50.10,10000k`]);
});

test('disconnect kicks the device and keeps it out', async () => {
  await (await paid(MAC)).cb(); await (await paid(MAC, 2)).cb();
  await sync(`A,${MAC},10.5.50.10,sb-5000k,0,0`);
  const row = (await call('/a/online')).body.rows.find(r => r.online);
  await call('/a/accounts/' + row.id, { action: 'disconnect' });
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-5000k,0,0`), [`K,${MAC}`]);
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), []);
  assert.equal((await info(MAC)).blocked, true);
  await call('/a/accounts/' + row.id, { action: 'reconnect' });
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), [`L,${MAC},10.5.50.10,5000k`]);
});

test('expired package is kicked, hand-made logins are left alone', async () => {
  await (await paid(MAC)).cb(); clock += 25 * 36e5;
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,0,0`, `A,${MAC2},10.5.50.11,owner,0,0`), [`K,${MAC}`]);
});

test('voucher: one device at a time, typed loosely, expires', async () => {
  const { codes } = (await call('/a/vouchers', { package_id: 2, count: 3 })).body;
  assert.equal(new Set(codes).size, 3);
  const use = (mac, voucher) => call('/p/login', { router: router.id, mac, voucher });
  assert.equal((await use(MAC, 'NOPE2345')).status, 403);
  assert.equal((await use(MAC, codes[0].toLowerCase().replace(/^(.{4})/, '$1-'))).status, 200);
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`, `H,${MAC2},10.5.50.11`), [`L,${MAC},10.5.50.10,5000k`]);
  await use(MAC2, codes[0]);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-5000k,0,0`, `H,${MAC2},10.5.50.11`), [`K,${MAC}`, `L,${MAC2},10.5.50.11,5000k`]);
  clock += 25 * 36e5;
  assert.equal((await use(MAC, codes[0])).status, 403);
});

test('username and password', async () => {
  await call('/a/accounts', { username: 'Jane', password: 'pass1', package_id: 3 });
  const use = password => call('/p/login', { router: router.id, mac: MAC, username: 'jane', password });
  assert.equal((await use('nope')).status, 403);
  assert.equal((await use('pass1')).status, 200);
  assert.equal((await info(MAC)).me.mbps, 10);
  assert.equal((await call('/a/accounts', { username: 'jane', password: 'pass1', package_id: 3 })).status, 409);
  assert.ok(!JSON.stringify((await call('/a/accounts?kind=login')).body).includes('pass'));
});

test('M-Pesa keys never leave the server and an empty box keeps them', async () => {
  const s = (await call('/a/settings')).body;
  assert.deepEqual([s.mpesa.key, s.mpesa.secret, s.mpesa.passkey], ['', '', '']); assert.equal(s.mpesa.saved.length, 3);
  await call('/a/settings', { ...s, business: 'New name' });
  assert.equal((await call('/p/pay', { router: router.id, mac: MAC, phone: '0712345678', package: 1 })).status, 200);
});

test('customer page uses only real hotspot variables', () => {
  // RouterOS replaces every $(...) it finds, scripts included.
  const used = readFileSync(new URL('./site/portal/login.html', import.meta.url), 'utf8').match(/\$\([^)]*\)/g);
  assert.deepEqual([...new Set(used)].sort(), ['$(link-status)', '$(logged-in)', '$(mac)']);
});

test('router files', async () => {
  const rsc = (await call(`/r/${router.token}/install.rsc`)).body;
  assert.ok(rsc.includes('dst-host="api.test"') && !rsc.includes('undefined'));
  // Unquote the sync script the way RouterOS does and check it is balanced.
  const src = rsc.match(/\\r\\n" \. "(.*)"\)$/m)[1].replace(/\\r\\n/g, '\n').replace(/\\(["$\\])/g, '$1');
  for (const s of [rsc, src]) for (const [a, b] of ['{}', '[]', '()']) assert.equal(s.split(a).length, s.split(b).length, a);
  assert.ok(src.includes('. "\\n")') && !src.includes('?'));
  assert.equal((await call(`/r/${router.token}/login.html`)).body, `<body data-api="https://api.test" data-router="${router.id}">`);
  assert.ok(!/find where[^\]]*=no\b/.test(rsc)); // seen on RouterOS 7.25: field=no misses rows where the field is absent
  assert.equal((await call('/r/wrong/install.rsc')).status, 404);
  assert.equal((await call('/a/routers', { name: 'x"; /user add', iface: 'bridge' })).status, 400);
});

// ---------- faults found by the outside review ----------
const login = (mac, body) => call('/p/login', { router: router.id, mac, ...body });

test('a payer whose phone changed address gets the package back with the M-Pesa code', async () => {
  await (await paid(MAC)).cb();
  assert.equal((await login(MAC2, { voucher: 'slp1' })).status, 200);
  assert.equal((await info(MAC2)).me.mbps, 3); assert.equal((await info(MAC)).me, null);
});

test('the owner can read out a code when M-Pesa gave no receipt', async () => {
  const p = await paid(MAC);
  await call('/a/payments/' + p.row.id, {});
  const { who, code } = (await call('/a/online')).body.rows[0];
  assert.equal(who, '254712345678'); assert.match(code, /^[A-Z2-9]{8}$/);
  assert.equal((await login(MAC2, { voucher: code })).status, 200);
  assert.equal((await login(MAC, { voucher: 'MANUAL' })).status, 403);
});

test('a router can be edited, and not removed while customers have time left', async () => {
  await (await paid(MAC)).cb();
  assert.equal((await call('/a/routers/' + router.id, null, { method: 'DELETE' })).status, 409);
  assert.equal((await call('/a/routers/' + router.id, { name: 'New', iface: 'ether3', admin_mac: '' })).status, 200);
  assert.equal(env.DB.raw.prepare('SELECT iface FROM routers WHERE token=?').get(router.token).iface, 'ether3');
  assert.equal((await info(MAC)).me.mbps, 3);
  clock += 25 * 36e5;
  assert.equal((await call('/a/routers/' + router.id, null, { method: 'DELETE' })).status, 200);
});

test('only devices on the WiFi can start a payment', async () => {
  const p = await call('/p/pay', { router: router.id, mac: '02:00:00:00:00:99', phone: '0712345678', package: 1 });
  assert.equal(p.status, 409); assert.equal(p.body.retry, true); assert.equal(daraja.sent.length, 0);
});

test('one device guessing does not block the others', async () => {
  for (let i = 0; i < 60; i++) await login(MAC, { voucher: 'WRONG' + i });
  assert.equal((await login(MAC, { voucher: 'WRONG' })).status, 429);
  const { codes } = (await call('/a/vouchers', { package_id: 1, count: 1 })).body;
  assert.equal((await login(MAC2, { voucher: codes[0] })).status, 200);
});

test('logging out between reports does not hide usage', async () => {
  await (await paid(MAC)).cb();
  for (let i = 0; i < 6; i++) await sync(`G,${MAC},1000000,999000000`, `H,${MAC},10.5.50.10`);
  assert.equal((await info(MAC)).me.slowed, true);
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), [`L,${MAC},10.5.50.10,200k`]);
});

test('a session that ends is counted once', async () => {
  await (await paid(MAC)).cb();
  await sync(`A,${MAC},10.5.50.10,sb-3000k,0,100000000`);
  await sync(`G,${MAC},0,102000000`, `A,${MAC},10.5.50.10,sb-3000k,0,5000000`);
  assert.equal((await info(MAC)).me.used_mb, 107);
});

test('paying while on a voucher does not put the money on the voucher', async () => {
  const { codes } = (await call('/a/vouchers', { package_id: 1, count: 1 })).body;
  await login(MAC, { voucher: codes[0] });
  await (await paid(MAC)).cb();
  await login(MAC2, { voucher: codes[0] });
  assert.equal((await info(MAC)).me.mbps, 3);
});

test('a device that got a new IP address is moved there once the old one goes quiet', async () => {
  await (await paid(MAC)).cb();
  await sync(`A,${MAC},10.5.50.10,sb-3000k,0,5000`);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,0,9000`, `H,${MAC},10.5.50.99`), []);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,0,9000`, `H,${MAC},10.5.50.99`), [`L,${MAC},10.5.50.99,3000k`]);
});

test('the installer downloads everything before it changes anything, and lets the owner in first', async () => {
  await call('/a/routers/' + router.id, { name: 'Shop', iface: 'bridge', admin_mac: 'AA:AA:AA:AA:AA:AA' });
  const rsc = (await call(`/r/${router.token}/install.rsc`)).body, at = t => { const i = rsc.indexOf(t); assert.ok(i > 0, t); return i; };
  assert.ok(at(':foreach f in=') < at('/ip address add') && at(':foreach f in=') < at('scheduler remove'));
  assert.ok(at('type=bypassed') < at('/ip hotspot add'));
  assert.equal((await call('/a/routers', { name: 'x', iface: 'bridge' })).status, 400); // default LAN without the owner's own device
});

// ---------- PPPoE ----------
const newPpp = (username = '0712345678', package_id = 1) => call('/a/accounts', { kind: 'pppoe', username, password: 'shop1', package_id, router_id: router.id });
const pppRow = async () => (await call('/a/accounts?kind=pppoe')).body[0];
const stored = u => { const [, name, pass, rate, rev] = u.split(','); return { name: name.slice(1), pass: pass.slice(1), line: `S,${name.slice(1)},${rate}-${rev}`, rate }; };

test('PPPoE: login is stored on the router once, time starts at the first connection', async () => {
  assert.equal((await newPpp()).status, 200);
  const [u] = await sync(), s = stored(u);
  assert.deepEqual([s.name, s.pass, s.rate], ['0712345678', 'shop1', '3000k']);
  assert.deepEqual(await sync(s.line), []); assert.equal((await pppRow()).expires_at, null);
  assert.deepEqual(await sync(s.line, 'P,0712345678,10.5.60.10,0,0'), []);
  assert.equal((await pppRow()).expires_at, clock + 24 * 36e5);
  const d = (await call('/a/online')).body.rows[0];
  assert.deepEqual([d.kind, d.online, d.ip], ['pppoe', true, '10.5.60.10']);
  assert.ok(!JSON.stringify([await pppRow(), d]).includes('shop1'));
});

test('PPPoE: cap slows, midnight restores, expiry and renewal work', async () => {
  await newPpp(); let s = stored((await sync())[0]);
  await sync(s.line, 'P,0712345678,10.5.60.10,0,1000');
  const slow = stored((await sync(s.line, 'P,0712345678,10.5.60.10,0,5000001000'))[0]);
  assert.equal(slow.rate, '200k');
  assert.deepEqual(await sync(slow.line), []); // redialling does not reset the cap
  clock = (dayOf(clock) + 1) * 864e5 - 3 * 36e5;
  assert.equal(stored((await sync(slow.line, 'P,0712345678,10.5.60.10,0,10'))[0]).rate, '3000k');
  clock += 25 * 36e5;
  assert.deepEqual(await sync(s.line, 'P,0712345678,10.5.60.10,0,20'), ['X,=0712345678']);
  assert.deepEqual(await sync(), []);
  await call('/a/accounts/' + (await pppRow()).id, { action: 'renew' });
  assert.equal(stored((await sync())[0]).rate, '3000k');
});

test('PPPoE: disconnect, reconnect, new password and delete reach the router', async () => {
  await newPpp(); const s = stored((await sync())[0]), { id } = await pppRow(), on = [s.line, 'P,0712345678,10.5.60.10,0,0'];
  await sync(...on);
  await call('/a/accounts/' + id, { action: 'disconnect' });
  assert.deepEqual(await sync(...on), ['X,=0712345678']);
  assert.deepEqual(await sync('P,0712345678,10.5.60.10,0,0'), ['X,=0712345678']); // login gone, session still up
  await call('/a/accounts/' + id, { action: 'reconnect' });
  assert.equal(stored((await sync())[0]).line, s.line);
  assert.equal((await call('/a/accounts/' + id, { action: 'password', password: 'a,b"c$d' })).status, 400);
  await call('/a/accounts/' + id, { action: 'password', password: '0099' });
  assert.equal(stored((await sync(...on))[0]).pass, '0099');
  assert.equal((await call('/a/routers/' + router.id, null, { method: 'DELETE' })).status, 409);
  await call('/a/accounts/' + id, null, { method: 'DELETE' });
  assert.deepEqual(await sync(...on), ['X,=0712345678']);
});

test('PPPoE: a username is not a voucher, and hand-made logins are left alone', async () => {
  await newPpp(); await sync(`H,${MAC},10.5.50.10`);
  assert.equal((await login(MAC, { voucher: '0712345678' })).status, 403);
  assert.equal((await login(MAC, { username: '0712345678', password: 'shop1' })).status, 403);
  await call('/a/accounts/' + (await pppRow()).id, null, { method: 'DELETE' });
  assert.deepEqual(await sync('P,owner,10.9.9.9,5,5'), []);
});

test('PPPoE: the router check does not read every old account', () => {
  const plan = env.DB.raw.prepare("EXPLAIN QUERY PLAN SELECT * FROM accounts a WHERE a.router_id=1 AND a.kind='pppoe'").all();
  assert.match(JSON.stringify(plan), /accounts_pppoe/);
});
