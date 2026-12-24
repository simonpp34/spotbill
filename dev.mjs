// Local demo: the real server and pages, with a pretend MikroTik and a pretend M-Pesa. No money moves.
//   http://localhost:8787  admin website (username: admin, password: demo-password)
//   http://localhost:8787/members/  members website (username: juma-net, password: demo-member)
//   http://localhost:8788  what a customer sees when joining the WiFi
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import worker from './worker/index.js';
import { openDb } from './dev-db.mjs';

const API = 'http://localhost:8787';
const env = { DB: openDb(), ADMIN_PASSWORD: 'demo-password', SITE: API, MPESA_BASE: API + '/daraja' };
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const read = async req => { let b = ''; for await (const c of req) b += c; return b; };

// ---------- pretend M-Pesa: the customer "enters the PIN" after 4 seconds; numbers ending in 00 cancel ----------
function daraja(path, body) {
  if (path.includes('/oauth/')) return { access_token: 'demo' };
  if (path.includes('/stkpushquery/')) return { errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' };
  const id = 'ws_' + Date.now(), no = String(body.PhoneNumber).endsWith('00');
  setTimeout(() => fetch(body.CallBackURL, { method: 'POST', body: JSON.stringify({ Body: { stkCallback: { CheckoutRequestID: id, ResultCode: no ? 1032 : 0, ResultDesc: no ? 'Request cancelled by user' : 'OK', CallbackMetadata: no ? undefined : { Item: [{ Name: 'Amount', Value: body.Amount }, { Name: 'MpesaReceiptNumber', Value: 'SLO' + id.slice(-7) }] } } } }) }), 4000);
  return { ResponseCode: '0', CheckoutRequestID: id };
}

http.createServer(async (req, res) => {
  const body = await read(req), path = req.url.split('?')[0];
  if (path.startsWith('/daraja/')) return res.setHeader('content-type', 'application/json').end(JSON.stringify(daraja(path, body && JSON.parse(body))));
  if (/^\/(a|p|r|cb)\//.test(path)) {
    const r = await worker.fetch(new Request(API + req.url, { method: req.method, headers: { authorization: req.headers.authorization || '' }, body: body || undefined }), env);
    return res.writeHead(r.status, Object.fromEntries(r.headers)).end(await r.text());
  }
  if (path === '/config.js') return res.setHeader('content-type', TYPES.js).end(`window.API = '${API}';`);
  const file = { '/': 'index.html', '/members/': 'members/index.html', '/app.js': 'app.js', '/app.css': 'app.css', '/portal/login.html': 'portal/login.html' }[path];
  if (!file) return res.writeHead(404).end();
  res.setHeader('content-type', TYPES[file.split('.').pop()]).end(await readFile(new URL('./site/' + file, import.meta.url)));
}).listen(8787);
const post = async (path, body, token) => (await fetch(API + path, { method: 'POST', headers: { authorization: 'Bearer ' + token }, body: JSON.stringify(body) })).json();

// ---------- demo data ----------
const me = '02:00:00:00:00:01', dev = n => '4C:5E:0C:10:20:' + n;
const { token } = await post('/a/login', { site: 'admin', username: 'admin', password: env.ADMIN_PASSWORD });
await post('/a/members', { name: 'Juma Net', username: 'juma-net', password: 'demo-member' }, token);
await post('/a/routers', { name: 'Main MikroTik', iface: 'bridge', admin_mac: 'AA:BB:CC:DD:EE:FF' }, token);
const { id: router, token: key } = env.DB.raw.prepare('SELECT id, token FROM routers').get();
await post('/a/settings', { business: 'Mtaa WiFi', support: '0700 000 000', mpesa: { type: 'paybill', shortcode: '174379', key: 'demo', secret: 'demo', passkey: 'demo' } }, token);
await post('/a/accounts', { username: 'jane', password: 'jane1', package_id: 3 }, token);
await post('/a/accounts', { kind: 'pppoe', username: 'kamau-shop', password: 'shop1', package_id: 2, router_id: router }, token);
const { codes } = await post('/a/vouchers', { package_id: 2, count: 4 }, token);

// ---------- pretend MikroTik: speaks the same lines as worker/routeros.js, every 3 seconds ----------
const hosts = new Map([[me, '10.5.50.10'], [dev('A1'), '10.5.50.21'], [dev('A2'), '10.5.50.22'], [dev('A3'), '10.5.50.23'], [dev('A4'), '10.5.50.24']]);
const active = new Map();
const ppp = new Map(); // logins stored on the router; each is a customer router that is always dialled in
let gone = [];
const end = mac => { const a = active.get(mac); if (a) gone.push(`G,${mac},${Math.round(a.down / 9)},${Math.round(a.down)}`); active.delete(mac); };
async function tick() {
  for (const [mac, a] of active) a.down += parseInt(a.user.slice(3)) * 125 * 3 * (mac === me ? 1 : Math.random());
  const lines = ['V,7.16.2,hAP ax2 (demo)', ...gone];
  gone = [];
  for (const [mac, a] of active) lines.push(`A,${mac},${hosts.get(mac)},${a.user},${Math.round(a.down / 9)},${Math.round(a.down)}`);
  for (const [mac, ip] of hosts) if (!active.has(mac)) lines.push(`H,${mac},${ip}`);
  for (const [name, s] of ppp) { s.down += parseInt(s.rate) * 125 * 3 * Math.random(); lines.push(`S,${name},${s.rate}-${s.rev}`, `P,${name},10.5.60.10,${Math.round(s.down / 9)},${Math.round(s.down)}`); }
  const out = await (await fetch(`${API}/r/${key}/sync`, { method: 'POST', body: lines.join('\n') })).text();
  for (const l of out.split('\n').filter(Boolean)) {
    const [cmd, mac, , rate, rev] = l.split(',');
    if (cmd === 'U') ppp.set(mac.slice(1), { rate, rev, down: 0 });
    if (cmd === 'X') ppp.delete(mac.slice(1));
    if ('UX'.includes(cmd)) continue;
    end(mac);
    if (cmd === 'L') active.set(mac, { user: 'sb-' + rate, down: 0 });
  }
}
await tick();
await post('/p/login', { router, mac: dev('A1'), username: 'jane', password: 'jane1' });
await post('/p/login', { router, mac: dev('A2'), voucher: codes[0] });
await post('/p/pay', { router, mac: dev('A3'), phone: '0722111222', package: 1 });
setInterval(tick, 3000);
http.createServer(async (req, res) => {
  const on = active.has(me), page = req.url.startsWith('/status') || !on;
  if (page && on !== req.url.startsWith('/status')) return res.writeHead(302, { location: on ? '/status' : '/login' }).end();
  if (!page) return res.writeHead(302, { location: '/status' }).end();
  const dst = new URL(req.url, 'http://localhost').searchParams.get('dst') || '';
  const html = await (await fetch(`${API}/r/${key}/login.html`)).text();
  res.setHeader('content-type', TYPES.html).end(html.replace('$(logged-in)', on ? 'yes' : 'no').replace('$(mac)', me).replace('$(link-status)', 'http://localhost:8788/status').replace('$(link-orig-esc)', encodeURIComponent(dst)));
}).listen(8788);
console.log(`Admin:    ${API}  (username: admin, password: ${env.ADMIN_PASSWORD})\nMembers:  ${API}/members/  (username: juma-net, password: demo-member)\nCustomer: http://localhost:8788\nVouchers to try: ${codes.slice(1).join(' ')}\nPhone numbers ending in 00 pretend to cancel.`);
