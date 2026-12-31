// Shared by both websites: index.html (main admin) and members/index.html. Each one sets SITE, may add pages, then calls start().
// Line icons on a 24 by 24 grid.
const art = {
  devices: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.3h2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.7a3.5 3.5 0 0 1 0 6.6M18.3 14.3a6.5 6.5 0 0 1 3.2 5.7"/>',
  pppoe: '<path d="M3.5 11 12 4l8.5 7M5.5 9.5V20h13V9.5M10 20v-5h4v5"/>',
  vouchers: '<path d="M3 9V6.5A1.5 1.5 0 0 1 4.5 5h15A1.5 1.5 0 0 1 21 6.5V9a3 3 0 0 0 0 6v2.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5V15a3 3 0 0 0 0-6zM14 8.5v1M14 11.5v1M14 14.5v1"/>',
  packages: '<path d="M4.2 18.5a9 9 0 1 1 15.6 0M12 14l4-5"/><circle cx="12" cy="14" r="1.2"/>',
  payments: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.7"/><path d="M6 12h.01M18 12h.01"/>',
  mikrotik: '<rect x="3" y="13" width="18" height="7" rx="2.2"/><path d="M7 16.5h.01M10.5 16.5h.01M12 13V9.5M8.7 7a4.8 4.8 0 0 1 6.6 0M6 4.2a8.7 8.7 0 0 1 12 0"/>',
  settings: '<path d="M4 7h8.5M17.5 7H20M4 17h2.5M11.5 17H20"/><circle cx="15" cy="7" r="2.4"/><circle cx="9" cy="17" r="2.4"/>',
  members: '<path d="M4.5 12.5V20h15v-7.5M3 9.5 5 4h14l2 5.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0z"/>',
  invited: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  wifi: '<path d="M2.5 9.6a13.6 13.6 0 0 1 19 0M6 13.2a8.6 8.6 0 0 1 12 0M9.3 16.6a4 4 0 0 1 5.4 0M12 20h.01"/>',
  out: '<path d="M10 4H6.5A1.5 1.5 0 0 0 5 5.5v13A1.5 1.5 0 0 0 6.5 20H10M15.5 8l4 4-4 4M19 12H9.5"/>',
  more: '<path stroke-width="2.8" d="M5 12h.01M12 12h.01M19 12h.01"/>', plus: '<path stroke-width="2.4" d="M12 5v14M5 12h14"/>', search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'
};
const icon = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${art[n] || ''}</svg>`;
const link = (id, t) => `<a href="#${id}">${t}</a>`;
// On a phone the first four stay in the bar and the rest open above it.
const tabs = link('devices', 'Devices') + link('vouchers', 'Vouchers') + link('users', 'Users') + link('payments', 'Payments'), extra = link('pppoe', 'PPPoE') + link('packages', 'Packages') + link('mikrotik', 'MikroTik') + link('settings', 'Settings');
const out = `<button id="out">${icon('out')}Sign out</button>`, links = end => `<div class="tabs">${tabs}</div><div class="extra">${extra}${end}</div>`, brand = `<div class="brand"><span class="logo">${icon('wifi')}</span>${SITE.title}</div>`;
const road = (mbps, top) => `<div class="road" aria-hidden="true"><i style="--w:${Math.max(12, mbps / top * 100)}%;--t:${Math.min(6, Math.max(.35, 6 / mbps)).toFixed(2)}s"></i></div>`; // faster package, faster lane
document.head.insertAdjacentHTML('beforeend', `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6 -6 36 36"><rect x="-6" y="-6" width="36" height="36" rx="11" fill="#ffc629"/><g fill="none" stroke="#2b2000" stroke-width="2.6" stroke-linecap="round">${art.wifi}</g></svg>`)}"><meta name="theme-color" content="#0a2b20">`);
document.body.innerHTML = `<div id="gate" hidden><div class="show">${brand}<p>Every phone pays for its own internet.</p><ul aria-hidden="true">${[3, 5, 10].map(n => `<li><span>${n}<small>Mb/s</small></span>${road(n, 10)}</li>`).join('')}</ul></div><form><h1>Sign in</h1><label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" required></label><label>Password<span class="pass"><input type="password" name="password" autocomplete="current-password" required><button type="button" id="peek" aria-label="Show password">Show</button></span></label><p class="err" role="alert"></p><button class="btn main">Sign in</button></form></div>
<div id="app" hidden>
  <nav aria-label="Main">${brand}${SITE.nav}${SITE.own ? `<details name="side"><summary>${icon('wifi')}${SITE.own}</summary><div>${links('')}</div></details>${out}` : links(out) + `<button id="more" aria-expanded="false">${icon('more')}More</button>`}</nav>
  <main id="main"></main>
</div>
<dialog id="dlg"></dialog>
<div id="toast" role="status" hidden></div>`;
document.querySelectorAll('nav a').forEach(a => a.insertAdjacentHTML('afterbegin', icon(a.hash.slice(1))));
document.querySelector('#invited summary')?.insertAdjacentHTML('afterbegin', icon('invited'));
const $ = s => document.querySelector(s), main = $('#main'), dlg = $('#dlg');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const data = mb => mb >= 1000 ? +(mb / 1000).toFixed(1) + ' GB' : mb + ' MB';
const span = h => h % 24 ? h + (h === 1 ? ' hour' : ' hours') : h / 24 + (h === 24 ? ' day' : ' days');
const when = t => t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–';
const left = t => { const m = Math.max(0, Math.round((t - Date.now()) / 6e4)); return m < 60 ? m + ' min left' : m < 2880 ? Math.round(m / 60) + ' h left' : Math.round(m / 1440) + ' days left'; };
const code = c => c.slice(0, 4) + '-' + c.slice(4);
const head = (t, btn = '', sub = '') => `<div class="head"><div><h1>${t}</h1>${sub && `<p>${sub}</p>`}</div>${btn}</div>`;
const add = t => `<button class="btn main" data-do="add">${icon('plus')}${t}</button>`;
const empty = (t, s, pic = '') => `<div class="empty">${pic && `<span class="face">${icon(pic)}</span>`}<strong>${t}</strong>${s}</div>`;
const who = (pic, name, small = '') => `<div class="who"><span class="face">${pic}</span><div><strong>${name}</strong>${small && `<small>${small}</small>`}</div></div>`;
const search = '<div class="find noprint">' + icon('search') + '<input type="search" placeholder="Search this list" aria-label="Search this list"></div>';
const table = (cols, names, rows, none) => `<section>${rows.length > 7 ? search : ''}<div class="card list" style="--cols:${cols}">${rows.length ? `<div class="row h">${names.map(n => `<span>${n}</span>`).join('')}</div>${rows.join('')}<div class="empty nohit" hidden>Nothing here matches your search.</div>` : none}</div></section>`;
let seek = '';
function sift() {
  document.querySelectorAll('.find input').forEach(f => {
    if (f.value !== seek) f.value = seek;
    const rows = [...f.closest('section').querySelectorAll('.row:not(.h)')], plain = t => t.toLowerCase().replace(/[\s-]/g, '');
    rows.forEach(r => r.hidden = !plain(r.textContent).includes(plain(seek)));
    f.closest('section').querySelector('.nohit').hidden = rows.some(r => !r.hidden);
  });
}

async function api(path, body, method = body ? 'POST' : 'GET') {
  let r;
  try { r = await fetch(API + '/a/' + path, { method, headers: { authorization: 'Bearer ' + localStorage[SITE.key] }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('Cannot reach the billing server. Check your internet and the address in config.js.'); }
  const j = await r.json().catch(() => ({ error: 'The address in config.js is not a SpotBill server.' }));
  if (r.status === 401) { gate(); }
  if (!r.ok) throw new Error(j.error);
  return j;
}
let toastTimer;
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => t.hidden = true, 4000); }
const copy = (_, b) => navigator.clipboard.writeText(b.previousElementSibling.textContent).then(() => toast('Copied'), () => toast('Could not copy. Select the text instead.'));
const fields = f => Object.fromEntries(new FormData(f));

const busy = (b, on) => { if (b) { b.disabled = on; b.setAttribute('aria-busy', on); } };

// One dialog for every form and every "are you sure".
function ask(title, html, label, fn, danger) {
  dlg.innerHTML = `<form method="dialog"><h2>${title}</h2>${html}<p class="err" role="alert"></p><div class="acts"><button type="button" class="btn" id="no">Cancel</button><button class="btn ${danger ? 'danger' : 'main'}">${label}</button></div></form>`;
  $('#no').onclick = () => dlg.close();
  dlg.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const b = e.submitter; busy(b, true);
    try { await fn(fields(e.target)); dlg.close(); show(); } catch (x) { dlg.querySelector('.err').textContent = x.message; busy(b, false); }
  };
  dlg.showModal();
}
const pkgSelect = ps => `<label>Package<select name="package_id">${ps.map(p => `<option value="${p.id}">${esc(p.name)}, ${p.mbps} Mb/s, ${span(p.hours)}</option>`).join('')}</select></label>`;

const state = r => r.paused ? '<span class="tag off">Disconnected</span>' : !r.online ? '<span class="tag">Away</span>' : r.slowed ? '<span class="tag slow">Slow, 200 Kb/s</span>' : '<span class="tag on">Online</span>';
const cut = r => r.paused ? `<button class="btn" data-do="reconnect" data-id="${r.id}">Reconnect</button>` : `<button class="btn danger" data-do="disconnect" data-id="${r.id}">Disconnect</button>`;

// These two are also what the main admin sees of a member who invited them, then without buttons.
const deviceList = (d, buttons, none) => {
    const on = d.rows.filter(r => r.online).length, kind = { mpesa: ['payments', 'M-Pesa'], voucher: ['vouchers', 'Voucher'], login: ['users', 'User'], pppoe: ['pppoe', 'PPPoE'] };
    return `<div class="stats"><div class="hero"><strong>${on}</strong><span><i class="dot ${on ? 'on' : ''}"></i>online now</span></div><div><strong>${d.waiting}</strong><span>connected, not paid</span></div><div><strong>KES ${d.revenue.toLocaleString()}</strong><span>${d.sales} ${d.sales === 1 ? 'payment' : 'payments'} today</span></div>${d.total == null ? '' : `<div><strong>KES ${d.total.toLocaleString()}</strong><span>collected in total</span></div>`}<div><strong>${d.routersUp} of ${d.routers}</strong><span>MikroTik online</span></div></div>`
      + table('1.7fr 1.2fr .8fr 1.3fr .8fr 125px', ['Device', 'Status', 'Package', 'Used today', 'Time', ''], d.rows.map(r => `<div class="row">
        ${who(icon(kind[r.kind][0]), esc(r.kind === 'voucher' ? code(r.who) : r.who), [kind[r.kind][1], esc(r.ip || r.mac)].filter(Boolean).join(' · ') + (r.code ? '<br><span style="white-space:nowrap">Move code ' + code(r.code) + '</span>' : ''))}
        <div>${state(r)}${r.online ? `<small class="num">${(r.kbps / 1000).toFixed(1)} Mb/s now</small>` : ''}</div>
        <div>${esc(r.plan)}<small>${r.mbps} Mb/s</small></div>
        <div class="num">${r.cap_mb ? `<div class="bar ${r.slowed ? 'slow' : ''}"><i style="width:${Math.min(100, r.used_mb / r.cap_mb * 100)}%"></i></div><small>${data(r.used_mb)} of ${data(r.cap_mb)}</small>` : data(r.used_mb) + '<small>no daily limit</small>'}</div>
        <div title="${esc(when(r.expires_at))}">${left(r.expires_at)}</div>
        <div class="end">${buttons(r)}</div></div>`), none);
};
const paymentList = (rows, buttons) => { const tag = { paid: 'on">Paid', pending: 'slow">Waiting for PIN', failed: 'off">Failed' };
  return table('1.4fr .9fr 1fr 1.3fr 1fr 95px', ['Phone', 'Amount', 'Status', 'M-Pesa receipt', 'When', ''], rows.map(p => `<div class="row num">${who(icon('devices'), esc(p.phone))}<div><strong>KES ${p.amount}</strong><small>${esc(p.plan)}</small></div><div><span class="tag ${tag[p.status]}</span></div><div>${esc(p.receipt || p.error || '–')}</div><div>${when(p.created_at)}</div><div class="end">${buttons(p)}</div></div>`), empty('No payments yet', 'M-Pesa payments show here as soon as a customer starts one.', 'payments')); };

const pages = {
  async devices() {
    const d = await api('online');
    return head('Devices', '', 'Who is on your WiFi. This page updates by itself.') + deviceList(d, cut, d.routers ? empty('No devices yet', 'Devices appear here after someone pays, uses a voucher or signs in.', 'devices') : empty('Add your MikroTik first', '<a href="#mikrotik">Open the MikroTik page</a> to connect it.', 'mikrotik'));
  },
  async users() {
    const [rows, ps] = await Promise.all([api('accounts?kind=login'), api('packages')]);
    acts.add = () => ask('New user', `<label>Username<input name="username" required maxlength="32" autocapitalize="none" autocomplete="off"></label><label>Password<input name="password" required minlength="4" autocomplete="off"></label>${pkgSelect(ps)}`, 'Create user', async f => { await api('accounts', f); toast('User created. Time starts at the first sign-in.'); });
    return head('Users', add('New user'), 'People who pay you directly and sign in with a username.') + table('1.3fr 1fr 1.1fr 315px', ['Username', 'Package', 'Time', ''], rows.map(r => `<div class="row">${who(icon('users'), esc(r.username))}<div>${esc(r.plan)}<small>${r.mbps} Mb/s</small></div><div>${life(r)}</div>
      <div class="end">${r.expires_at ? `<button class="btn" data-do="renew" data-id="${r.id}">Renew</button>` : ''}<button class="btn" data-do="password" data-id="${r.id}">New password</button><button class="btn danger" data-do="del" data-id="${r.id}">Delete</button></div></div>`), empty('No users yet', 'Create a username and password for people who pay you directly.', 'users'));
  },
  async pppoe() {
    const [rows, ps, rs, d] = await Promise.all([api('accounts?kind=pppoe'), api('packages'), api('routers'), api('online')]), live = new Map(d.rows.map(r => [r.id, r]));
    acts.add = () => ask('New PPPoE customer', `<label>Username<input name="username" required maxlength="32" autocapitalize="none" autocomplete="off"></label><label>Password<small>Letters, numbers, dots, dashes and underscores.</small><input name="password" required minlength="4" maxlength="32" pattern="[A-Za-z0-9._\\-]+" autocapitalize="none" autocomplete="off"></label>${pkgSelect(ps)}<label>MikroTik<select name="router_id">${rs.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></label>`, 'Create customer', async f => { await api('accounts', { ...f, kind: 'pppoe' }); toast('Created. It works within about 10 seconds. Time starts at the first connection.'); });
    return head('PPPoE', rs.length ? add('New PPPoE customer') : '', 'For customers with their own router. On that router set the internet type to PPPoE and enter the username, in small letters, and the password.')
      + table('1.5fr .8fr 1fr 1fr 250px', ['Username', 'Package', 'Status', 'Used today', ''], rows.map(r => { const o = live.get(r.id); return `<div class="row">
        ${who(icon('pppoe'), esc(r.username), esc(o?.ip || ''))}<div>${esc(r.plan)}<small>${r.mbps} Mb/s</small></div>
        <div>${o ? `${state(o)}<small>${left(o.expires_at)}</small>` : life(r)}</div><div class="num">${o ? data(o.used_mb) + (o.cap_mb ? ' of ' + data(o.cap_mb) : '') : '–'}</div>
        <div class="end">${r.expires_at ? `<button class="btn" data-do="renew" data-id="${r.id}">Renew</button>` : ''}${o ? cut(o) : ''}<button class="btn" data-do="password" data-id="${r.id}">New password</button><button class="btn danger" data-do="del" data-id="${r.id}">Delete</button></div></div>`; }),
        rs.length ? empty('No PPPoE customers yet', 'Create a username and password for each home or shop that connects its own router.', 'pppoe') : empty('Add your MikroTik first', '<a href="#mikrotik">Open the MikroTik page</a> to connect it.', 'mikrotik'));
  },
  async vouchers() {
    const [rows, ps] = await Promise.all([api('accounts?kind=voucher'), api('packages')]);
    acts.add = () => ask('New vouchers', `${pkgSelect(ps)}<label>How many<input name="count" type="number" min="1" max="200" value="10" required></label>`, 'Create vouchers', async f => { fresh = await api('vouchers', { ...f, count: +f.count }); });
    const f = fresh; fresh = null;
    return head('Vouchers', add('New vouchers'), 'Codes you sell for cash. Time starts when the code is first used.')
      + (f ? `<div class="card" id="fresh"><div class="head noprint" style="margin:0;min-height:0"><h2>${f.codes.length} new vouchers</h2><button class="btn" data-do="print">Print</button></div><div class="codes">${f.codes.map(c => `<div><strong>${code(c)}</strong><small>${f.plan.mbps} Mb/s, ${span(f.plan.hours)}, KES ${f.plan.price}</small></div>`).join('')}</div></div>` : '')
      + table('1.2fr 1fr 1.4fr 90px', ['Code', 'Package', 'Status', ''], rows.map(r => `<div class="row">${who(icon('vouchers'), code(r.username))}<div>${esc(r.plan)}<small>${r.mbps} Mb/s</small></div><div>${life(r)}</div><div class="end"><button class="btn danger" data-do="del" data-id="${r.id}">Delete</button></div></div>`), empty('No vouchers yet', 'Create a batch, print it and sell the codes for cash.', 'vouchers'));
  },
  async packages() {
    const ps = await api('packages');
    const form = (p = { name: '', mbps: 3, price: 50, hours: 24, cap_mb: 5000 }) => `<label>Name<input name="name" value="${esc(p.name)}" maxlength="24" required></label><div class="two"><label>Speed, Mb/s<input name="mbps" type="number" step="0.1" min="0.1" value="${p.mbps}" required></label><label>Price, KES<input name="price" type="number" min="1" value="${p.price}" required></label><label>Lasts, hours<input name="hours" type="number" min="1" value="${p.hours}" required></label><label>Daily cap, GB<input name="gb" type="number" step="0.1" min="0" value="${p.cap_mb / 1000}" required></label></div><p class="soft">Speed is the same for download and upload. After the daily cap it drops to 200 Kb/s until midnight. A cap of 0 means no limit.</p>`;
    const save = id => async f => { await api('packages' + (id ? '/' + id : ''), { name: f.name, mbps: +f.mbps, price: +f.price, hours: +f.hours, cap_mb: Math.round(f.gb * 1000) }); toast('Package saved'); };
    acts.add = () => ask('New package', form(), 'Add package', save());
    acts.edit = id => ask('Edit package', form(ps.find(p => p.id === +id)) + '<p class="soft">Changes also apply to people using this package now.</p>', 'Save package', save(id));
    acts.hide = id => ask('Stop selling this package?', '<p>People who already bought it keep it until it ends.</p>', 'Stop selling', () => api('packages/' + id, null, 'DELETE'), true);
    const top = Math.max(...ps.map(p => p.mbps));
    return head('Packages', add('New package'), 'What customers can buy. The lane shows how fast each one is.') + (ps.length ? `<div class="lanes">${ps.map(p => `<div class="card lane num"><div class="top"><h2>${esc(p.name)}</h2><span class="price">KES ${p.price}</span></div><div class="speed">${p.mbps}<small>Mb/s</small></div>${road(p.mbps, top)}<p>${span(p.hours)}, ${p.cap_mb ? data(p.cap_mb) + ' a day' : 'no daily limit'}</p><div class="end"><button class="btn" data-do="edit" data-id="${p.id}">Edit</button><button class="btn danger" data-do="hide" data-id="${p.id}">Stop selling</button></div></div>`).join('')}</div>` : `<div class="card">${empty('Nothing for sale', 'Add a package so customers can pay.', 'packages')}</div>`);
  },
  async payments() {
    const rows = await api('payments');
    acts.confirm = id => ask('Confirm this payment yourself?', '<p>Do this only if the money is on your M-Pesa statement. The customer gets the package now.</p>', 'Confirm payment', () => api('payments/' + id, {}));
    return head('Payments', '', 'Every M-Pesa payment, newest first.') + paymentList(rows, p => p.status === 'paid' ? '' : `<button class="btn" data-do="confirm" data-id="${p.id}">Confirm</button>`);
  },
  async mikrotik() {
    const rs = await api('routers');
    const form = (r = { name: '', iface: 'bridge', admin_mac: '' }) => `<label>Name<input name="name" value="${esc(r.name)}" placeholder="Main MikroTik" required maxlength="40"></label><label>Customer interface<small>The port, WiFi or bridge your customers connect to. Everyone on it must pay.</small><input name="iface" value="${esc(r.iface)}" required maxlength="40"></label><label>Your computer's MAC address<small>This device never has to pay. Leave it empty only if your computer is not on the customer interface, or you will be locked out.</small><input name="admin_mac" value="${esc(r.admin_mac)}" placeholder="AA:BB:CC:DD:EE:FF"></label>`;
    acts.add = () => ask('Add a MikroTik', form(), 'Add MikroTik', f => api('routers', f));
    acts.edit = id => ask('Edit MikroTik', form(rs.find(r => r.id === +id)) + '<p class="soft">After changing the interface or MAC address, run the install command again.</p>', 'Save', f => api('routers/' + id, f));
    acts.gone = id => ask('Remove this MikroTik?', '<p>Run its remove command on the router first. Otherwise its customers stay stuck on a payment page that no longer works.</p>', 'Remove', () => api('routers/' + id, null, 'DELETE'), true);
    acts.copy = copy;
    acts.file = async (_, b) => { const a = document.createElement('a'); a.href = URL.createObjectURL(await (await fetch(b.dataset.url)).blob()); a.download = 'spotbill.rsc'; a.click(); };
    const cmd = u => `/tool fetch url="${u}" dst-path=spotbill.rsc; /import spotbill.rsc; /file remove spotbill.rsc`; // the file holds the router's key
    return head('MikroTik', add('Add MikroTik'), '<b>Hotspot mode</b> is always on: every phone sees the payment page when it connects, and one payment opens the internet for that phone only.') + (rs.map(r => `<div class="card"><div class="head"><div class="who"><span class="face">${icon('mikrotik')}</span><div><h2>${esc(r.name)}</h2><span class="soft">${r.seen_at ? esc(r.info) + ' · last seen ' + when(r.seen_at) : 'Not installed yet'}</span></div></div><span class="tag ${r.online ? 'on">Online' : 'off">Offline'}</span></div>
      <details class="setup" ${r.seen_at ? '' : 'open'}><summary class="btn">Install or remove</summary><ol>
      <li>Open Winbox, click <b>New Terminal</b>, paste this and press Enter:<code>${esc(cmd(r.install))}</code><button class="btn" data-do="copy">Copy</button> <button class="btn" data-do="file" data-url="${esc(r.install)}">Download as a file</button></li>
      <li>Wait 20 seconds. This page then shows the router as online.</li>
      <li><b>Hotspot mode:</b> every phone gets its own payment page and pays for itself. For this, open the settings of each WiFi router you plug into the MikroTik and choose <b>Access Point</b> mode (also called AP or bridge mode). No such setting? Turn off its DHCP server and plug the MikroTik cable into one of its LAN ports, not the WAN or Internet port.</li>
      <li>Test it with two phones. Pay or use a voucher on one. The other must still see the payment page. If a phone shows no page and has no internet, that WiFi router is not in Access Point mode yet.</li>
      <li>If the router says <b>not allowed by device-mode</b>, run the line below. Then press the reset button briefly or unplug the power within 5 minutes, and repeat step 1.<code>/system device-mode update hotspot=yes fetch=yes scheduler=yes</code><button class="btn" data-do="copy">Copy</button></li></ol>
      <p class="soft">These commands contain this router's private key. Do not share them.</p>
      <p class="away"><b>To remove SpotBill from the router:</b></p><code>${esc(cmd(r.remove))}</code><button class="btn" data-do="copy">Copy</button> <button class="btn" data-do="edit" data-id="${r.id}">Edit</button> <button class="btn danger" data-do="gone" data-id="${r.id}">Remove from this website</button></details></div>`).join('') || `<div class="card">${empty('No MikroTik yet', 'Add one to get its install command.', 'mikrotik')}</div>`);
  },
  async settings() {
    acts.share = () => ask('Invite the main admin?', '<p>They will see your connected devices, your customers\' phone numbers, your payments and the money you collected. They cannot change anything. You can stop sharing at any time.</p>', 'Invite', async () => { await api('share', { on: true }); toast('Main admin invited'); });
    acts.unshare = async () => { await api('share', { on: false }); toast('Stopped. The main admin can no longer see your devices or money.'); show(); };
    const s = await api('settings'), m = s.mpesa, sec = (k, t) => `<label>${t}<input name="${k}" type="password" autocomplete="off" placeholder="${m.saved.includes(k) ? 'Saved. Leave empty to keep it' : ''}"></label>`;
    setTimeout(() => {
      const f = $('#set'), sync = () => { $('#bank').hidden = f.type.value !== 'paystack'; $('#lipa').hidden = f.type.value === 'paystack'; $('#till').hidden = f.type.value !== 'till'; $('#short').textContent = f.type.value === 'till' ? 'Store number (head office number)' : 'Paybill number'; }; f.type.onchange = sync; sync();
      f.onsubmit = async e => { e.preventDefault(); const v = fields(f), b = f.querySelector('.main'); busy(b, true); try { toast('Saved. ' + (await api('settings', { business: v.business, support: v.support, mpesa: v })).mpesa); show(); } catch (x) { toast(x.message); busy(b, false); } };
    });
    const opt = (v, t, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${t}</option>`;
    return head('Settings', '', 'What customers see, and where the money goes.') + `<form class="wide" id="set"><div class="card split"><div><h2>Customer page</h2><p>Your name and help number, shown to everyone who joins your WiFi.</p></div><div><label>Business name<input name="business" value="${esc(s.business)}" maxlength="40" required></label><label>Help phone number<input name="support" value="${esc(s.support)}" maxlength="20" type="tel"></label></div></div>
      <div class="card split"><div><h2>M-Pesa</h2><p>Customers pay from their phone with M-Pesa. Choose where the money goes.</p></div><div>
      <label>Money goes to<select name="type">${opt('paystack', 'My bank account (Paystack)', m.type)}${opt('paybill', 'Paybill', m.type)}${opt('till', 'Till (Buy Goods)', m.type)}</select></label>
      <div id="bank">${sec('paystack', 'Paystack secret key')}<p class="soft">On dashboard.paystack.com, under Settings, API Keys. Use the live secret key. Paystack sends the money to the bank account you gave them.</p></div>
      <div id="lipa"><p class="soft">The keys are on developer.safaricom.co.ke, in your Lipa na M-Pesa app.</p><div class="two"><label>Mode<select name="mode">${opt('sandbox', 'Testing (no real money)', m.mode)}${opt('live', 'Live', m.mode)}</select></label>
      <label><span id="short"></span><input name="shortcode" value="${esc(m.shortcode)}" inputmode="numeric"></label><label id="till">Till number<input name="till" value="${esc(m.till)}" inputmode="numeric"></label><label>Account name on the request<input name="account" value="${esc(m.account)}" maxlength="12" placeholder="WiFi"></label></div>
      ${sec('key', 'Consumer key')}${sec('secret', 'Consumer secret')}${sec('passkey', 'Passkey')}</div></div></div><div class="save"><button class="btn main">Save settings</button></div></form>`
      + (SITE.name !== 'members' ? '' : `<div class="card split wide"><div><h2>Main admin</h2><p>${s.shared ? 'The main admin can see your devices and payments, but cannot change anything.' : 'The admin website does not show the main admin your devices or the money you collect. Invite them if you want help or want to share your numbers.'}</p></div><div><p style="margin-bottom:14px"><span class="tag ${s.shared ? 'on">Invited' : '">Not invited'}</span></p>${s.shared ? '<button class="btn danger" data-do="unshare">Stop sharing</button>' : '<button class="btn" data-do="share">Invite main admin</button>'}</div></div>`);
  }
};
let fresh = null;
const life = r => r.paused ? '<span class="tag off">Disconnected</span>' : !r.expires_at ? '<span class="tag">Not used yet</span>' : r.expires_at < Date.now() ? '<span class="tag off">Ended</span>' : `<span class="tag on">Active</span><small>${left(r.expires_at)}</small>`;

const base = {
  disconnect: id => ask('Disconnect this device?', '<p>Its internet stops within about 10 seconds and stays off until you press Reconnect, or until the customer pays for a new package.</p>', 'Disconnect', () => api('accounts/' + id, { action: 'disconnect' }), true),
  reconnect: async id => { await api('accounts/' + id, { action: 'reconnect' }); toast('Reconnected. The internet is back within about 10 seconds.'); show(); },
  renew: async id => { await api('accounts/' + id, { action: 'renew' }); toast('Renewed for one more period'); show(); },
  password: id => ask('New password', '<label>Password<input name="password" required minlength="4" autocomplete="off"></label>', 'Save password', f => api('accounts/' + id, { action: 'password', password: f.password })),
  del: id => ask('Delete this?', '<p>If it is in use, that device loses its internet. This cannot be undone.</p>', 'Delete', () => api('accounts/' + id, null, 'DELETE'), true),
  print: () => print()
};
let acts = { ...base }, turn = 0;
main.onclick = async e => { const b = e.target.closest('[data-do]'); if (b) try { await acts[b.dataset.do](b.dataset.id, b); } catch (x) { toast(x.message); } };

const small = matchMedia('(max-width:820px)'); // same width as in app.css
function mark(page) {
  document.querySelectorAll('nav a').forEach(a => {
    const here = a.hash === '#' + page || a.hash === location.hash;
    here ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    if (here && !small.matches && a.closest('details')) a.closest('details').open = true;
  });
}
let shown;
async function show(quiet) {
  const [want, arg] = location.hash.slice(1).split('/'), page = pages[want] ? want : SITE.home, mine = ++turn, at = page + '/' + arg, moved = at !== shown;
  if (!quiet) { acts = { ...base }; mark(page); }
  const slow = moved && setTimeout(() => { if (mine === turn) main.innerHTML = '<div class="ghost" style="height:46px;width:200px"></div><div class="ghost" style="height:122px"></div><div class="ghost" style="height:320px"></div>'; }, 200);
  try {
    if (!quiet && SITE.before) { await SITE.before(); if (mine !== turn) return; mark(page); }
    const html = await pages[page](arg);
    if (mine !== turn) return;
    clearTimeout(slow); main.innerHTML = html; shown = at; sift();
    if (moved && !matchMedia('(prefers-reduced-motion:reduce)').matches) main.animate([{ opacity: .4 }, { opacity: 1 }], 160);
  } catch (x) { if (mine === turn && !quiet) { shown = 0; main.innerHTML = head('Something is wrong') + `<div class="card"><p class="err">${esc(x.message)}</p></div>`; } }
  finally { clearTimeout(slow); }
}
function gate() { delete localStorage[SITE.key]; $('#app').hidden = true; $('#gate').hidden = false; $('#gate input').focus(); }
function enter() { $('#gate').hidden = true; $('#app').hidden = false; show(); }
$('#gate form').onsubmit = async e => {
  e.preventDefault(); const p = e.target.querySelector('.err'); p.textContent = ''; busy(e.submitter, true);
  try { localStorage[SITE.key] = (await api('login', { ...fields(e.target), site: SITE.name })).token; e.target.reset(); enter(); } catch (x) { p.textContent = x.message; }
  busy(e.submitter, false);
};
$('#out').onclick = gate;
// On a phone the menu panels close after a choice, a tap elsewhere or Escape.
function fold(open) { if (!small.matches) return; document.querySelectorAll('nav details').forEach(d => d.open = false); $('nav').classList.toggle('open', open); $('#more')?.setAttribute('aria-expanded', open); }
if ($('#more')) $('#more').onclick = () => fold(!$('nav').classList.contains('open'));
document.addEventListener('click', e => { if (e.target.closest('nav a') || !e.target.closest('nav')) fold(false); });
addEventListener('keydown', e => { if (e.key === 'Escape') fold(false); });
small.onchange = () => fold(false);
$('#peek').onclick = e => { const p = $('#gate [name=password]'), see = p.type === 'password'; p.type = see ? 'text' : 'password'; e.target.textContent = see ? 'Hide' : 'Show'; e.target.setAttribute('aria-label', see ? 'Hide password' : 'Show password'); };
addEventListener('hashchange', () => { dlg.close(); seek = ''; scrollTo(0, 0); show(); });
main.oninput = e => { if (e.target.type === 'search') { seek = e.target.value; sift(); } };
setInterval(() => { if (localStorage[SITE.key] && !document.hidden && !dlg.open && !main.contains(document.activeElement) && $('nav [aria-current]')?.hash === '#devices') show(true); }, 10000);
const start = () => localStorage[SITE.key] ? enter() : gate();
