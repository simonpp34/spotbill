// Shared by both websites: index.html (main admin) and members/index.html. Each one sets SITE, may add pages, then calls start().
const links = '<a href="#devices">Devices</a><a href="#users">Users</a><a href="#pppoe">PPPoE</a><a href="#vouchers">Vouchers</a><a href="#packages">Packages</a><a href="#payments">Payments</a><a href="#mikrotik">MikroTik</a><a href="#settings">Settings</a>';
document.body.innerHTML = `<div id="gate" hidden><form><h1>${SITE.title}</h1><label>Username<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" required></label><label>Password<input type="password" name="password" autocomplete="current-password" required></label><p class="err" role="alert"></p><button class="btn main">Sign in</button></form></div>
<div id="app" hidden>
  <nav aria-label="Main"><b>${SITE.title}</b>${SITE.nav}${SITE.own ? `<details name="side"><summary>${SITE.own}</summary><div>${links}</div></details>` : links}<button id="out">Sign out</button></nav>
  <main id="main"></main>
</div>
<dialog id="dlg"></dialog>
<div id="toast" role="status" hidden></div>`;
const $ = s => document.querySelector(s), main = $('#main'), dlg = $('#dlg');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const data = mb => mb >= 1000 ? +(mb / 1000).toFixed(1) + ' GB' : mb + ' MB';
const span = h => h % 24 ? h + (h === 1 ? ' hour' : ' hours') : h / 24 + (h === 24 ? ' day' : ' days');
const when = t => t ? new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–';
const left = t => { const m = Math.max(0, Math.round((t - Date.now()) / 6e4)); return m < 60 ? m + ' min left' : m < 2880 ? Math.round(m / 60) + ' h left' : Math.round(m / 1440) + ' days left'; };
const code = c => c.slice(0, 4) + '-' + c.slice(4);
const head = (t, btn = '') => `<div class="head"><h1>${t}</h1>${btn}</div>`;
const empty = (t, s) => `<div class="empty"><strong>${t}</strong>${s}</div>`;
const table = (cols, names, rows, none) => `<div class="card list" style="--cols:${cols}">${rows.length ? `<div class="row h">${names.map(n => `<span>${n}</span>`).join('')}</div>${rows.join('')}` : none}</div>`;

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

// One dialog for every form and every "are you sure".
function ask(title, html, label, fn, danger) {
  dlg.innerHTML = `<form method="dialog"><h2>${title}</h2>${html}<p class="err" role="alert"></p><div class="acts"><button type="button" class="btn" id="no">Cancel</button><button class="btn ${danger ? 'danger' : 'main'}">${label}</button></div></form>`;
  $('#no').onclick = () => dlg.close();
  dlg.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const b = e.submitter; if (b) b.disabled = true;
    try { await fn(fields(e.target)); dlg.close(); show(); } catch (x) { dlg.querySelector('.err').textContent = x.message; if (b) b.disabled = false; }
  };
  dlg.showModal();
}
const pkgSelect = ps => `<label>Package<select name="package_id">${ps.map(p => `<option value="${p.id}">${esc(p.name)}, ${p.mbps} Mb/s, ${span(p.hours)}</option>`).join('')}</select></label>`;

const state = r => r.paused ? '<span class="tag off">Disconnected</span>' : !r.online ? '<span class="tag">Away</span>' : r.slowed ? '<span class="tag slow">Slowed to 200 Kb/s</span>' : '<span class="tag on">Online</span>';
const cut = r => r.paused ? `<button class="btn" data-do="reconnect" data-id="${r.id}">Reconnect</button>` : `<button class="btn danger" data-do="disconnect" data-id="${r.id}">Disconnect</button>`;

// These two are also what the main admin sees of a member who invited them, then without buttons.
const deviceList = (d, buttons, none) => {
    const on = d.rows.filter(r => r.online).length, kind = { mpesa: 'M-Pesa', voucher: 'Voucher', login: 'User', pppoe: 'PPPoE' };
    return `<div class="stats"><div><strong>${on}</strong><span>online now</span></div><div><strong>${d.waiting}</strong><span>connected, not paid</span></div><div><strong>KES ${d.revenue.toLocaleString()}</strong><span>${d.sales} ${d.sales === 1 ? 'payment' : 'payments'} today</span></div>${d.total == null ? '' : `<div><strong>KES ${d.total.toLocaleString()}</strong><span>collected in total</span></div>`}<div><strong>${d.routersUp} of ${d.routers}</strong><span>MikroTik online</span></div></div>`
      + table('1.5fr 1.2fr .9fr 1.4fr .9fr 130px', ['Device', 'Status', 'Package', 'Used today', 'Time', ''], d.rows.map(r => `<div class="row">
        <div><strong>${esc(r.kind === 'voucher' ? code(r.who) : r.who)}</strong><small>${[kind[r.kind], esc(r.ip || r.mac)].filter(Boolean).join(' · ')}${r.code ? '<br>Move code ' + code(r.code) : ''}</small></div>
        <div>${state(r)}${r.online ? `<small class="num">${(r.kbps / 1000).toFixed(1)} Mb/s now</small>` : ''}</div>
        <div>${esc(r.plan)}<small>${r.mbps} Mb/s</small></div>
        <div class="num">${r.cap_mb ? `<div class="bar ${r.slowed ? 'slow' : ''}"><i style="width:${Math.min(100, r.used_mb / r.cap_mb * 100)}%"></i></div><small>${data(r.used_mb)} of ${data(r.cap_mb)}</small>` : data(r.used_mb) + '<small>no daily limit</small>'}</div>
        <div title="${esc(when(r.expires_at))}">${left(r.expires_at)}</div>
        <div class="end">${buttons(r)}</div></div>`), none);
};
const paymentList = (rows, buttons) => { const tag = { paid: 'on">Paid', pending: 'slow">Waiting for PIN', failed: 'off">Failed' };
  return table('1.1fr 1fr 1fr 1.6fr 1fr auto', ['Phone', 'Amount', 'Status', 'M-Pesa receipt', 'When', ''], rows.map(p => `<div class="row num"><strong>${esc(p.phone)}</strong><div>KES ${p.amount}<small>${esc(p.plan)}</small></div><div><span class="tag ${tag[p.status]}</span></div><div>${esc(p.receipt || p.error || '–')}</div><div>${when(p.created_at)}</div><div class="end">${buttons(p)}</div></div>`), empty('No payments yet', 'M-Pesa payments show here as soon as a customer starts one.')); };

const pages = {
  async devices() {
    const d = await api('online');
    return head('Devices') + deviceList(d, cut, d.routers ? empty('No devices yet', 'Devices appear here after someone pays, uses a voucher or signs in.') : empty('Add your MikroTik first', '<a href="#mikrotik">Open the MikroTik page</a> to connect it.'));
  },
  async users() {
    const [rows, ps] = await Promise.all([api('accounts?kind=login'), api('packages')]);
    acts.add = () => ask('New user', `<label>Username<input name="username" required maxlength="32" autocapitalize="none" autocomplete="off"></label><label>Password<input name="password" required minlength="4" autocomplete="off"></label>${pkgSelect(ps)}`, 'Create user', async f => { await api('accounts', f); toast('User created. Time starts at the first sign-in.'); });
    return head('Users', '<button class="btn main" data-do="add">New user</button>') + table('1.3fr 1fr 1.3fr auto', ['Username', 'Package', 'Time', ''], rows.map(r => `<div class="row"><strong>${esc(r.username)}</strong><div>${esc(r.plan)}<small>${r.mbps} Mb/s</small></div><div>${life(r)}</div>
      <div class="end">${r.expires_at ? `<button class="btn" data-do="renew" data-id="${r.id}">Renew</button>` : ''}<button class="btn" data-do="password" data-id="${r.id}">New password</button><button class="btn danger" data-do="del" data-id="${r.id}">Delete</button></div></div>`), empty('No users yet', 'Create a username and password for people who pay you directly.'));
  },
  async pppoe() {
    const [rows, ps, rs, d] = await Promise.all([api('accounts?kind=pppoe'), api('packages'), api('routers'), api('online')]), live = new Map(d.rows.map(r => [r.id, r]));
    acts.add = () => ask('New PPPoE customer', `<label>Username<input name="username" required maxlength="32" autocapitalize="none" autocomplete="off"></label><label>Password<small>Letters, numbers, dots, dashes and underscores.</small><input name="password" required minlength="4" maxlength="32" pattern="[A-Za-z0-9._\\-]+" autocapitalize="none" autocomplete="off"></label>${pkgSelect(ps)}<label>MikroTik<select name="router_id">${rs.map(r => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></label>`, 'Create customer', async f => { await api('accounts', { ...f, kind: 'pppoe' }); toast('Created. It works within about 10 seconds. Time starts at the first connection.'); });
    return head('PPPoE', rs.length ? '<button class="btn main" data-do="add">New PPPoE customer</button>' : '') + '<p class="soft" style="margin:-8px 0 16px;max-width:70ch">For customers with their own router. On that router set the internet type to PPPoE and enter the username, in small letters, and the password.</p>'
      + table('1.3fr .8fr 1fr 1.2fr auto', ['Username', 'Package', 'Status', 'Used today', ''], rows.map(r => { const o = live.get(r.id); return `<div class="row">
        <div><strong>${esc(r.username)}</strong><small>${esc(o?.ip || '')}</small></div><div>${esc(r.plan)}<small>${r.mbps} Mb/s</small></div>
        <div>${o ? `${state(o)}<small>${left(o.expires_at)}</small>` : life(r)}</div><div class="num">${o ? data(o.used_mb) + (o.cap_mb ? ' of ' + data(o.cap_mb) : '') : '–'}</div>
        <div class="end">${r.expires_at ? `<button class="btn" data-do="renew" data-id="${r.id}">Renew</button>` : ''}${o ? cut(o) : ''}<button class="btn" data-do="password" data-id="${r.id}">New password</button><button class="btn danger" data-do="del" data-id="${r.id}">Delete</button></div></div>`; }),
        rs.length ? empty('No PPPoE customers yet', 'Create a username and password for each home or shop that connects its own router.') : empty('Add your MikroTik first', '<a href="#mikrotik">Open the MikroTik page</a> to connect it.'));
  },
  async vouchers() {
    const [rows, ps] = await Promise.all([api('accounts?kind=voucher'), api('packages')]);
    acts.add = () => ask('New vouchers', `${pkgSelect(ps)}<label>How many<input name="count" type="number" min="1" max="200" value="10" required></label>`, 'Create vouchers', async f => { fresh = await api('vouchers', { ...f, count: +f.count }); });
    const f = fresh; fresh = null;
    return head('Vouchers', '<button class="btn main" data-do="add">New vouchers</button>')
      + (f ? `<div class="card" id="fresh"><div class="head noprint" style="margin:0"><h2>${f.codes.length} new vouchers</h2><button class="btn" data-do="print">Print</button></div><div class="codes">${f.codes.map(c => `<div><strong>${code(c)}</strong><small>${f.plan.mbps} Mb/s, ${span(f.plan.hours)}, KES ${f.plan.price}</small></div>`).join('')}</div></div>` : '')
      + table('1.2fr 1fr 1.4fr auto', ['Code', 'Package', 'Status', ''], rows.map(r => `<div class="row"><strong class="num">${code(r.username)}</strong><div>${esc(r.plan)}<small>${r.mbps} Mb/s</small></div><div>${life(r)}</div><div class="end"><button class="btn danger" data-do="del" data-id="${r.id}">Delete</button></div></div>`), empty('No vouchers yet', 'Create a batch, print it and sell the codes for cash.'));
  },
  async packages() {
    const ps = await api('packages');
    const form = (p = { name: '', mbps: 3, price: 50, hours: 24, cap_mb: 5000 }) => `<label>Name<input name="name" value="${esc(p.name)}" maxlength="24" required></label><div class="two"><label>Speed, Mb/s<input name="mbps" type="number" step="0.1" min="0.1" value="${p.mbps}" required></label><label>Price, KES<input name="price" type="number" min="1" value="${p.price}" required></label><label>Lasts, hours<input name="hours" type="number" min="1" value="${p.hours}" required></label><label>Daily cap, GB<input name="gb" type="number" step="0.1" min="0" value="${p.cap_mb / 1000}" required></label></div><p class="soft">Speed is the same for download and upload. After the daily cap it drops to 200 Kb/s until midnight. A cap of 0 means no limit.</p>`;
    const save = id => async f => { await api('packages' + (id ? '/' + id : ''), { name: f.name, mbps: +f.mbps, price: +f.price, hours: +f.hours, cap_mb: Math.round(f.gb * 1000) }); toast('Package saved'); };
    acts.add = () => ask('New package', form(), 'Add package', save());
    acts.edit = id => ask('Edit package', form(ps.find(p => p.id === +id)) + '<p class="soft">Changes also apply to people using this package now.</p>', 'Save package', save(id));
    acts.hide = id => ask('Stop selling this package?', '<p>People who already bought it keep it until it ends.</p>', 'Stop selling', () => api('packages/' + id, null, 'DELETE'), true);
    return head('Packages', '<button class="btn main" data-do="add">New package</button>') + table('1.2fr 1fr 1fr 1fr 1fr auto', ['Name', 'Speed', 'Price', 'Lasts', 'Daily cap', ''], ps.map(p => `<div class="row num"><strong>${esc(p.name)}</strong><div>${p.mbps} Mb/s</div><div>KES ${p.price}</div><div>${span(p.hours)}</div><div>${p.cap_mb ? data(p.cap_mb) : 'No limit'}</div><div class="end"><button class="btn" data-do="edit" data-id="${p.id}">Edit</button><button class="btn danger" data-do="hide" data-id="${p.id}">Stop selling</button></div></div>`), empty('Nothing for sale', 'Add a package so customers can pay.'));
  },
  async payments() {
    const rows = await api('payments');
    acts.confirm = id => ask('Confirm this payment yourself?', '<p>Do this only if the money is on your M-Pesa statement. The customer gets the package now.</p>', 'Confirm payment', () => api('payments/' + id, {}));
    return head('Payments') + paymentList(rows, p => p.status === 'paid' ? '' : `<button class="btn" data-do="confirm" data-id="${p.id}">Confirm</button>`);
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
    return head('MikroTik', '<button class="btn main" data-do="add">Add MikroTik</button>') + '<p class="soft" style="margin:-8px 0 16px;max-width:70ch"><b>Hotspot mode</b> is always on: every phone sees the payment page when it connects, and one payment opens the internet for that phone only.</p>' + (rs.map(r => `<div class="card"><div class="head"><div><h2>${esc(r.name)}</h2><span class="soft">${r.seen_at ? esc(r.info) + ' · last seen ' + when(r.seen_at) : 'Not installed yet'}</span></div><span class="tag ${r.online ? 'on">Online' : 'off">Offline'}</span></div>
      <details ${r.seen_at ? '' : 'open'}><summary class="btn" style="display:inline-flex;align-items:center">Install or remove</summary><ol style="margin-top:14px">
      <li>Open Winbox, click <b>New Terminal</b>, paste this and press Enter:<code>${esc(cmd(r.install))}</code><button class="btn" data-do="copy">Copy</button> <button class="btn" data-do="file" data-url="${esc(r.install)}">Download as a file</button></li>
      <li>Wait 20 seconds. This page then shows the router as online.</li>
      <li><b>Hotspot mode:</b> every phone gets its own payment page and pays for itself. For this, open the settings of each WiFi router you plug into the MikroTik and choose <b>Access Point</b> mode (also called AP or bridge mode). No such setting? Turn off its DHCP server and plug the MikroTik cable into one of its LAN ports, not the WAN or Internet port.</li>
      <li>Test it with two phones. Pay or use a voucher on one. The other must still see the payment page. If a phone shows no page and has no internet, that WiFi router is not in Access Point mode yet.</li>
      <li>If the router says <b>not allowed by device-mode</b>, run the line below. Then press the reset button briefly or unplug the power within 5 minutes, and repeat step 1.<code>/system device-mode update hotspot=yes fetch=yes scheduler=yes</code><button class="btn" data-do="copy">Copy</button></li></ol>
      <p class="soft">These commands contain this router's private key. Do not share them.</p>
      <p style="margin-top:14px"><b>To remove SpotBill from the router:</b></p><code>${esc(cmd(r.remove))}</code><button class="btn" data-do="copy">Copy</button> <button class="btn" data-do="edit" data-id="${r.id}">Edit</button> <button class="btn danger" data-do="gone" data-id="${r.id}">Remove from this website</button></details></div>`).join('') || `<div class="card">${empty('No MikroTik yet', 'Add one to get its install command.')}</div>`);
  },
  async settings() {
    acts.share = () => ask('Invite the main admin?', '<p>They will see your connected devices, your customers\' phone numbers, your payments and the money you collected. They cannot change anything. You can stop sharing at any time.</p>', 'Invite', async () => { await api('share', { on: true }); toast('Main admin invited'); });
    acts.unshare = async () => { await api('share', { on: false }); toast('Stopped. The main admin can no longer see your devices or money.'); show(); };
    const s = await api('settings'), m = s.mpesa, sec = (k, t) => `<label>${t}<input name="${k}" type="password" autocomplete="off" placeholder="${m.saved.includes(k) ? 'Saved. Leave empty to keep it' : ''}"></label>`;
    setTimeout(() => {
      const f = $('#set'), sync = () => { $('#till').hidden = f.type.value !== 'till'; $('#short').textContent = f.type.value === 'till' ? 'Store number (head office number)' : 'Paybill number'; }; f.type.onchange = sync; sync();
      f.onsubmit = async e => { e.preventDefault(); const v = fields(f), b = f.querySelector('.main'); b.disabled = true; try { toast('Saved. ' + (await api('settings', { business: v.business, support: v.support, mpesa: v })).mpesa); show(); } catch (x) { toast(x.message); b.disabled = false; } };
    });
    const opt = (v, t, cur) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${t}</option>`;
    return head('Settings') + `<form class="wide" id="set"><div class="card"><h2>Customer page</h2><div class="two"><label>Business name<input name="business" value="${esc(s.business)}" maxlength="40" required></label><label>Help phone number<input name="support" value="${esc(s.support)}" maxlength="20" type="tel"></label></div></div>
      <div class="card"><h2>M-Pesa</h2><p class="soft" style="margin-bottom:14px">The payment request comes from this number, and the money goes to it. The keys are on developer.safaricom.co.ke, in your Lipa na M-Pesa app.</p>
      <div class="two"><label>Money goes to<select name="type">${opt('paybill', 'Paybill', m.type)}${opt('till', 'Till (Buy Goods)', m.type)}</select></label><label>Mode<select name="mode">${opt('sandbox', 'Testing (no real money)', m.mode)}${opt('live', 'Live', m.mode)}</select></label>
      <label><span id="short"></span><input name="shortcode" value="${esc(m.shortcode)}" inputmode="numeric"></label><label id="till">Till number<input name="till" value="${esc(m.till)}" inputmode="numeric"></label><label>Account name on the request<input name="account" value="${esc(m.account)}" maxlength="12" placeholder="WiFi"></label></div>
      ${sec('key', 'Consumer key')}${sec('secret', 'Consumer secret')}${sec('passkey', 'Passkey')}</div><button class="btn main">Save settings</button></form>`
      + (SITE.name !== 'members' ? '' : `<div class="card" style="max-width:680px;margin-top:22px"><div class="head" style="margin-bottom:8px"><h2>Main admin</h2><span class="tag ${s.shared ? 'on">Invited' : '">Not invited'}</span></div><p class="soft" style="margin-bottom:14px">${s.shared ? 'The main admin can see your devices and payments, but cannot change anything.' : 'The admin website does not show the main admin your devices or the money you collect. Invite them if you want help or want to share your numbers.'}</p>${s.shared ? '<button class="btn danger" data-do="unshare">Stop sharing</button>' : '<button class="btn" data-do="share">Invite main admin</button>'}</div>`);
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
async function show(quiet) {
  const [want, arg] = location.hash.slice(1).split('/'), page = pages[want] ? want : SITE.home, mine = ++turn;
  if (!quiet) { acts = { ...base }; mark(page); }
  try { if (!quiet && SITE.before) { await SITE.before(); if (mine !== turn) return; mark(page); } const html = await pages[page](arg); if (mine === turn) main.innerHTML = html; }
  catch (x) { if (mine === turn && !quiet) main.innerHTML = head('Something is wrong') + `<div class="card"><p class="err">${esc(x.message)}</p></div>`; }
}
function gate() { delete localStorage[SITE.key]; $('#app').hidden = true; $('#gate').hidden = false; $('#gate input').focus(); }
function enter() { $('#gate').hidden = true; $('#app').hidden = false; show(); }
$('#gate form').onsubmit = async e => {
  e.preventDefault(); const p = e.target.querySelector('.err'); p.textContent = '';
  try { localStorage[SITE.key] = (await api('login', { ...fields(e.target), site: SITE.name })).token; e.target.reset(); enter(); } catch (x) { p.textContent = x.message; }
};
$('#out').onclick = gate;
$('nav').onclick = e => { if (small.matches && e.target.closest('a')) document.querySelectorAll('nav details').forEach(d => d.open = false); };
addEventListener('hashchange', () => { dlg.close(); show(); });
setInterval(() => { if (localStorage[SITE.key] && !document.hidden && !dlg.open && !main.contains(document.activeElement) && $('nav [aria-current]')?.hash === '#devices') show(true); }, 10000);
const start = () => localStorage[SITE.key] ? enter() : gate();
