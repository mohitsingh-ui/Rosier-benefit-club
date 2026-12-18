/* Rosier Club Members Portal — single-page app (no build step). */
(() => {
  'use strict';

  // ---------- helpers ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inrFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  const inr = (n) => inrFmt.format(Number(n) || 0);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtDate = (s) => {
    if (!s) return '—';
    const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
    return `${d} ${MONTHS[m - 1]} ${y}`;
  };
  const fmtDob = (s) => {
    if (!s) return '';
    const [y, m, d] = s.split('-').map(Number);
    return y > 1900 ? `${d} ${MONTHS[m - 1]} ${y}` : `${d} ${MONTHS[m - 1]}`;
  };
  const fmtDT = (s) => (s ? new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : {},
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
    let data = {};
    try { data = await res.json(); } catch (e) { /* empty */ }
    if (res.status === 401 && path !== '/auth/login') {
      state.user = null;
      renderLogin();
      throw new Error(data.error || 'Please log in.');
    }
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  let toastTimer;
  function toast(msg, bad) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.className = 'toast'), 3200);
  }

  function modal(title, body, { onSubmit, submitLabel = 'Save', submitClass = 'primary', wide } = {}) {
    const wrap = $('#modal');
    wrap.innerHTML = `<form class="modal" style="${wide ? 'max-width:760px' : ''}">
      <div class="card-h"><h2>${esc(title)}</h2><span class="spacer"></span><button type="button" class="btn sm" data-close>Close</button></div>
      <div class="card-b">${body}</div>
      ${onSubmit ? `<div class="foot"><button type="button" class="btn" data-close>Cancel</button><button class="btn ${submitClass}">${esc(submitLabel)}</button></div>` : ''}
    </form>`;
    wrap.hidden = false;
    const form = $('form', wrap);
    const close = () => { wrap.hidden = true; wrap.innerHTML = ''; };
    $$('[data-close]', wrap).forEach((b) => (b.onclick = close));
    wrap.onclick = (e) => { if (e.target === wrap) close(); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!onSubmit) return;
      const btn = $('.foot .btn:last-child', form);
      btn.disabled = true;
      try {
        const fd = Object.fromEntries(new FormData(form).entries());
        const keep = await onSubmit(fd, form);
        if (keep !== true) close();
      } catch (err) {
        toast(err.message, true);
      } finally {
        btn.disabled = false;
      }
    };
    const first = $('input:not([type=hidden]),select,textarea', form);
    if (first) first.focus();
    return { form, close };
  }

  const state = { user: null, members: null, membersMeta: null, mf: { q: '', plan: '', status: '', bday: '', ghee: '', sort: 'name' } };

  // ---------- pills ----------
  function statusPill(s) {
    return { active: '<span class="pill green">Active</span>', expiring: '<span class="pill ghee">Expiring soon</span>', expired: '<span class="pill rose">Expired</span>' }[s] || '<span class="pill grey">Unknown</span>';
  }
  function bdayPill(b) {
    if (!b) return '<span class="pill grey">No DOB</span>';
    switch (b.state) {
      case 'today': return '<span class="pill rose">🎂 Today — give gift</span>';
      case 'upcoming': return `<span class="pill ghee">🎁 In ${plural(b.daysUntil, 'day')}</span>`;
      case 'missed': return `<span class="pill rose">Missed · ${plural(b.daysSince, 'day')} ago</span>`;
      case 'given': return '<span class="pill green">✓ Gift given</span>';
      case 'given_recent': return '<span class="pill green">✓ Gift given</span>';
      default: return `<span class="pill grey">in ${b.daysUntil}d</span>`;
    }
  }
  function gheeCell(g) {
    if (!g.earned && !g.given) return '<span class="muted small">—</span>';
    return `<div class="num" style="white-space:nowrap">${g.earned} earned · ${g.given} given</div>${g.pending ? `<span class="pill ghee">${g.pending} pending</span>` : ''}`;
  }

  // ---------- layout ----------
  const NAV = [
    ['dashboard', 'Dashboard', '◎'],
    ['members', 'Members', '☰'],
    ['birthdays', 'Birthdays', '🎂'],
    ['ghee', 'Ghee rewards', '🫙'],
    ['requests', 'Requests', '✉'],
    ['admin', 'Admin', '⚙', true],
  ];

  function layout(active, html) {
    const u = state.user;
    $('#app').innerHTML = `<div class="shell">
      <aside class="side">
        <div class="brand"><div class="brand-mark">R</div><div><b>Rosier Club</b><span>Members portal</span></div></div>
        <nav class="nav">${NAV.filter((n) => !n[3] || u.role === 'admin')
          .map((n) => `<a href="#/${n[0]}" class="${active === n[0] ? 'on' : ''}"><span class="ic">${n[2]}</span>${n[1]}<span class="badge" data-badge="${n[0]}" hidden></span></a>`)
          .join('')}</nav>
        <div class="side-foot">
          <div><b>${esc(u.name)}</b> <span class="muted" style="color:#b9c8b3">· ${esc(u.role)}</span></div>
          <div class="row" style="gap:10px;margin-top:4px"><button id="chpw">Change password</button><button id="logout">Log out</button></div>
        </div>
      </aside>
      <main class="main" id="main">${html}</main>
    </div>`;
    $('#logout').onclick = async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); state.user = null; renderLogin(); };
    $('#chpw').onclick = changePassword;
    updateBadges();
  }

  async function updateBadges() {
    try {
      if (!state.badges || Date.now() - state.badges.at > 60000) {
        const d = await api('/dashboard');
        state.badges = { at: Date.now(), b: d.birthdays.filter((x) => x.birthday.state !== 'given').length, g: d.totals.gheePendingJars, r: d.totals.openRequests };
      }
      const set = (k, v) => { const el = $(`[data-badge="${k}"]`); if (el && v) { el.textContent = v; el.hidden = false; } };
      set('birthdays', state.badges.b); set('ghee', state.badges.g); set('requests', state.badges.r);
    } catch (e) { /* ignore */ }
  }
  const invalidate = () => { state.badges = null; state.members = null; };

  function changePassword() {
    modal('Change password', `
      <label class="f">Current password<input type="password" name="current" required autocomplete="current-password"></label>
      <label class="f">New password<input type="password" name="next" required minlength="8" autocomplete="new-password"><span class="h">At least 8 characters.</span></label>`,
      { onSubmit: async (fd) => { await api('/auth/change-password', { method: 'POST', body: fd }); toast('Password changed'); } });
  }

  // ---------- login ----------
  function renderLogin() {
    $('#modal').hidden = true;
    $('#app').innerHTML = `<div class="login"><form class="card" id="lf">
      <div class="brand-mark">R</div>
      <h1>Rosier Club</h1>
      <p class="muted" style="margin:0 0 20px">Members portal · team login</p>
      <label class="f">Login ID<input name="username" autocomplete="username" required></label>
      <label class="f">Password<input name="password" type="password" autocomplete="current-password" required></label>
      <div class="err" id="lerr"></div>
      <button class="btn primary" style="width:100%;justify-content:center;padding:10px">Log in</button>
    </form></div>`;
    $('#lf').onsubmit = async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target).entries());
      try {
        const d = await api('/auth/login', { method: 'POST', body: fd });
        state.user = d.user;
        if (!location.hash || location.hash === '#/') location.hash = '#/dashboard';
        route();
      } catch (err) {
        $('#lerr').textContent = err.message;
      }
    };
  }

  // ---------- dashboard ----------
  async function pageDashboard() {
    layout('dashboard', '<p class="muted">Loading…</p>');
    const d = await api('/dashboard');
    const t = d.totals;
    const plans = Object.entries(d.plans).sort((a, b) => b[1] - a[1]);
    $('#main').innerHTML = `
      <div class="page-head"><div><h1>Good to see you, ${esc(state.user.name.split(' ')[0])}</h1>
        <p>${fmtDate(d.today)} · ${d.lastSync ? `Last Shopify sync ${fmtDT(d.lastSync.finishedAt)}${d.lastSync.ok ? '' : ' (failed)'}` : 'Not synced with Shopify yet'}</p></div>
        <span class="spacer"></span><a class="btn" href="#/members">View all members</a></div>
      ${d.demo ? '<div class="notice warn">You are looking at <b>demo data</b>. Connect Shopify in Admin and run a sync to load real members (demo data is removed automatically).</div>' : ''}
      ${!d.shopifyConnected && !d.demo && !t.members ? `<div class="notice">No members yet. ${state.user.role === 'admin' ? '<a href="#/admin/shopify">Connect Shopify</a> to pull members, or <a href="#/admin/data">load demo data</a> to explore.' : 'Ask an admin to connect Shopify.'}</div>` : ''}
      <div class="grid g4">
        <div class="card kpi"><div class="label">Members</div><div class="value num">${t.members}</div><div class="sub">${t.active} active · ${t.expired} expired</div></div>
        <div class="card kpi"><div class="label">Memberships sold</div><div class="value num">${t.membershipsSold}</div><div class="sub">${plans.map(([p, n]) => `${esc(p)}: ${n}`).join(' · ') || '—'}</div></div>
        <div class="card kpi ghee"><div class="label">Ghee jars to give</div><div class="value num">${t.gheePendingJars}</div><div class="sub">${t.gheeGivenJars} given so far · 1 per ${inr(d.perJar)}</div></div>
        <div class="card kpi rose"><div class="label">Open requests</div><div class="value num">${t.openRequests}</div><div class="sub">${t.expiring} memberships expiring in 15 days</div></div>
      </div>
      <div class="card" style="margin-top:16px"><div class="card-h"><h2>Spend milestones</h2><span class="muted small">Members whose reward spend has crossed each level</span></div>
        <div class="card-b"><div class="milestones">${d.milestones.map((m, i) => `<a class="ms done" href="#/members?ghee=${m.amount}" style="text-decoration:none;color:inherit"><span class="muted small">≥ ${inr(m.amount)}</span><b class="num">${m.count} members</b><span class="small">${plural(i + 1, 'jar')} each</span></a>`).join('')}
          <div class="ms"><span class="muted small">Total member spend</span><b class="num">${inr(t.memberSpend)}</b><span class="small muted">counted for rewards</span></div></div></div></div>
      <div class="grid g2" style="margin-top:16px">
        <div class="card"><div class="card-h"><h2>🎂 Birthdays coming up</h2><span class="spacer"></span><a href="#/birthdays" class="small">All birthdays →</a></div>
          ${d.birthdays.length ? `<table><tbody>${d.birthdays.map((m) => `<tr class="click ${m.birthday.state === 'today' ? 'hl-today' : ''}" data-href="#/members/${esc(m.id)}">
            <td><div class="name">${esc(m.name)}</div><div class="muted small">${fmtDob(m.dob)}${m.birthday.turning ? ` · turning ${m.birthday.turning}` : ''}</div></td>
            <td class="right">${bdayPill(m.birthday)}</td></tr>`).join('')}</tbody></table>` : `<div class="empty">No birthdays in the next ${'few'} days.${t.missingDob ? ` ${t.missingDob} members have no date of birth.` : ''}</div>`}
        </div>
        <div class="card"><div class="card-h"><h2>🫙 Ghee jars to give</h2><span class="spacer"></span><a href="#/ghee" class="small">All rewards →</a></div>
          ${d.ghee.length ? `<table><tbody>${d.ghee.map((m) => `<tr class="click" data-href="#/members/${esc(m.id)}">
            <td><div class="name">${esc(m.name)}</div><div class="muted small">Spent ${inr(m.eligibleSpend)} · ${m.ghee.given} given</div></td>
            <td class="right"><span class="pill ghee">${plural(m.ghee.pending, 'jar')} pending</span></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No pending ghee rewards. 🎉</div>'}
        </div>
      </div>`;
    bindRowLinks();
  }

  function bindRowLinks(root = document) {
    $$('tr[data-href]', root).forEach((tr) => (tr.onclick = (e) => { if (!e.target.closest('button,a,input')) location.hash = tr.dataset.href; }));
  }

  // ---------- members ----------
  async function loadMembers(force) {
    if (!state.members || force) {
      const d = await api('/members');
      state.members = d.members;
      state.membersMeta = d;
    }
    return state.members;
  }

  function applyFilters(list, f, perJar) {
    const q = f.q.trim().toLowerCase();
    let out = list.filter((m) => {
      if (q && !`${m.name} ${m.email} ${m.phone} ${m.id} ${m.city}`.toLowerCase().includes(q)) return false;
      if (f.plan && m.plan !== f.plan) return false;
      if (f.status === 'active' && !(m.status === 'active' || m.status === 'expiring')) return false;
      if (f.status && f.status !== 'active' && m.status !== f.status) return false;
      if (f.bday) {
        const b = m.birthday;
        if (f.bday === 'none') return !m.dob;
        if (!b) return false;
        if (f.bday === 'today' && b.daysUntil !== 0) return false;
        if (f.bday === '7' && b.daysUntil > 7) return false;
        if (f.bday === '30' && b.daysUntil > 30) return false;
        if (f.bday === 'month' && b.month !== new Date().getMonth() + 1) return false;
        if (f.bday === 'pending' && !['today', 'upcoming', 'missed'].includes(b.state)) return false;
      }
      if (f.ghee === 'pending' && !m.ghee.pending) return false;
      if (/^\d+$/.test(f.ghee) && m.eligibleSpend < Number(f.ghee)) return false;
      if (f.ghee === 'below' && m.eligibleSpend >= perJar) return false;
      return true;
    });
    const s = f.sort;
    const by = {
      name: (a, b) => a.name.localeCompare(b.name),
      spend: (a, b) => b.eligibleSpend - a.eligibleSpend,
      orders: (a, b) => b.orderCount - a.orderCount,
      bday: (a, b) => (a.birthday ? a.birthday.daysUntil : 999) - (b.birthday ? b.birthday.daysUntil : 999),
      recent: (a, b) => String(b.lastOrderDate).localeCompare(String(a.lastOrderDate)),
      joined: (a, b) => String(b.membershipStart).localeCompare(String(a.membershipStart)),
      expiry: (a, b) => String(a.expiry || '9').localeCompare(String(b.expiry || '9')),
    }[s];
    if (by) out.sort(by);
    return out;
  }

  async function pageMembers(params) {
    layout('members', '<p class="muted">Loading members…</p>');
    const members = await loadMembers(true);
    const meta = state.membersMeta;
    const f = state.mf;
    if (params.get('ghee')) f.ghee = params.get('ghee');
    if (params.get('bday')) f.bday = params.get('bday');
    const plans = [...new Set(members.map((m) => m.plan).filter(Boolean))].sort();
    const per = meta.perJar;
    $('#main').innerHTML = `
      <div class="page-head"><div><h1>Members</h1><p>Everyone who bought a Rosier Club membership.</p></div><span class="spacer"></span>
        <a class="btn" href="/api/export/members.csv">Export CSV</a></div>
      <div class="card">
        <div class="filters">
          <input type="search" id="fq" placeholder="Search name, email, phone, customer ID…" value="${esc(f.q)}">
          <select id="fplan"><option value="">All plans</option>${plans.map((p) => `<option ${f.plan === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
          <select id="fstatus">${[['', 'Any status'], ['active', 'Active'], ['expiring', 'Expiring soon'], ['expired', 'Expired'], ['unknown', 'Unknown']].map(([v, l]) => `<option value="${v}" ${f.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <select id="fbday">${[['', 'Any birthday'], ['pending', 'Birthday gift due'], ['today', 'Birthday today'], ['7', 'Birthday in 7 days'], ['30', 'Birthday in 30 days'], ['month', 'Birthday this month'], ['none', 'DOB missing']].map(([v, l]) => `<option value="${v}" ${f.bday === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <select id="fghee">${[['', 'Any spend'], ['pending', 'Ghee jar pending'], [String(per), `Spent ≥ ${inr(per)}`], [String(per * 2), `Spent ≥ ${inr(per * 2)}`], [String(per * 3), `Spent ≥ ${inr(per * 3)}`], ['below', `Below ${inr(per)}`]].map(([v, l]) => `<option value="${v}" ${f.ghee === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <select id="fsort">${[['name', 'Sort: Name'], ['spend', 'Sort: Highest spend'], ['orders', 'Sort: Most orders'], ['bday', 'Sort: Next birthday'], ['recent', 'Sort: Latest order'], ['joined', 'Sort: Newest member'], ['expiry', 'Sort: Expiring first']].map(([v, l]) => `<option value="${v}" ${f.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </div>
        <div class="tbl-wrap" id="mtable"></div>
      </div>`;
    const draw = () => {
      const rows = applyFilters(members, f, per);
      $('#mtable').innerHTML = rows.length ? `<table>
        <thead><tr><th>Member</th><th>Customer ID</th><th>Plan / product ID</th><th>Status</th><th>Date of birth</th><th class="right">Orders</th><th class="right">Reward spend</th><th>Ghee (1L)</th><th>Last order</th></tr></thead>
        <tbody>${rows.map((m) => `<tr class="click ${m.birthday && m.birthday.state === 'today' ? 'hl-today' : m.birthday && m.birthday.state === 'upcoming' ? 'hl-soon' : ''}" data-href="#/members/${esc(m.id)}">
          <td><div class="name">${esc(m.name)}</div><div class="muted small">${esc(m.email || m.phone || '')}</div></td>
          <td class="num small">${esc(m.id)}</td>
          <td>${esc(m.plan || '—')}${m.membershipCount > 1 ? ` <span class="pill blue">×${m.membershipCount}</span>` : ''}<div class="muted small num">${esc(m.membershipProductId || '')}</div></td>
          <td>${statusPill(m.status)}<div class="muted small">${m.expiry ? 'until ' + fmtDate(m.expiry) : ''}</div></td>
          <td>${m.dob ? `<div>${fmtDob(m.dob)}</div>` : ''}${bdayPill(m.birthday)}</td>
          <td class="right num">${m.orderCount}</td>
          <td class="right num">${inr(m.eligibleSpend)}<div class="muted small">total ${inr(m.totalSpent)}</div></td>
          <td>${gheeCell(m.ghee)}</td>
          <td class="small">${fmtDate(m.lastOrderDate)}</td></tr>`).join('')}</tbody></table>
        <div class="muted small" style="padding:10px 14px">${plural(rows.length, 'member')} shown of ${members.length}</div>`
        : '<div class="empty">No members match these filters.</div>';
      bindRowLinks($('#mtable'));
    };
    const bind = (id, key) => { $(id).oninput = (e) => { f[key] = e.target.value; draw(); }; };
    bind('#fq', 'q'); bind('#fplan', 'plan'); bind('#fstatus', 'status'); bind('#fbday', 'bday'); bind('#fghee', 'ghee'); bind('#fsort', 'sort');
    draw();
  }

  // ---------- member detail ----------
  async function pageMember(id) {
    layout('members', '<p class="muted">Loading…</p>');
    const d = await api('/members/' + encodeURIComponent(id));
    const m = d.member;
    const b = m.birthday;
    const g = m.ghee;
    const admin = state.user.role === 'admin';
    const shopLink = d.store && !m.demo ? `https://${d.store}/admin/customers/${m.id}` : null;
    const orderLink = (o) => (d.store && !m.demo ? `<a href="https://${esc(d.store)}/admin/orders/${esc(o.id)}" target="_blank" rel="noopener">${esc(o.name)}</a>` : esc(o.name));
    const jars = [];
    for (let i = 0; i < Math.max(g.earned, g.given, 3); i++) jars.push(`<span class="jar ${i < g.given ? 'given' : i < g.earned ? 'earned' : ''}" title="Jar ${i + 1}"></span>`);

    $('#main').innerHTML = `
      <div class="page-head"><div><a href="#/members" class="small">← Members</a><h1 style="margin-top:6px">${esc(m.name)}</h1>
        <p>${statusPill(m.status)} ${esc(m.plan || '')} · Customer ID <span class="num">${esc(m.id)}</span>${m.demo ? ' · <span class="pill ghee">demo</span>' : ''}</p></div>
        <span class="spacer"></span>
        ${shopLink ? `<a class="btn" href="${esc(shopLink)}" target="_blank" rel="noopener">Open in Shopify ↗</a>` : ''}
        <button class="btn" id="editBtn">Edit details</button>
        <button class="btn primary" id="reqBtn">Raise request</button></div>

      ${b && ['today', 'upcoming', 'missed'].includes(b.state) ? `<div class="bday-banner"><span class="big">🎂</span><div><b>${b.state === 'today' ? 'Birthday is today!' : b.state === 'missed' ? `Birthday was ${plural(b.daysSince, 'day')} ago and the gift isn't marked` : `Birthday in ${plural(b.daysUntil, 'day')} (${fmtDate(b.nextDate)})`}</b><div class="small">Send the birthday gift box, then mark it here.</div></div><span class="spacer"></span><button class="btn ghee" data-bday>Mark birthday gift given</button></div>` : ''}

      <div class="grid g3">
        <div class="card"><div class="card-h"><h2>Profile</h2></div><div class="card-b"><dl class="dl">
          <dt>Email</dt><dd>${esc(m.email || '—')}</dd>
          <dt>Phone</dt><dd>${esc(m.phone || '—')}</dd>
          <dt>City</dt><dd>${esc(m.city || '—')}</dd>
          <dt>Date of birth</dt><dd>${m.dob ? fmtDob(m.dob) : '<span class="pill grey">Not known</span>'}${m.dobSource ? `<div class="muted small">from ${esc(m.dobSource)}</div>` : ''}</dd>
          <dt>Member since</dt><dd>${fmtDate(m.membershipStart)}</dd>
          <dt>Valid until</dt><dd>${fmtDate(m.expiry)}</dd>
          <dt>Product ID</dt><dd class="num">${esc(m.membershipProductId || '—')}</dd>
          ${m.notes ? `<dt>Notes</dt><dd style="white-space:pre-wrap">${esc(m.notes)}</dd>` : ''}
        </dl></div></div>

        <div class="card"><div class="card-h"><h2>🫙 Ghee rewards</h2><span class="spacer"></span>${g.pending ? `<span class="pill ghee">${plural(g.pending, 'jar')} pending</span>` : ''}</div><div class="card-b">
          <div class="muted small">Reward spend</div><div style="font:600 24px Fraunces,serif" class="num">${inr(m.eligibleSpend)}</div>
          <div class="jars">${jars.join('')}</div>
          <div class="small">${g.earned} earned · ${g.given} given · 1 jar per ${inr(g.perJar)}</div>
          <div class="bar" style="margin:10px 0 4px"><i style="width:${g.progress}%"></i></div>
          <div class="muted small">${inr(g.toNext)} more to unlock jar ${g.earned + 1} (at ${inr(g.nextAt)})</div>
          <div style="margin-top:14px"><button class="btn ghee" id="gheeBtn" ${g.pending ? '' : 'disabled'}>Mark ${esc(d.jarLabel)} given</button></div>
        </div></div>

        <div class="card"><div class="card-h"><h2>🎂 Birthday</h2></div><div class="card-b">
          ${b ? `<div style="font:600 22px Fraunces,serif">${fmtDate(b.nextDate)}</div><div class="small muted">${b.daysUntil === 0 ? 'Today' : 'in ' + plural(b.daysUntil, 'day')}${b.turning ? ` · turning ${b.turning}` : ''}</div>
            <div style="margin:10px 0">${bdayPill(b)}</div>
            <button class="btn ghee" data-bday ${b.state === 'given' || b.state === 'given_recent' ? 'disabled' : ''}>Mark birthday gift given</button>`
            : '<p class="muted">No date of birth on file.</p><button class="btn" id="addDob">Add date of birth</button>'}
          <ul class="timeline" style="margin-top:12px">${m.gifts.filter((x) => x.type === 'birthday').map((x) => `<li class="small">✓ ${x.year} birthday gift · ${esc(x.by)} · ${fmtDate(x.createdAt)}${x.note ? ` — ${esc(x.note)}` : ''}</li>`).join('')}</ul>
        </div></div>
      </div>

      <div class="card" style="margin-top:16px"><div class="card-h"><h2>Membership purchases</h2><span class="muted small">${plural(m.memberships.length, 'membership')}</span></div><div class="tbl-wrap"><table>
        <thead><tr><th>Order</th><th>Purchased</th><th>Plan</th><th>Product ID</th><th class="right">Paid</th><th>Valid until</th></tr></thead>
        <tbody>${m.memberships.map((x) => `<tr><td>${orderLink({ id: x.orderId, name: x.orderName })}</td><td>${fmtDate(x.date)}</td><td>${esc(x.variantTitle || x.productTitle)}</td><td class="num small">${esc(x.productId)}</td><td class="right num">${inr(x.amount)}</td><td>${fmtDate(x.expiry)}</td></tr>`).join('')}</tbody></table></div></div>

      <div class="grid g2" style="margin-top:16px;align-items:start">
        <div class="card"><div class="card-h"><h2>Orders</h2><span class="muted small">${m.orderCount} orders · total ${inr(m.totalSpent)}</span></div><div class="tbl-wrap"><table>
          <thead><tr><th>Order</th><th>Date</th><th>Items</th><th class="right">Total</th></tr></thead>
          <tbody>${m.orders.map((o) => `<tr><td>${orderLink(o)}${o.cancelled ? '<div><span class="pill rose">Cancelled</span></div>' : ''}<div class="muted small">${esc((o.fulfillmentStatus || '').toLowerCase().replace(/_/g, ' '))}</div></td>
            <td class="small">${fmtDate(o.date)}</td>
            <td><ul class="items">${o.items.map((i) => `<li><span>${esc(i.title)}${i.variant ? ` <span class="muted">(${esc(i.variant)})</span>` : ''}${i.isMembership ? ' <span class="pill blue">membership</span>' : ''}</span><span class="num">×${i.qty}</span></li>`).join('')}</ul></td>
            <td class="right num">${inr(o.total)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No orders</td></tr>'}</tbody></table></div></div>

        <div class="stack">
          <div class="card"><div class="card-h"><h2>Rewards given</h2></div><div class="card-b">
            <ul class="timeline">${m.gifts.map((x) => `<li><div class="row"><b>${x.type === 'ghee' ? `🫙 ${plural(x.quantity, 'ghee jar')}` : `🎂 Birthday gift ${x.year}`}</b><span class="spacer"></span>${admin ? `<button class="btn sm danger" data-delgift="${esc(x.id)}">Undo</button>` : ''}</div>
              <div class="muted small">${fmtDT(x.createdAt)} · by ${esc(x.by)}${x.orderRef ? ` · order ${esc(x.orderRef)}` : ''}</div>${x.note ? `<div class="small">${esc(x.note)}</div>` : ''}</li>`).join('') || '<li class="muted">Nothing given yet.</li>'}</ul></div></div>
          <div class="card"><div class="card-h"><h2>Requests</h2><span class="spacer"></span><button class="btn sm" id="reqBtn2">New</button></div><div class="card-b">
            <ul class="timeline">${d.requests.map((r) => `<li><a href="#/requests/${esc(r.id)}"><b>#${r.number} ${esc(r.subject)}</b></a> ${reqStatusPill(r.status)}<div class="muted small">${esc(r.type)} · ${fmtDT(r.createdAt)} · ${esc(r.createdBy)}</div></li>`).join('') || '<li class="muted">No requests.</li>'}</ul></div></div>
        </div>
      </div>`;

    const reload = () => { invalidate(); pageMember(id); };
    $('#editBtn').onclick = () => editMember(m, reload);
    if ($('#addDob')) $('#addDob').onclick = () => editMember(m, reload);
    $('#reqBtn').onclick = $('#reqBtn2').onclick = () => newRequest(m, reload);
    $('#gheeBtn').onclick = () => giveGhee(m, d.jarLabel, reload);
    $$('[data-bday]').forEach((btn) => (btn.onclick = () => giveBirthday(m, reload)));
    $$('[data-delgift]').forEach((btn) => (btn.onclick = async () => {
      if (!confirm('Remove this reward record?')) return;
      await api('/gifts/' + btn.dataset.delgift, { method: 'DELETE' });
      toast('Removed'); reload();
    }));
  }

  function editMember(m, done) {
    modal('Edit member details', `
      <p class="muted small" style="margin-top:0">These are saved in the portal and are kept when Shopify syncs. Name and orders come from Shopify.</p>
      <label class="f">Date of birth<input type="date" name="dob" value="${esc(m.dob && m.dob > '1900-12-31' ? m.dob : '')}"><span class="h">Leave empty to use the date from Shopify.</span></label>
      <label class="f">Phone<input name="phone" value="${esc(m.phone)}"></label>
      <label class="f">Email<input type="email" name="email" value="${esc(m.email)}"></label>
      <label class="f">Internal notes<textarea name="notes">${esc(m.notes)}</textarea></label>`,
      { onSubmit: async (fd) => { await api(`/members/${m.id}/meta`, { method: 'PUT', body: fd }); toast('Saved'); done(); } });
  }

  function giveGhee(m, label, done) {
    modal(`Mark ${label} given`, `
      <p style="margin-top:0"><b>${esc(m.name)}</b> has earned ${plural(m.ghee.earned, 'jar')} and received ${m.ghee.given}.</p>
      <label class="f">Jars given now<input type="number" name="quantity" min="1" max="${Math.max(1, m.ghee.pending)}" value="${Math.max(1, m.ghee.pending)}"></label>
      <label class="f">Order number it was placed with<input name="orderRef" placeholder="e.g. #R6123"><span class="h">The order the free jar was added to or shipped with.</span></label>
      <label class="f">Note<textarea name="note" placeholder="Optional"></textarea></label>`,
      { submitLabel: 'Mark as given', submitClass: 'ghee', onSubmit: async (fd) => { await api(`/members/${m.id}/gifts`, { method: 'POST', body: { ...fd, type: 'ghee' } }); toast('Ghee jar marked as given'); done(); } });
  }

  function giveBirthday(m, done) {
    const b = m.birthday;
    const year = b ? b.giftYear : new Date().getFullYear();
    modal('Mark birthday gift given', `
      <p style="margin-top:0"><b>${esc(m.name)}</b>${b ? ` — birthday ${fmtDob(m.dob)}` : ''}</p>
      <label class="f">Birthday year<input type="number" name="year" value="${year}" min="2020" max="2100"></label>
      <label class="f">Order number / courier ref<input name="orderRef" placeholder="Optional"></label>
      <label class="f">Note<textarea name="note" placeholder="e.g. Gift box sent with order, called to wish"></textarea></label>`,
      { submitLabel: 'Mark as given', submitClass: 'ghee', onSubmit: async (fd) => { await api(`/members/${m.id}/gifts`, { method: 'POST', body: { ...fd, type: 'birthday' } }); toast('Birthday gift marked'); done(); } });
  }

  // ---------- birthdays ----------
  async function pageBirthdays() {
    layout('birthdays', '<p class="muted">Loading…</p>');
    const members = await loadMembers(true);
    let win = state.bwin || '30';
    const draw = () => {
      const withB = members.filter((m) => m.birthday);
      const rows = withB.filter((m) => (win === 'missed' ? m.birthday.state === 'missed' : m.birthday.daysUntil <= Number(win)))
        .sort((a, b) => (win === 'missed' ? a.birthday.daysSince - b.birthday.daysSince : a.birthday.daysUntil - b.birthday.daysUntil));
      $('#btable').innerHTML = rows.length ? `<table><thead><tr><th>Member</th><th>Birthday</th><th>When</th><th>Plan</th><th>Gift</th><th></th></tr></thead><tbody>${rows.map((m) => {
        const b = m.birthday;
        const done = b.state === 'given' || b.state === 'given_recent';
        return `<tr class="click ${b.daysUntil === 0 ? 'hl-today' : b.daysUntil <= 7 ? 'hl-soon' : ''}" data-href="#/members/${esc(m.id)}">
          <td><div class="name">${esc(m.name)}</div><div class="muted small">${esc(m.phone || m.email)}</div></td>
          <td>${fmtDob(m.dob)}${b.turning ? `<div class="muted small">turning ${b.turning}</div>` : ''}</td>
          <td>${win === 'missed' ? `${plural(b.daysSince, 'day')} ago` : b.daysUntil === 0 ? '<b>Today</b>' : `${fmtDate(b.nextDate)}<div class="muted small">in ${plural(b.daysUntil, 'day')}</div>`}</td>
          <td>${esc(m.plan)} ${statusPill(m.status)}</td>
          <td>${bdayPill(b)}</td>
          <td class="right">${done ? '' : `<button class="btn sm ghee" data-give="${esc(m.id)}">Mark given</button>`}</td></tr>`;
      }).join('')}</tbody></table>` : '<div class="empty">No birthdays in this range.</div>';
      bindRowLinks($('#btable'));
      $$('[data-give]').forEach((btn) => (btn.onclick = () => giveBirthday(members.find((x) => x.id === btn.dataset.give), () => { invalidate(); pageBirthdays(); })));
    };
    const missing = members.filter((m) => !m.dob).length;
    $('#main').innerHTML = `<div class="page-head"><div><h1>Birthdays</h1><p>Send the birthday gift box and mark it here so nobody is missed or sent twice.</p></div></div>
      ${missing ? `<div class="notice">${plural(missing, 'member')} have no date of birth. <a href="#/members?bday=none">See who</a> and add it from their page.</div>` : ''}
      <div class="card"><div class="filters"><select id="bwin">${[['0', 'Today'], ['7', 'Next 7 days'], ['30', 'Next 30 days'], ['90', 'Next 90 days'], ['366', 'All year'], ['missed', 'Recently missed']].map(([v, l]) => `<option value="${v}" ${win === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="tbl-wrap" id="btable"></div></div>`;
    $('#bwin').onchange = (e) => { win = state.bwin = e.target.value; draw(); };
    draw();
  }

  // ---------- ghee ----------
  async function pageGhee() {
    layout('ghee', '<p class="muted">Loading…</p>');
    const members = await loadMembers(true);
    const per = state.membersMeta.perJar;
    let view = state.gview || 'pending';
    const draw = () => {
      let rows = members.slice();
      if (view === 'pending') rows = rows.filter((m) => m.ghee.pending > 0);
      else if (view === 'close') rows = rows.filter((m) => m.ghee.toNext <= per * 0.2 && m.ghee.toNext > 0);
      else if (/^\d$/.test(view)) rows = rows.filter((m) => m.eligibleSpend >= per * Number(view));
      rows.sort((a, b) => (view === 'close' ? a.ghee.toNext - b.ghee.toNext : b.eligibleSpend - a.eligibleSpend));
      $('#gtable').innerHTML = rows.length ? `<table><thead><tr><th>Member</th><th class="right">Reward spend</th><th>Progress to next jar</th><th class="right">Earned</th><th class="right">Given</th><th>Pending</th><th></th></tr></thead><tbody>${rows.map((m) => `
        <tr class="click" data-href="#/members/${esc(m.id)}">
          <td><div class="name">${esc(m.name)}</div><div class="muted small">${esc(m.plan)} · ${m.eligibleOrderCount} orders</div></td>
          <td class="right num">${inr(m.eligibleSpend)}</td>
          <td style="min-width:160px"><div class="bar"><i style="width:${m.ghee.progress}%"></i></div><div class="muted small">${inr(m.ghee.toNext)} to jar ${m.ghee.earned + 1}</div></td>
          <td class="right num">${m.ghee.earned}</td><td class="right num">${m.ghee.given}</td>
          <td>${m.ghee.pending ? `<span class="pill ghee">${m.ghee.pending}</span>` : '<span class="muted">—</span>'}</td>
          <td class="right">${m.ghee.pending ? `<button class="btn sm ghee" data-give="${esc(m.id)}">Mark given</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Nobody here right now.</div>';
      bindRowLinks($('#gtable'));
      $$('[data-give]').forEach((btn) => (btn.onclick = () => giveGhee(members.find((x) => x.id === btn.dataset.give), '1L ghee jar', () => { invalidate(); pageGhee(); })));
      $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.v === view));
    };
    const count = (fn) => members.filter(fn).length;
    $('#main').innerHTML = `<div class="page-head"><div><h1>Ghee rewards</h1><p>One free 1L ghee jar for every ${inr(per)} a member spends. ${inr(per * 2)} → 2 jars, ${inr(per * 3)} → 3 jars, and so on.</p></div></div>
      <div class="tabs">
        <a href="javascript:void 0" data-v="pending">To give (${count((m) => m.ghee.pending > 0)})</a>
        <a href="javascript:void 0" data-v="1">≥ ${inr(per)} (${count((m) => m.eligibleSpend >= per)})</a>
        <a href="javascript:void 0" data-v="2">≥ ${inr(per * 2)} (${count((m) => m.eligibleSpend >= per * 2)})</a>
        <a href="javascript:void 0" data-v="3">≥ ${inr(per * 3)} (${count((m) => m.eligibleSpend >= per * 3)})</a>
        <a href="javascript:void 0" data-v="close">Close to next jar</a>
        <a href="javascript:void 0" data-v="all">Everyone</a>
      </div>
      <div class="card"><div class="tbl-wrap" id="gtable"></div></div>`;
    $$('.tabs a').forEach((a) => (a.onclick = () => { view = state.gview = a.dataset.v; draw(); }));
    draw();
  }

  // ---------- requests ----------
  function reqStatusPill(s) {
    return { open: '<span class="pill rose">Open</span>', in_progress: '<span class="pill ghee">In progress</span>', resolved: '<span class="pill green">Resolved</span>', closed: '<span class="pill grey">Closed</span>' }[s] || esc(s);
  }
  const prioPill = (p) => (p === 'high' ? '<span class="pill rose">High</span>' : p === 'low' ? '<span class="pill grey">Low</span>' : '<span class="pill">Normal</span>');
  let reqTypes = ['Ghee reward', 'Birthday gift', 'Renewal / extension', 'Cancellation / refund', 'Delivery issue', 'Update details', 'Other'];

  async function newRequest(member, done) {
    let memberField;
    if (member) memberField = `<input type="hidden" name="memberId" value="${esc(member.id)}"><p style="margin-top:0">For <b>${esc(member.name)}</b></p>`;
    else {
      const ms = await loadMembers();
      memberField = `<label class="f">Member<input name="memberPick" list="mlist" placeholder="Start typing a name or email"><datalist id="mlist">${ms.map((m) => `<option value="${esc(m.name)} — ${esc(m.email || m.phone)} [${esc(m.id)}]">`).join('')}</datalist><span class="h">Leave empty for a general request.</span></label>`;
    }
    modal('Raise a membership request', `${memberField}
      <label class="f">Type<select name="type">${reqTypes.map((t) => `<option>${esc(t)}</option>`).join('')}</select></label>
      <label class="f">Subject<input name="subject" required maxlength="200"></label>
      <label class="f">Details<textarea name="description"></textarea></label>
      <label class="f">Priority<select name="priority"><option value="normal">Normal</option><option value="high">High</option><option value="low">Low</option></select></label>`,
      { submitLabel: 'Raise request', onSubmit: async (fd) => {
        if (fd.memberPick) { const mm = fd.memberPick.match(/\[([^\]]+)\]$/); if (!mm) throw new Error('Pick the member from the list.'); fd.memberId = mm[1]; }
        delete fd.memberPick;
        const r = await api('/requests', { method: 'POST', body: fd });
        toast(`Request #${r.request.number} raised`);
        invalidate();
        done && done(r.request);
      } });
  }

  async function pageRequests(openId) {
    layout('requests', '<p class="muted">Loading…</p>');
    const d = await api('/requests');
    reqTypes = d.types;
    let filter = state.rfilter || 'active';
    const draw = () => {
      const rows = d.requests.filter((r) => (filter === 'active' ? ['open', 'in_progress'].includes(r.status) : filter === 'all' ? true : r.status === filter));
      $('#rtable').innerHTML = rows.length ? `<table><thead><tr><th>#</th><th>Subject</th><th>Member</th><th>Type</th><th>Priority</th><th>Status</th><th>Raised</th></tr></thead><tbody>${rows.map((r) => `
        <tr class="click" data-req="${esc(r.id)}"><td class="num">${r.number}</td><td><b>${esc(r.subject)}</b><div class="muted small">${r.comments.filter((c) => !c.system).length} comments</div></td>
        <td>${r.memberId ? `<a href="#/members/${esc(r.memberId)}">${esc(r.memberName)}</a>` : '<span class="muted">General</span>'}</td>
        <td class="small">${esc(r.type)}</td><td>${prioPill(r.priority)}</td><td>${reqStatusPill(r.status)}</td><td class="small">${fmtDT(r.createdAt)}<div class="muted">${esc(r.createdBy)}</div></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No requests here.</div>';
      $$('tr[data-req]').forEach((tr) => (tr.onclick = (e) => { if (!e.target.closest('a')) openRequest(d.requests.find((x) => x.id === tr.dataset.req)); }));
    };
    $('#main').innerHTML = `<div class="page-head"><div><h1>Membership requests</h1><p>Raise anything about a membership here; the team sees it, comments and closes it.</p></div><span class="spacer"></span><button class="btn primary" id="newReq">Raise request</button></div>
      <div class="card"><div class="filters"><select id="rf">${[['active', 'Open & in progress'], ['open', 'Open'], ['in_progress', 'In progress'], ['resolved', 'Resolved'], ['closed', 'Closed'], ['all', 'All']].map(([v, l]) => `<option value="${v}" ${filter === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="tbl-wrap" id="rtable"></div></div>`;
    $('#rf').onchange = (e) => { filter = state.rfilter = e.target.value; draw(); };
    $('#newReq').onclick = () => newRequest(null, () => pageRequests());
    draw();
    if (openId) { const r = d.requests.find((x) => x.id === openId); if (r) openRequest(r); }
  }

  function openRequest(r) {
    const admin = state.user.role === 'admin';
    const { form, close } = modal(`#${r.number} · ${r.subject}`, `
      <div class="row" style="margin-bottom:10px">${reqStatusPill(r.status)} ${prioPill(r.priority)} <span class="pill">${esc(r.type)}</span></div>
      <p class="small muted" style="margin:0">Member: ${r.memberId ? `<a href="#/members/${esc(r.memberId)}">${esc(r.memberName)}</a>` : 'General'} · raised by ${esc(r.createdBy)} on ${fmtDT(r.createdAt)}</p>
      ${r.description ? `<p style="white-space:pre-wrap">${esc(r.description)}</p>` : ''}
      <h3 style="margin:16px 0 6px">Activity</h3>
      <ul class="comments">${r.comments.map((c) => `<li class="${c.system ? 'sys' : ''}"><b>${esc(c.by)}</b> <span class="muted small">${fmtDT(c.at)}</span><div style="white-space:pre-wrap">${esc(c.text)}</div></li>`).join('') || '<li class="muted small">No comments yet.</li>'}</ul>
      <label class="f">Add a comment<textarea name="comment"></textarea></label>
      <div class="grid g2"><label class="f">Status<select name="status">${[['open', 'Open'], ['in_progress', 'In progress'], ['resolved', 'Resolved'], ['closed', 'Closed']].map(([v, l]) => `<option value="${v}" ${r.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label class="f">Priority<select name="priority">${['low', 'normal', 'high'].map((p) => `<option ${r.priority === p ? 'selected' : ''}>${p}</option>`).join('')}</select></label></div>
      ${admin ? '<button type="button" class="btn sm danger" id="delReq">Delete request</button>' : ''}`,
      { submitLabel: 'Update', wide: true, onSubmit: async (fd) => {
        await api('/requests/' + r.id, { method: 'PATCH', body: fd });
        toast('Request updated');
        invalidate();
        if (location.hash.startsWith('#/requests')) pageRequests(); else route();
      } });
    if ($('#delReq')) $('#delReq').onclick = async () => {
      if (!confirm('Delete this request permanently?')) return;
      await api('/requests/' + r.id, { method: 'DELETE' });
      close(); toast('Deleted'); invalidate(); pageRequests();
    };
    void form;
  }

  // ---------- admin ----------
  async function pageAdmin(tab) {
    if (state.user.role !== 'admin') { location.hash = '#/dashboard'; return; }
    tab = tab || 'shopify';
    layout('admin', '<p class="muted">Loading…</p>');
    const { settings: s, sync, dbMode } = await api('/admin/settings');
    const tabs = [['shopify', 'Shopify connection'], ['rules', 'Membership & rewards'], ['users', 'Team logins'], ['sync', 'Sync log'], ['data', 'Demo data']];
    $('#main').innerHTML = `<div class="page-head"><div><h1>Admin</h1><p>Connect Shopify, set the reward rules, and manage who can log in.</p></div></div>
      ${dbMode === 'file' ? '<div class="notice warn">Storage: local file. That\'s fine for testing, but on a live server set <code>DATABASE_URL</code> (PostgreSQL) so data survives restarts. See README.</div>' : ''}
      <div class="tabs">${tabs.map(([k, l]) => `<a href="#/admin/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</div><div id="atab"></div>`;
    const el = $('#atab');
    const save = async (body, msg = 'Saved') => { await api('/admin/settings', { method: 'PUT', body }); toast(msg); invalidate(); };

    if (tab === 'shopify') {
      const sh = s.shopify;
      el.innerHTML = `<div class="grid g2" style="align-items:start"><form class="card" id="shf"><div class="card-h"><h2>Shopify Admin API</h2></div><div class="card-b">
        <label class="f">Store domain<input name="shopDomain" value="${esc(sh.shopDomain)}" placeholder="rosierfoods.myshopify.com" required><span class="h">Your <code>.myshopify.com</code> address (Shopify admin → Settings → Domains).</span></label>
        <label class="f">How to connect<select name="authMode" id="authMode">
          <option value="client_credentials" ${sh.authMode !== 'token' ? 'selected' : ''}>Client ID + secret (Dev Dashboard app, 2026+)</option>
          <option value="token" ${sh.authMode === 'token' ? 'selected' : ''}>Admin API access token (older custom app, shpat_…)</option></select></label>
        <div id="ccFields"><label class="f">Client ID<input name="clientId" value="${esc(sh.clientId)}" autocomplete="off"></label>
          <label class="f">Client secret<input name="clientSecret" type="password" autocomplete="new-password" placeholder="${sh.hasClientSecret ? '•••••••• saved — type to replace' : ''}"></label></div>
        <div id="tkFields"><label class="f">Admin API access token<input name="accessToken" type="password" autocomplete="new-password" placeholder="${sh.hasAccessToken ? '•••••••• saved — type to replace' : 'shpat_…'}"></label></div>
        <label class="f">API version<input name="apiVersion" value="${esc(sh.apiVersion)}" pattern="\\d{4}-\\d{2}"></label>
        <label class="f">Auto-sync every<select name="intervalMinutes">${[[0, 'Off (manual only)'], [60, '1 hour'], [180, '3 hours'], [360, '6 hours'], [720, '12 hours'], [1440, '24 hours']].map(([v, l]) => `<option value="${v}" ${Number(s.sync.intervalMinutes) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <div class="row"><button class="btn primary">Save</button><button type="button" class="btn" id="testBtn">Test connection</button><button type="button" class="btn ghee" id="syncBtn">Sync members now</button></div>
        <div id="shres" class="small" style="margin-top:12px"></div>
      </div></form>
      <div class="card"><div class="card-h"><h2>Setting up the Shopify app</h2></div><div class="card-b small">
        <ol style="padding-left:18px;margin:0">
          <li>In Shopify admin go to <b>Settings → Apps → Develop apps</b> and open the <b>Dev Dashboard</b>. Create an app, e.g. “Rosier Members Portal”.</li>
          <li>Under <b>Configuration / Access scopes</b>, tick <code>read_customers</code>, <code>read_orders</code>, <code>read_all_orders</code> and <code>read_products</code>. Release a version.</li>
          <li><b>Install</b> the app on your store.</li>
          <li>Copy the <b>Client ID</b> and <b>Client secret</b> from the app's settings and paste them here. The portal swaps them for a short-lived token automatically.</li>
          <li>Click <b>Test connection</b>, then <b>Sync members now</b>.</li>
        </ol>
        <p>If you still have an old custom app with an <code>shpat_</code> token, choose the token option instead.</p>
        <p class="muted"><code>read_all_orders</code> is needed to read orders older than 60 days. Shopify may ask you to request it on the app's page.</p>
      </div></div></div>`;
      const toggle = () => { const tk = $('#authMode').value === 'token'; $('#ccFields').hidden = tk; $('#tkFields').hidden = !tk; };
      $('#authMode').onchange = toggle; toggle();
      $('#shf').onsubmit = async (e) => {
        e.preventDefault();
        const fd = Object.fromEntries(new FormData(e.target).entries());
        const { intervalMinutes, ...shopifyFields } = fd;
        try { await save({ shopify: shopifyFields, sync: { intervalMinutes } }); pageAdmin('shopify'); } catch (err) { toast(err.message, true); }
      };
      $('#testBtn').onclick = async () => {
        $('#shres').innerHTML = 'Testing…';
        try { const r = await api('/admin/shopify/test', { method: 'POST' }); $('#shres').innerHTML = `<span class="pill green">Connected</span> ${esc(r.shop.name)} · ${esc(r.shop.myshopifyDomain)} · ${esc(r.shop.currencyCode)}`; }
        catch (err) { $('#shres').innerHTML = `<span class="pill rose">Failed</span> ${esc(err.message)}`; }
      };
      $('#syncBtn').onclick = () => startSync($('#shres'));
      if (sync.running) watchSync($('#shres'));
    }

    if (tab === 'rules') {
      const ms = s.membership, rw = s.rewards, bd = s.birthday;
      el.innerHTML = `<form id="rf" class="grid g2" style="align-items:start">
        <div class="card"><div class="card-h"><h2>Which product is the membership</h2></div><div class="card-b">
          <label class="f">Membership product handle<input name="m.productHandle" value="${esc(ms.productHandle)}"><span class="h">From the product URL: rosierfoods.com/products/<b>rosier-club-membership</b></span></label>
          <label class="f">Extra product IDs<input name="m.productIds" value="${esc(ms.productIds)}" placeholder="e.g. 8123456789012, 8123456789013"><span class="h">Optional. Comma-separated, if you sell more than one membership product.</span></label>
          <label class="f">Also match line items whose title contains<input name="m.titleKeyword" value="${esc(ms.titleKeyword)}"><span class="h">Catches old orders where the product was deleted. Leave empty to turn off.</span></label>
          <label class="f">Read orders from<input type="date" name="m.ordersSince" value="${esc(ms.ordersSince)}"><span class="h">Set this to the date the membership launched.</span></label>
        </div></div>
        <div class="card"><div class="card-h"><h2>Ghee reward rule</h2></div><div class="card-b">
          <label class="f">Spend needed per free jar (₹)<input type="number" name="r.perJarAmount" min="1" value="${esc(rw.perJarAmount)}"><span class="h">₹10,000 → 1 jar, ₹20,000 → 2 jars, ₹30,000 → 3 jars…</span></label>
          <label class="f">Reward name<input name="r.jarLabel" value="${esc(rw.jarLabel)}"></label>
          <label class="f">Which orders count<select name="r.spendBasis">
            <option value="since_membership" ${rw.spendBasis === 'since_membership' ? 'selected' : ''}>All orders since they first joined</option>
            <option value="active_period" ${rw.spendBasis === 'active_period' ? 'selected' : ''}>Only orders while membership was active</option>
            <option value="lifetime" ${rw.spendBasis === 'lifetime' ? 'selected' : ''}>All orders ever (from the date above)</option></select></label>
          <label class="check"><input type="checkbox" name="r.excludeMembershipFee" ${rw.excludeMembershipFee ? 'checked' : ''}> Don't count the membership fee itself</label>
          <label class="f">Maximum jars per member<input type="number" name="r.maxJars" min="0" value="${esc(rw.maxJars)}"><span class="h">0 = no limit.</span></label>
        </div></div>
        <div class="card"><div class="card-h"><h2>Birthdays</h2></div><div class="card-b">
          <label class="f">Highlight birthdays this many days ahead<input type="number" name="b.windowDays" min="1" max="60" value="${esc(bd.windowDays)}"></label>
          <label class="f">Customer metafields holding date of birth<input name="b.metafields" value="${esc(bd.metafields)}"><span class="h">namespace.key, comma-separated, checked in order. Shopify's standard one is <code>facts.birth_date</code>.</span></label>
          <label class="f">Order / product form fields holding date of birth<input name="b.attributeKeywords" value="${esc(bd.attributeKeywords)}"><span class="h">If the membership page asks for DOB as a product option, its field name should contain one of these words.</span></label>
          <p class="small muted">You can always type a DOB on a member's page; that one wins.</p>
        </div></div>
        <div><button class="btn primary">Save rules</button></div></form>`;
      $('#rf').onsubmit = async (e) => {
        e.preventDefault();
        const body = { membership: {}, rewards: { excludeMembershipFee: false }, birthday: {} };
        for (const [k, v] of new FormData(e.target).entries()) {
          const [g, key] = k.split('.');
          const grp = { m: 'membership', r: 'rewards', b: 'birthday' }[g];
          body[grp][key] = key === 'excludeMembershipFee' ? true : v;
        }
        try { await save(body, 'Rules saved. Run a sync to apply product/DOB changes.'); } catch (err) { toast(err.message, true); }
      };
    }

    if (tab === 'users') {
      const { users } = await api('/admin/users');
      el.innerHTML = `<div class="card"><div class="card-h"><h2>Team logins</h2><span class="spacer"></span><button class="btn primary" id="addU">Add login</button></div><div class="tbl-wrap"><table>
        <thead><tr><th>Name</th><th>Login ID</th><th>Role</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>${users.map((u) => `<tr>
        <td><b>${esc(u.name)}</b></td><td>${esc(u.username)}</td><td>${u.role === 'admin' ? '<span class="pill green">Admin</span>' : '<span class="pill">Staff</span>'}</td>
        <td>${u.active ? 'Active' : '<span class="pill grey">Disabled</span>'}</td><td class="small">${fmtDate(u.createdAt)}</td>
        <td class="right"><button class="btn sm" data-edit="${esc(u.id)}">Edit</button> ${u.id !== state.user.id ? `<button class="btn sm danger" data-del="${esc(u.id)}">Delete</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
        <div class="card-b small muted">Staff can see members, mark gifts and handle requests. Admins can also change Shopify settings, reward rules and logins.</div></div>`;
      const userForm = (u) => `
        <label class="f">Name<input name="name" value="${esc(u ? u.name : '')}" required></label>
        ${u ? '' : '<label class="f">Login ID<input name="username" required autocomplete="off"></label>'}
        <label class="f">${u ? 'New password (leave empty to keep)' : 'Password'}<input type="password" name="password" ${u ? '' : 'required'} minlength="8" autocomplete="new-password"></label>
        <label class="f">Role<select name="role"><option value="staff" ${u && u.role === 'staff' ? 'selected' : ''}>Staff</option><option value="admin" ${u && u.role === 'admin' ? 'selected' : ''}>Admin</option></select></label>
        ${u ? `<label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Active (can log in)</label>` : ''}`;
      $('#addU').onclick = () => modal('Add login', userForm(null), { onSubmit: async (fd) => { await api('/admin/users', { method: 'POST', body: fd }); toast('Login created'); pageAdmin('users'); } });
      $$('[data-edit]').forEach((b) => (b.onclick = () => {
        const u = users.find((x) => x.id === b.dataset.edit);
        modal('Edit login', userForm(u), { onSubmit: async (fd) => { fd.active = !!fd.active; if (!fd.password) delete fd.password; await api('/admin/users/' + u.id, { method: 'PATCH', body: fd }); toast('Saved'); pageAdmin('users'); } });
      }));
      $$('[data-del]').forEach((b) => (b.onclick = async () => {
        if (!confirm('Delete this login?')) return;
        try { await api('/admin/users/' + b.dataset.del, { method: 'DELETE' }); toast('Deleted'); pageAdmin('users'); } catch (err) { toast(err.message, true); }
      }));
    }

    if (tab === 'sync') {
      const { state: st, log } = await api('/admin/sync');
      el.innerHTML = `<div class="card"><div class="card-h"><h2>Sync history</h2><span class="spacer"></span><button class="btn ghee" id="syncBtn2">Sync now</button></div>
        <div class="card-b" id="syncStatus"></div><div class="tbl-wrap"><table><thead><tr><th>Finished</th><th>Result</th><th class="right">Orders read</th><th class="right">Members</th><th>Details</th></tr></thead>
        <tbody>${log.map((l) => `<tr><td>${fmtDT(l.finishedAt)}</td><td>${l.ok ? '<span class="pill green">OK</span>' : '<span class="pill rose">Failed</span>'}</td><td class="right num">${l.orders}</td><td class="right num">${l.members}</td><td class="small">${esc(l.error || '')}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">No syncs yet.</td></tr>'}</tbody></table></div></div>`;
      $('#syncBtn2').onclick = () => startSync($('#syncStatus'));
      if (st.running) watchSync($('#syncStatus'));
    }

    if (tab === 'data') {
      el.innerHTML = `<div class="card"><div class="card-h"><h2>Demo data</h2></div><div class="card-b">
        <p>Load 36 sample members (with orders, birthdays this week and ghee milestones) to try the portal before Shopify is connected. The first real sync removes them.</p>
        <div class="row"><button class="btn primary" id="loadDemo">Load demo members</button><button class="btn danger" id="clearDemo">Remove demo members</button></div></div></div>`;
      $('#loadDemo').onclick = async () => { const r = await api('/admin/demo', { method: 'POST' }); invalidate(); toast(`${r.count} demo members loaded`); location.hash = '#/dashboard'; };
      $('#clearDemo').onclick = async () => { const r = await api('/admin/demo', { method: 'DELETE' }); invalidate(); toast(`${r.removed} demo members removed`); };
    }
  }

  async function startSync(out) {
    try {
      await api('/admin/sync', { method: 'POST' });
      watchSync(out);
    } catch (e) { out.innerHTML = `<span class="pill rose">Failed</span> ${esc(e.message)}`; }
  }
  async function watchSync(out) {
    const tick = async () => {
      const { state: st } = await api('/admin/sync');
      if (st.running) {
        out.innerHTML = `<span class="pill ghee">Syncing</span> ${esc(st.phase)} · ${st.orders} orders read…`;
        setTimeout(tick, 2000);
      } else if (st.error) out.innerHTML = `<span class="pill rose">Sync failed</span> ${esc(st.error)}`;
      else if (st.finishedAt) { out.innerHTML = `<span class="pill green">Done</span> ${st.members} members from ${st.orders} orders.`; invalidate(); }
    };
    tick();
  }

  // ---------- router ----------
  async function route() {
    if (!state.user) {
      try { state.user = (await api('/auth/me')).user; } catch (e) { return renderLogin(); }
    }
    const [path, query] = (location.hash.replace(/^#/, '') || '/dashboard').split('?');
    const params = new URLSearchParams(query || '');
    const parts = path.split('/').filter(Boolean);
    $('#modal').hidden = true;
    window.scrollTo(0, 0);
    try {
      switch (parts[0]) {
        case 'members': return parts[1] ? await pageMember(decodeURIComponent(parts[1])) : await pageMembers(params);
        case 'birthdays': return await pageBirthdays();
        case 'ghee': return await pageGhee();
        case 'requests': return await pageRequests(parts[1]);
        case 'admin': return await pageAdmin(parts[1]);
        default: return await pageDashboard();
      }
    } catch (e) {
      if (state.user) { const m = $('#main'); if (m) m.innerHTML = `<div class="notice warn">${esc(e.message)}</div>`; }
    }
  }

  window.addEventListener('hashchange', route);
  route();
})();
