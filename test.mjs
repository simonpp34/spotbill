import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker, { dayOf, phoneOf } from './worker/index.js';
import { openDb } from './dev-db.mjs';

const MAC = 'AA:BB:CC:00:00:01', MAC2 = 'AA:BB:CC:00:00:02', realFetch = globalThis.fetch, realNow = Date.now, realTimer = globalThis.setTimeout;
let env, admin, router, clock, daraja, paystack;

const call = async (path, body, { method = body ? 'POST' : 'GET', auth = true } = {}) => {
  const r = await worker.fetch(new Request('https://api.test' + path, { method, headers: auth && admin ? { authorization: 'Bearer ' + admin } : {}, body: body && (typeof body === 'string' ? body : JSON.stringify(body)) }), env);
  const t = await r.text();
  return { status: r.status, body: r.headers.get('content-type').startsWith('application/json') ? JSON.parse(t) : t };
};
const sync = async (...lines) => { clock += 10_000; const r = await call(`/r/${router.token}/sync`, ['V,7.16,hAP', ...lines].join('\n')); assert.equal(r.status, 200); return r.body.split('\n').slice(0, -1); };
const info = async mac => (await call(`/p/info?router=${router.id}&mac=${mac}`)).body;
const seen = async mac => (await call('/a/online')).body.rows.find(r => r.mac === mac); // what the owner sees of a device
const paid = async (mac, pkg = 1) => {
  clock += 61_000;
  const p = (await call('/p/pay', { router: router.id, mac, phone: '0712345678', package: pkg })).body.payment;
  assert.ok(p);
  const row = env.DB.raw.prepare('SELECT * FROM payments WHERE token=?').get(p);
  return { token: p, row, cb: (code = 0, amount = row.amount) => call('/cb/' + row.hook, { Body: { stkCallback: { CheckoutRequestID: row.checkout_id, ResultCode: code, ResultDesc: 'x', ...(code ? {} : { CallbackMetadata: { Item: [{ Name: 'Amount', Value: amount }, { Name: 'MpesaReceiptNumber', Value: 'SLP1' }] } }) } } }) };
};

test.beforeEach(async () => {
  clock = Date.UTC(2026, 11, 24, 9); Date.now = () => clock;
  globalThis.setTimeout = (f, ms) => realTimer(() => { clock += ms; f(); }, 0); // waiting costs no real time
  daraja = { sent: [], query: { errorCode: '500.001.1001' } };
  globalThis.fetch = async (u, o) => {
    if (u.startsWith('https://api.paystack.co/')) return paystack(u.slice(23), o);
    if (u.includes('/oauth/')) return Response.json({ access_token: 't' });
    if (u.includes('/stkpush/')) { daraja.sent.push({ url: u, ...JSON.parse(o.body) }); return Response.json({ ResponseCode: '0', CheckoutRequestID: 'ws_' + daraja.sent.length }); }
    if (u.includes('/stkpushquery/')) return Response.json(daraja.query);
    return new Response('<body data-api="__API__" data-router="__ROUTER__">');
  };
  env = { DB: openDb(), ADMIN_PASSWORD: 'correct horse', SITE: 'https://x.github.io/spotbill' };
  admin = null;
  admin = (await call('/a/login', { site: 'admin', username: 'admin', password: 'correct horse' })).body.token;
  await call('/a/routers', { name: 'Shop', iface: 'wlan1', admin_mac: '' });
  router = env.DB.raw.prepare('SELECT * FROM routers').get();
  await call('/a/settings', { business: 'Test', mpesa: { mode: 'sandbox', type: 'till', shortcode: '600000', till: '512345', key: 'k', secret: 's', passkey: 'p' } });
  await sync(`H,${MAC},10.5.50.10`, `H,${MAC2},10.5.50.11`);
});
test.after(() => { globalThis.fetch = realFetch; Date.now = realNow; globalThis.setTimeout = realTimer; });

test('phone numbers', () => {
  for (const p of ['0712345678', '+254 712 345 678', '712345678', '254712345678']) assert.equal(phoneOf(p), '254712345678');
  assert.equal(phoneOf('0112345678'), '254112345678');
  for (const p of ['', '071234567', '0812345678', '2547123456789']) assert.throws(() => phoneOf(p));
});

test('admin pages need the password', async () => {
  const good = admin;
  for (const bad of [null, '9999999999999.abc', '1.9999999999999.abc', good.replace(/^\d/, '2'), good.replace(/\.\d/, '.9')]) { admin = bad; for (const p of ['online', 'accounts', 'packages', 'payments', 'routers', 'settings', 'members']) assert.equal((await call('/a/' + p)).status, 401); }
  assert.equal((await call('/a/login', { username: 'admin', password: 'wrong' })).status, 403);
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

test('Paystack: the customer gets the same M-Pesa request, and is online only after Paystack confirms the full amount', async () => {
  let sent, answer = { status: 'ongoing' };
  paystack = (path, o) => {
    assert.equal(o.headers.authorization, 'Bearer sk_live_abc');
    if (path === '/charge') { sent = JSON.parse(o.body); return Response.json({ status: true, data: { status: 'pay_offline', reference: sent.reference } }); }
    if (path === '/transaction/verify/' + sent?.reference) return Response.json({ status: true, data: answer });
    return Response.json({ status: true, data: [] });
  };
  const save = k => call('/a/settings', { business: 'T', mpesa: { type: 'paystack', paystack: k } });
  assert.equal((await save('pk_live_abc')).status, 400); // the public key by mistake
  assert.match((await save('')).body.mpesa, /Still missing: Paystack secret key\.$/); assert.equal((await info(MAC)).mpesa, false);
  assert.match((await save('sk_live_abc')).body.mpesa, /accepted the secret key/); assert.equal((await info(MAC)).mpesa, true);
  assert.equal((await call('/a/settings')).body.mpesa.paystack, '');
  const status = async id => { clock += 11_000; return (await call('/p/pay?id=' + id)).body; };

  const p = await paid(MAC);
  assert.deepEqual([sent.amount, sent.currency, sent.mobile_money], [5000, 'KES', { phone: '+254712345678', provider: 'mpesa' }]);
  assert.ok(!JSON.stringify(sent).includes(p.row.hook)); assert.equal(daraja.sent.length, 0);
  assert.equal((await status(p.token)).status, 'pending'); assert.equal((await info(MAC)).me, null);
  answer = { status: 'success', amount: 5000, currency: 'KES', receipt_number: 'SLP9' };
  assert.equal((await status(p.token)).status, 'paid'); await status(p.token);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM accounts').get().n, 1); assert.equal((await info(MAC)).me.mbps, 3);
  assert.equal((await call('/p/login', { router: router.id, mac: MAC2, voucher: 'slp9' })).status, 200);

  for (const [a, error] of [[{ status: 'success', amount: 100, currency: 'KES' }, 'Paid KES 1, expected 50'], [{ status: 'failed', message: 'Cancelled' }, 'Cancelled']]) {
    const x = await paid(MAC2); answer = a; assert.deepEqual(await status(x.token), { status: 'failed', error });
  }
  // The customer closed the page: the check that runs every minute still finds the money.
  const late = await paid(MAC); answer = { status: 'success', amount: 5000, currency: 'KES' }; clock += 61_000;
  let w; worker.scheduled({}, env, { waitUntil: x => { w = x; } }); await w;
  assert.equal(env.DB.raw.prepare('SELECT status FROM payments WHERE token=?').get(late.token).status, 'paid');

  paystack = () => Response.json({ status: false, message: 'Invalid key' }, { status: 401 });
  assert.match((await save('')).body.mpesa, /Saved, but: Paystack refused the secret key/);
  clock += 61_000; assert.equal((await call('/p/pay', { router: router.id, mac: MAC, phone: '0712345678', package: 1 })).status, 502);
});

test('while a customer pays, the router waits a few seconds for the answer and lets them in at once', async () => {
  let asked = 0, paidAt = 3;
  paystack = path => Response.json({ status: true, data: path.startsWith('/transaction/verify/') ? ++asked >= paidAt ? { status: 'success', amount: 5000, currency: 'KES' } : { status: 'ongoing' } : {} });
  await call('/a/settings', { business: 'T', mpesa: { type: 'paystack', paystack: 'sk_live_abc' } });
  const wait = async () => { const t = clock, out = await sync(`H,${MAC},10.5.50.10`, `H,${MAC2},10.5.50.11`); return [clock - t - 10_000, out]; }; // sync() itself moves the clock 10 s
  assert.deepEqual(await wait(), [0, []]); // nobody is paying: no waiting
  await paid(MAC);
  assert.deepEqual(await wait(), [4000, [`L,${MAC},10.5.50.10,3000k`]]); // the third look finds the money, same answer
  paidAt = Infinity; await paid(MAC2);
  await sync(`A,${MAC},10.5.50.10,sb-3000k,0,0`, `H,${MAC2},10.5.50.11`);
  assert.deepEqual(await wait(), [6000, [`L,${MAC},10.5.50.10,3000k`]]); // never longer, and other customers still get their answer
  paystack = () => new Promise(() => {}); // Paystack hangs
  assert.equal((await wait())[0], 6000);
});

test('daily cap slows to 200k, midnight restores the speed', async () => {
  await (await paid(MAC)).cb();
  await sync(`A,${MAC},10.5.50.10,sb-3000k,1000000,4000000000`);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,1000000,4998000000`), []);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,1000000,4999000000`), [`L,${MAC},10.5.50.10,200k`]);
  assert.equal((await seen(MAC)).slowed, true);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-200k,10,10`), []); // new session, counter restarted
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), [`L,${MAC},10.5.50.10,200k`]); // reconnecting does not reset the cap
  clock = (dayOf(clock) + 1) * 864e5 - 3 * 36e5;
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-200k,20,20`), [`L,${MAC},10.5.50.10,3000k`]);
});

test('a customer is never told about the daily cap, also not when slowed', async () => {
  await (await paid(MAC)).cb();
  await sync(`A,${MAC},10.5.50.10,sb-3000k,0,5000000000`);
  const page = await info(MAC);
  assert.equal((await seen(MAC)).slowed, true);
  assert.deepEqual(Object.keys(page.me).sort(), ['adds', 'expires_at', 'mbps', 'plan']);
  assert.ok(page.packages.length); for (const p of page.packages) assert.deepEqual(Object.keys(p).sort(), ['hours', 'id', 'mbps', 'name', 'price']);
  assert.doesNotMatch(readFileSync(new URL('./site/portal/login.html', import.meta.url), 'utf8'), /cap_mb|used_mb|slowed|limit|200 Kb|\bGB\b/i);
});

test('small usage survives a session ending', async () => {
  await (await paid(MAC)).cb();
  for (let i = 0; i < 3; i++) { await sync(`A,${MAC},10.5.50.10,sb-3000k,0,3000000`); await sync(`H,${MAC},10.5.50.10`); }
  assert.equal((await seen(MAC)).used_mb, 9);
});

test('buying the same package again adds time and a fresh cap', async () => {
  await (await paid(MAC)).cb();
  const first = (await info(MAC)).me.expires_at;
  await sync(`A,${MAC},10.5.50.10,sb-3000k,0,5000000000`);
  assert.equal((await seen(MAC)).slowed, true);
  await (await paid(MAC)).cb();
  assert.equal((await info(MAC)).me.expires_at, first + 24 * 36e5); assert.equal((await seen(MAC)).slowed, false);
  await (await paid(MAC, 3)).cb();
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-200k,0,0`), [`L,${MAC},10.5.50.10,10000k`]);
});

test('heavy use is written rarely, for the daily database limit, and still counts every byte', async () => {
  const macs = [1, 2, 3, 4, 5].map(i => 'AA:BB:CC:00:01:0' + i), real = env.DB; let writes = 0;
  clock = dayOf(clock) * 864e5 - 3 * 36e5; // midnight in Kenya
  for (const m of macs) env.DB.raw.prepare("INSERT INTO accounts (kind,username,package_id,router_id,mac,created_at,activated_at,expires_at) VALUES ('mpesa',?,1,?,?,0,?,?)").run(m, router.id, m, clock, clock + 2 * 864e5);
  env.DB = { raw: real.raw, prepare: real.prepare, batch: l => { writes += l.length; return real.batch(l); } };
  for (let i = 1; i <= 1000; i++) await sync(...macs.map(m => `A,${m},10.5.50.10,sb-3000k,0,${i * 4.9e6}`));
  assert.ok(writes < 1000 + 5 * 60, writes + ' writes'); // one for each report, then about 50 for each of 5 customers
  for (const m of macs) assert.equal((await seen(m)).used_mb, 4900);
});

test('paying again gives a fresh cap on a small package too', async () => {
  await call('/a/packages', { name: 'Mini', mbps: 3, price: 10, hours: 24, cap_mb: 60 });
  const id = raw("SELECT id FROM packages WHERE name='Mini'").id;
  await (await paid(MAC, id)).cb();
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,0,61000000`), [`L,${MAC},10.5.50.10,200k`]);
  await (await paid(MAC, id)).cb();
  assert.equal((await seen(MAC)).used_mb, 0);
  assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-200k,0,0`), [`L,${MAC},10.5.50.10,3000k`]);
});

test('M-Pesa is offered only when every detail is filled in, and the owner is told what is missing', async () => {
  const all = { mode: 'live', type: 'paybill', shortcode: '600000', key: 'k', secret: 's', passkey: 'p' }, names = { shortcode: 'Paybill or store number', key: 'consumer key', secret: 'consumer secret', passkey: 'passkey' };
  for (const k in names) {
    env.DB.raw.exec("DELETE FROM settings WHERE key='mpesa'");
    const r = await call('/a/settings', { business: 'T', mpesa: { ...all, [k]: '' } });
    assert.ok(r.body.mpesa.endsWith('Still missing: ' + names[k] + '.'), r.body.mpesa); assert.equal((await info(MAC)).mpesa, false);
  }
  assert.match((await call('/a/settings', { business: 'T', mpesa: all })).body.mpesa, /accepted the consumer key and secret/); assert.equal((await info(MAC)).mpesa, true);
});

test('the customer page is told which package adds time', async () => {
  const left = async () => ((await info(MAC)).me.expires_at - clock) / 36e5;
  await (await paid(MAC, 1)).cb(); assert.equal((await info(MAC)).me.adds, 1);
  await (await paid(MAC, 1)).cb(); assert.ok(await left() > 47);
  await (await paid(MAC, 2)).cb(); assert.equal((await info(MAC)).me.adds, 2); assert.equal(await left(), 24);
  const { codes } = (await call('/a/vouchers', { package_id: 1, count: 1 })).body;
  await login(MAC2, { voucher: codes[0] }); assert.equal((await info(MAC2)).me.adds, 0);
  await (await paid(MAC2, 1)).cb(); assert.equal(((await info(MAC2)).me.expires_at - clock) / 36e5, 24); // a voucher is never extended
});

test('customers of a removed member keep paid time on a new device address, and nothing new starts', async () => {
  const juma = await asMember(); await as(juma, async () => { await call('/a/routers', { name: 'Juma', iface: 'wlan1' }); await call('/a/settings', { business: 'J', mpesa: { shortcode: '1', key: 'a', secret: 'b', passkey: 'c' } }); });
  router = raw('SELECT * FROM routers WHERE owner_id=2'); await sync(`H,${MAC},10.5.50.10`, `H,${MAC2},10.5.50.11`);
  const { codes } = (await as(juma, () => call('/a/vouchers', { package_id: 4, count: 1 }))).body;
  await (await paid(MAC, 4)).cb(); const end = (await info(MAC)).me.expires_at;
  await call('/a/members/2', { action: 'remove' });
  assert.equal((await login(MAC2, { voucher: codes[0] })).status, 403);
  assert.equal((await call('/p/pay', { router: router.id, mac: MAC2, phone: '0712345678', package: 4 })).status, 403);
  const page = await info(MAC2); assert.deepEqual([page.packages, page.mpesa], [[], false]);
  assert.equal((await login(MAC2, { voucher: 'SLP1' })).status, 200); assert.equal((await info(MAC2)).me.expires_at, end);
  assert.deepEqual(await sync(`H,${MAC2},10.5.50.11`), [`L,${MAC2},10.5.50.11,3000k`]);
});

test('a removed router cannot hand its late payment to another owner', async () => {
  const juma = await asMember(), old = router, p = await paid(MAC), gone = () => call('/a/routers/' + old.id, null, { method: 'DELETE' });
  assert.equal((await gone()).status, 409); // the customer may be typing the PIN
  await p.cb(1032); assert.equal((await gone()).status, 200);
  await as(juma, () => call('/a/routers', { name: 'Juma', iface: 'wlan1' }));
  router = raw('SELECT * FROM routers'); assert.equal(router.owner_id, 2); assert.notEqual(router.id, old.id);
  await sync(`H,${MAC},10.5.50.10`); await p.cb(); // M-Pesa reports success after all
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), []);
  await as(juma, () => call('/a/routers', { name: 'Second', iface: 'wlan2' })); assert.equal(raw('SELECT COUNT(*) n FROM routers').n, 2); // same millisecond
});

test('installing on another interface first clears the old one', async () => {
  await call('/a/routers/' + router.id, { name: 'Shop', iface: 'ether5' });
  const s = (await call(`/r/${router.token}/install.rsc`)).body, at = t => { const i = s.indexOf(t); assert.ok(i > 0, t); return i; };
  assert.ok(at('could not download') < at('hotspot remove [find where name="spotbill" interface!=$sbIf]'));
  for (const [off, on] of [['/ip hotspot remove', '/ip hotspot add '], ['/ip pool remove [find where name="spotbill"]', '/ip pool add name=spotbill '], ['/ip dhcp-server remove', '/ip dhcp-server add'], ['/ip address remove', '/ip address add']]) assert.ok(at(off) < at(on), on);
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
  assert.deepEqual([...new Set(used)].sort(), ['$(link-orig-esc)', '$(link-status)', '$(logged-in)', '$(mac)']);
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
  assert.equal((await seen(MAC)).slowed, true);
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), [`L,${MAC},10.5.50.10,200k`]);
});

test('a session that ends is counted once', async () => {
  await (await paid(MAC)).cb();
  await sync(`A,${MAC},10.5.50.10,sb-3000k,0,100000000`);
  await sync(`G,${MAC},0,102000000`, `A,${MAC},10.5.50.10,sb-3000k,0,5000000`);
  assert.equal((await seen(MAC)).used_mb, 107);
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

test('hotspot mode: what a paid phone receives cannot be shared on, and removing SpotBill undoes it', async () => {
  const get = async f => (await call(`/r/${router.token}/${f}.rsc`)).body, add = '/ip firewall mangle add chain=postrouting out-interface=$sbIf action=change-ttl new-ttl=set:1 comment=spotbill\n', del = '/ip firewall mangle remove [find where comment="spotbill"]';
  const rsc = await get('install');
  assert.equal(rsc.split(add).length, 2); assert.ok(rsc.indexOf(del) > 0 && rsc.indexOf(del) < rsc.indexOf(add)); // installing twice leaves one rule
  assert.ok((await get('uninstall')).includes(del));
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

// ---------- other admins ----------
const signIn = (username, password, site = 'members') => call('/a/login', { site, username, password });
const asMember = async (username = 'juma') => {
  assert.equal((await call('/a/members', { name: 'Juma Net', username, password: 'member-pw' })).status, 200);
  return (await signIn(username, 'member-pw')).body.token;
};
const as = async (token, fn) => { const was = admin; admin = token; try { return await fn(); } finally { admin = was; } };
const raw = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);

test('members: each one sees and changes only their own things', async () => {
  await call('/a/accounts', { username: 'jane', password: 'pass1', package_id: 1 }); await newPpp();
  const { codes } = (await call('/a/vouchers', { package_id: 1, count: 1 })).body, p = await paid(MAC); await p.cb();
  const mine = JSON.stringify(env.DB.raw.prepare('SELECT * FROM accounts').all()), juma = await asMember();
  await as(juma, async () => {
    for (const list of ['accounts?kind=login', 'accounts?kind=voucher', 'accounts?kind=pppoe', 'payments', 'routers']) assert.deepEqual((await call('/a/' + list)).body, [], list);
    const o = (await call('/a/online')).body; assert.deepEqual([o.rows.length, o.revenue, o.waiting, o.routers], [0, 0, 0, 0]);
    const s = (await call('/a/settings')).body; assert.equal(s.business, 'Juma Net'); assert.deepEqual(s.mpesa.saved, []);
    const own = (await call('/a/packages')).body; assert.equal(own.length, 3); assert.ok(own.every(x => x.id > 3));
    // the main admin's rows, by number
    for (let id = 1; id <= 4; id++) {
      for (const action of ['disconnect', 'reconnect', 'renew', 'password']) assert.equal((await call('/a/accounts/' + id, { action, password: 'stolen1' })).status, 404);
      assert.equal((await call('/a/accounts/' + id, null, { method: 'DELETE' })).status, 404);
    }
    assert.equal((await call('/a/payments/' + p.row.id, {})).status, 404);
    assert.equal((await call('/a/routers/' + router.id, { name: 'x', iface: 'y' })).status, 404);
    assert.equal((await call('/a/routers/' + router.id, null, { method: 'DELETE' })).status, 404);
    assert.equal((await call('/a/vouchers', { package_id: 1, count: 1 })).status, 404);
    assert.equal((await call('/a/accounts', { username: 'x1', password: 'pass1', package_id: 1 })).status, 404);
    assert.equal((await call('/a/accounts', { kind: 'pppoe', username: 'x1', password: 'pass1', package_id: own[0].id, router_id: router.id })).status, 404);
    await call('/a/packages/1', { name: 'Hacked', mbps: 1, price: 1, hours: 1, cap_mb: 0 }); await call('/a/packages/1', null, { method: 'DELETE' });
    await call('/a/settings', { business: 'Juma Net 2', mpesa: { type: 'paybill', shortcode: '111111', key: 'jk', secret: 'js', passkey: 'jp' } });
    assert.equal((await call('/a/accounts', { username: 'jane', password: 'other1', package_id: own[0].id })).status, 200); // same name, another business
    for (const b of [undefined, { name: 'x', username: 'evil', password: 'member-pw' }]) assert.equal((await call('/a/members', b)).status, 403);
    assert.equal((await call('/a/members/1', { action: 'password', password: 'stolen-pw' })).status, 403);
  });
  assert.equal(JSON.stringify(env.DB.raw.prepare('SELECT * FROM accounts WHERE owner_id=1').all()), mine);
  assert.deepEqual({ ...raw('SELECT name,price,active FROM packages WHERE id=1') }, { name: 'Basic', price: 50, active: 1 });
  assert.equal((await call('/a/settings')).body.business, 'Test');
  assert.ok(codes[0]);
});

test('members: their customers pay them, and their vouchers and logins work only on their own routers', async () => {
  const juma = await asMember(), shop = router; let theirs;
  await as(juma, async () => {
    await call('/a/routers', { name: 'Juma', iface: 'wlan1' });
    await call('/a/settings', { business: 'Juma Net', mpesa: { type: 'paybill', shortcode: '111111', key: 'jk', secret: 'js', passkey: 'jp' } });
    theirs = (await call('/a/packages')).body[1];
    await call('/a/accounts', { username: 'jane', password: 'jumas1', package_id: theirs.id });
  });
  await call('/a/accounts', { username: 'jane', password: 'mine11', package_id: 1 });
  const { codes } = (await call('/a/vouchers', { package_id: 1, count: 1 })).body;
  await (await paid(MAC2)).cb(); // main admin's sale, receipt SLP1
  router = raw('SELECT * FROM routers WHERE owner_id=2'); await sync(`H,${MAC},10.5.50.10`);
  assert.equal((await info(MAC)).business, 'Juma Net');
  assert.equal((await login(MAC, { voucher: codes[0] })).status, 403);
  assert.equal((await login(MAC, { voucher: 'SLP1' })).status, 403);
  assert.equal((await login(MAC, { username: 'jane', password: 'mine11' })).status, 403);
  assert.equal((await call('/p/pay', { router: router.id, mac: MAC, phone: '0712345678', package: 1 })).status, 404);
  const p = await paid(MAC, theirs.id); assert.equal(daraja.sent.at(-1).PartyB, '111111'); await p.cb();
  assert.deepEqual(await sync(`H,${MAC},10.5.50.10`), [`L,${MAC},10.5.50.10,5000k`]);
  assert.equal((await as(juma, () => call('/a/online'))).body.revenue, theirs.price);
  assert.equal((await call('/a/online')).body.revenue, 50);
  assert.equal((await login(MAC, { username: 'jane', password: 'jumas1' })).status, 200);
  router = shop;
});

test('members: the main admin sees devices and money only while invited, and can never change them', async () => {
  const juma = await asMember(), other = await asMember('asha'), shop = router, member = (path, on) => as(juma, () => call(path, on)), see = what => call(`/a/${what}?member=2`);
  await member('/a/routers', { name: 'Juma', iface: 'wlan1' }); await member('/a/settings', { business: 'J', mpesa: { shortcode: '1', key: 'a', secret: 'b', passkey: 'c' } });
  router = raw('SELECT * FROM routers WHERE owner_id=2'); await sync(`H,${MAC},10.5.50.10`); await (await paid(MAC, 4)).cb(); await sync(`A,${MAC},10.5.50.10,sb-3000k,0,0`);
  const refused = async () => { for (const w of ['online', 'payments']) { const r = await see(w); assert.equal(r.status, 403); assert.ok(!JSON.stringify(r.body).includes('2547')); } assert.equal((await call('/a/members')).body.find(m => m.id === 2).shared, 0); };
  await refused();
  assert.ok(!/2547|50/.test(JSON.stringify((await call('/a/members')).body.map(({ id, name, username, main, active, created_at, ...rest }) => rest)))); // the list itself gives nothing away
  assert.equal((await call('/a/share', { on: true })).status, 403); await as(other, () => call('/a/share', { on: true })); await refused(); // nobody else can open it
  await member('/a/share', { on: 'yes' }); await refused();
  await member('/a/share', { on: true }); assert.equal((await member('/a/settings')).body.shared, true);
  const o = (await see('online')).body; assert.deepEqual([o.rows.length, o.rows[0].online, o.revenue, o.total], [1, true, 50, 50]);
  assert.equal((await see('payments')).body[0].phone, '254712345678'); assert.equal((await call('/a/members')).body.find(m => m.id === 2).shared, 1);
  // looking only
  const id = o.rows[0].id, before = JSON.stringify(env.DB.raw.prepare('SELECT * FROM accounts').all());
  for (const [p, b, method] of [['accounts/' + id, { action: 'disconnect' }], ['accounts/' + id, null, 'DELETE'], ['payments/1', {}], ['settings', { business: 'x' }], ['share', { on: false }], ['routers', { name: 'x', iface: 'y' }], ['vouchers', { package_id: 4, count: 1 }]]) assert.equal((await call(`/a/${p}?member=2`, b, method && { method })).status, 403, p);
  for (const p of ['routers', 'settings', 'packages', 'accounts', 'members']) assert.equal((await see(p)).status, 403, p);
  assert.equal(JSON.stringify(env.DB.raw.prepare('SELECT * FROM accounts').all()), before);
  for (const m of ['2', '1', '3', 'x', '']) assert.equal((await as(other, () => call('/a/online?member=' + m))).status, 403); // a member cannot look at anyone
  for (const m of ['1', '99', 'x', '']) assert.equal((await call('/a/online?member=' + m)).status, 403);
  await member('/a/settings', { business: 'J2', mpesa: {} }); assert.equal((await see('online')).status, 200); // saving settings keeps the invite
  await call('/a/members/2', { action: 'remove' }); await refused(); await call('/a/members/2', { action: 'restore' });
  await as((await signIn('juma', 'member-pw')).body.token, () => call('/a/share', { on: false })); await refused();
  router = shop;
});

test('members: each website lets in only its own people', async () => {
  await asMember();
  assert.equal((await signIn('juma', 'member-pw', 'admin')).body.error, 'You are a member. Sign in on the members website.');
  assert.equal((await signIn('admin', 'correct horse', 'members')).body.error, 'You are the main admin. Sign in on the admin website.');
  assert.equal((await signIn('admin', 'correct horse', undefined)).status, 403); assert.equal((await signIn('admin', 'correct horse', 'admin')).status, 200);
  for (const site of ['admin', 'members']) assert.equal((await signIn('admin', 'wrong', site)).body.error, 'Wrong username or password.'); // says nothing without the password
});

test('members: remove, add back and new password', async () => {
  const juma = await asMember(), shop = router, is = async n => assert.equal((await as(juma, () => call('/a/online'))).status, n);
  await as(juma, async () => { await call('/a/routers', { name: 'Juma', iface: 'wlan1' }); await call('/a/settings', { business: 'J', mpesa: { shortcode: '1', key: 'a', secret: 'b', passkey: 'c' } }); });
  router = raw('SELECT * FROM routers WHERE owner_id=2'); await sync(`H,${MAC},10.5.50.10`, `H,${MAC2},10.5.50.11`);
  const pending = await paid(MAC, 4);
  await is(200); await call('/a/members/2', { action: 'remove' }); await is(401);
  assert.equal((await signIn('juma', 'member-pw')).status, 403);
  assert.equal((await call('/p/pay', { router: router.id, mac: MAC2, phone: '0712345679', package: 4 })).status, 403);
  assert.match((await call(`/r/${router.token}/install.rsc`)).body, /^:error/);
  await pending.cb(); // money that was already on its way still counts, and the time still ends
  assert.equal((await sync(`H,${MAC},10.5.50.10`)).length, 1);
  clock += 25 * 36e5; assert.deepEqual(await sync(`A,${MAC},10.5.50.10,sb-3000k,0,0`), [`K,${MAC}`]);
  await call('/a/members/2', { action: 'restore' }); await is(401);
  assert.equal((await signIn('juma', 'member-pw')).status, 200);
  await call('/a/members/2', { action: 'password', password: 'brand-new-pw' });
  assert.equal((await signIn('juma', 'member-pw')).status, 403); assert.equal((await signIn('JUMA', 'brand-new-pw')).status, 200);
  assert.equal((await call('/a/members/1', { action: 'remove' })).status, 404); // the main admin cannot lock themself out
  assert.ok(!/member-pw|brand-new|pass|key/.test(JSON.stringify((await call('/a/members')).body)));
  router = shop;
});

test('members: a wrong name, a short password or a taken name is refused, and wrong tries are limited per name', async () => {
  const add = b => call('/a/members', { name: 'A', username: 'a1', password: 'long-enough', ...b }).then(r => r.status);
  assert.deepEqual([await add({ username: 'admin' }), await add({ username: 'a b' }), await add({ password: 'short' }), await add({ name: '' }), await add({}), await add({})], [409, 400, 400, 400, 200, 409]);
  for (const u of ['', 'nobody', 'admin', 'a1']) assert.equal((await signIn(u, '')).status, 403);
  // a member's own correct sign-in must not reset the count for the main admin
  for (let i = 0; i < 30; i++) { await signIn('admin', 'guess' + i); await signIn('a1', 'long-enough'); }
  assert.equal((await signIn('admin', 'guess')).status, 429); assert.equal((await signIn('a1', 'long-enough')).status, 200);
});

test('members: lists do not read through other members\' rows', () => {
  for (const [sql, index] of [["SELECT * FROM accounts a WHERE a.owner_id=1 AND a.kind='login' ORDER BY a.id DESC LIMIT 500", 'accounts_kind'], ['SELECT * FROM accounts a WHERE a.owner_id=1 AND a.router_id IS NOT NULL AND a.expires_at>5', 'accounts_online'], ['SELECT SUM(amount) FROM payments WHERE owner_id=1 AND paid_at>=5', 'payments_sales'], ['SELECT * FROM payments y WHERE y.owner_id=1 ORDER BY y.id DESC LIMIT 300', 'payments_'],
    ["SELECT * FROM accounts a WHERE a.kind IN ('mpesa','voucher') AND ((a.owner_id=1 AND a.username='x') OR a.id=(SELECT account_id FROM payments WHERE receipt='x' AND owner_id=1)) LIMIT 1", 'autoindex_accounts']])
    assert.match(JSON.stringify(env.DB.raw.prepare('EXPLAIN QUERY PLAN ' + sql).all()), new RegExp(index), sql);
});
