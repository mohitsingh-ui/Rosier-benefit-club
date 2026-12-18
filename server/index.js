const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cookieParser = require('cookie-parser');
const db = require('./db');
const auth = require('./auth');
const { encrypt } = require('./secrets');
const shopify = require('./shopify');
const { computeMember, slim, parseDob, todayStr } = require('./compute');
const { makeDemo } = require('./demo');

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use((req, res, next) => {
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// ---------- settings ----------
const DEFAULT_SETTINGS = {
  shopify: { shopDomain: '', authMode: 'client_credentials', clientId: '', clientSecretEnc: '', accessTokenEnc: '', apiVersion: '2025-10' },
  membership: { productIds: '', productHandle: 'rosier-club-membership', titleKeyword: 'club membership', ordersSince: '2024-01-01' },
  rewards: { perJarAmount: 10000, jarLabel: '1L Gir Cow A2 Ghee', spendBasis: 'since_membership', excludeMembershipFee: true, maxJars: 0 },
  birthday: { windowDays: 7, metafields: 'facts.birth_date, custom.date_of_birth, custom.dob, custom.birthday', attributeKeywords: 'birth, dob, bday' },
  sync: { intervalMinutes: 360 },
};

async function getSettings() {
  const s = (await db.get('settings', 'main')) || {};
  const out = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) out[k] = { ...DEFAULT_SETTINGS[k], ...(s[k] || {}) };
  return out;
}

function maskSettings(s) {
  const c = JSON.parse(JSON.stringify(s));
  c.shopify.hasClientSecret = !!s.shopify.clientSecretEnc || !!process.env.SHOPIFY_CLIENT_SECRET;
  c.shopify.hasAccessToken = !!s.shopify.accessTokenEnc || !!process.env.SHOPIFY_ACCESS_TOKEN;
  delete c.shopify.clientSecretEnc;
  delete c.shopify.accessTokenEnc;
  if (!c.shopify.shopDomain && process.env.SHOPIFY_SHOP_DOMAIN) c.shopify.shopDomain = process.env.SHOPIFY_SHOP_DOMAIN;
  if (!c.shopify.clientId && process.env.SHOPIFY_CLIENT_ID) c.shopify.clientId = process.env.SHOPIFY_CLIENT_ID;
  return c;
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const str = (v, max = 2000) => String(v == null ? '' : v).slice(0, max).trim();
const groupBy = (arr, k) => arr.reduce((m, x) => ((m[x[k]] = m[x[k]] || []).push(x), m), {});

async function loadAll() {
  const [settings, members, metas, gifts, requests] = await Promise.all([
    getSettings(), db.list('members'), db.list('membermeta'), db.list('gifts'), db.list('requests'),
  ]);
  const metaBy = Object.fromEntries(metas.map((m) => [m.id, m]));
  const giftsBy = groupBy(gifts, 'memberId');
  const reqBy = groupBy(requests, 'memberId');
  const today = todayStr();
  const computed = members.map((m) => computeMember(m, metaBy[m.id], giftsBy[m.id], reqBy[m.id], settings, today));
  return { settings, computed, gifts, requests, today };
}

// ---------- auth ----------
app.post('/api/auth/login', wrap(auth.login));
app.post('/api/auth/logout', auth.logout);
app.get('/api/auth/me', auth.requireAuth, (req, res) => res.json({ user: auth.publicUser(req.user) }));
app.post('/api/auth/change-password', auth.requireAuth, wrap(async (req, res) => {
  const { current, next } = req.body || {};
  if (!(await auth.bcrypt.compare(String(current || ''), req.user.passwordHash))) return res.status(400).json({ error: 'Current password is wrong.' });
  if (String(next || '').length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  req.user.passwordHash = await auth.bcrypt.hash(String(next), 10);
  await db.put('users', req.user.id, req.user);
  res.json({ ok: true });
}));

app.get('/healthz', (req, res) => res.json({ ok: true, db: db.mode() }));

const api = express.Router();
api.use(auth.requireAuth);

// ---------- dashboard ----------
api.get('/dashboard', wrap(async (req, res) => {
  const { settings, computed, requests, today } = await loadAll();
  const plans = {};
  computed.forEach((c) => { const k = c.plan || 'Unknown'; plans[k] = (plans[k] || 0) + 1; });
  const per = settings.rewards.perJarAmount;
  const bdays = computed
    .filter((c) => c.birthday && ['today', 'upcoming', 'missed'].includes(c.birthday.state))
    .sort((a, b) => a.birthday.daysUntil - b.birthday.daysUntil)
    .map(slim);
  const ghee = computed.filter((c) => c.ghee.pending > 0).sort((a, b) => b.ghee.pending - a.ghee.pending).map(slim);
  const lastSync = (await db.list('synclog')).sort((a, b) => b.id.localeCompare(a.id))[0] || null;
  res.json({
    today,
    totals: {
      members: computed.length,
      active: computed.filter((c) => c.status === 'active' || c.status === 'expiring').length,
      expiring: computed.filter((c) => c.status === 'expiring').length,
      expired: computed.filter((c) => c.status === 'expired').length,
      membershipsSold: computed.reduce((a, c) => a + c.membershipCount, 0),
      memberSpend: Math.round(computed.reduce((a, c) => a + c.eligibleSpend, 0)),
      gheePendingJars: computed.reduce((a, c) => a + c.ghee.pending, 0),
      gheeGivenJars: computed.reduce((a, c) => a + c.ghee.given, 0),
      missingDob: computed.filter((c) => !c.dob).length,
      openRequests: requests.filter((r) => !['resolved', 'closed'].includes(r.status)).length,
    },
    milestones: [1, 2, 3].map((n) => ({ amount: per * n, count: computed.filter((c) => c.eligibleSpend >= per * n).length })),
    plans,
    birthdays: bdays.slice(0, 10),
    ghee: ghee.slice(0, 10),
    perJar: per,
    jarLabel: settings.rewards.jarLabel,
    lastSync,
    demo: computed.some((c) => c.demo),
    shopifyConnected: shopify.isConfigured(shopify.shopifyConfig(settings)),
  });
}));

// ---------- members ----------
api.get('/members', wrap(async (req, res) => {
  const { computed, settings, today } = await loadAll();
  res.json({ today, perJar: settings.rewards.perJarAmount, windowDays: settings.birthday.windowDays, members: computed.map(slim) });
}));

api.get('/members/:id', wrap(async (req, res) => {
  const { computed, settings, requests } = await loadAll();
  const m = computed.find((c) => c.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Member not found.' });
  res.json({
    member: m,
    requests: requests.filter((r) => r.memberId === m.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    jarLabel: settings.rewards.jarLabel,
    store: settings.shopify.shopDomain || process.env.SHOPIFY_SHOP_DOMAIN || '',
  });
}));

api.put('/members/:id/meta', wrap(async (req, res) => {
  const id = req.params.id;
  if (!(await db.get('members', id))) return res.status(404).json({ error: 'Member not found.' });
  const meta = (await db.get('membermeta', id)) || { id };
  const b = req.body || {};
  if ('dob' in b) {
    if (b.dob) {
      const d = parseDob(b.dob);
      if (!d) return res.status(400).json({ error: 'Date of birth not understood. Use YYYY-MM-DD.' });
      meta.dob = d;
    } else delete meta.dob;
  }
  if ('notes' in b) meta.notes = str(b.notes, 5000);
  if ('phone' in b) meta.phone = str(b.phone, 40);
  if ('email' in b) meta.email = str(b.email, 200);
  meta.updatedBy = req.user.name;
  meta.updatedAt = new Date().toISOString();
  await db.put('membermeta', id, meta);
  res.json({ ok: true });
}));

// ---------- gifts (ghee jars & birthday gifts) ----------
api.post('/members/:id/gifts', wrap(async (req, res) => {
  const id = req.params.id;
  if (!(await db.get('members', id))) return res.status(404).json({ error: 'Member not found.' });
  const b = req.body || {};
  const type = b.type === 'birthday' ? 'birthday' : 'ghee';
  const gift = {
    id: crypto.randomUUID(),
    memberId: id,
    type,
    quantity: type === 'ghee' ? Math.max(1, Math.min(20, parseInt(b.quantity, 10) || 1)) : 1,
    year: type === 'birthday' ? parseInt(b.year, 10) || Number(todayStr().slice(0, 4)) : null,
    orderRef: str(b.orderRef, 100),
    note: str(b.note, 1000),
    by: req.user.name,
    byId: req.user.id,
    createdAt: new Date().toISOString(),
  };
  if (type === 'birthday') {
    const dup = (await db.list('gifts')).find((g) => g.memberId === id && g.type === 'birthday' && g.year === gift.year);
    if (dup) return res.status(409).json({ error: `Birthday gift for ${gift.year} is already marked.` });
  }
  await db.put('gifts', gift.id, gift);
  res.json({ gift });
}));

api.get('/gifts', wrap(async (req, res) => {
  const { computed, gifts } = await loadAll();
  const names = Object.fromEntries(computed.map((c) => [c.id, c.name]));
  res.json({ gifts: gifts.map((g) => ({ ...g, memberName: names[g.memberId] || g.memberId })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
}));

api.delete('/gifts/:id', auth.requireAdmin, wrap(async (req, res) => {
  await db.del('gifts', req.params.id);
  res.json({ ok: true });
}));

// ---------- requests ----------
const REQ_STATUSES = ['open', 'in_progress', 'resolved', 'closed'];
const REQ_TYPES = ['Ghee reward', 'Birthday gift', 'Renewal / extension', 'Cancellation / refund', 'Delivery issue', 'Update details', 'Other'];

api.get('/requests', wrap(async (req, res) => {
  const { computed, requests } = await loadAll();
  const names = Object.fromEntries(computed.map((c) => [c.id, c.name]));
  res.json({ types: REQ_TYPES, requests: requests.map((r) => ({ ...r, memberName: names[r.memberId] || r.memberName || '—' })).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
}));

api.post('/requests', wrap(async (req, res) => {
  const b = req.body || {};
  const memberId = str(b.memberId, 60);
  const member = memberId ? await db.get('members', memberId) : null;
  if (memberId && !member) return res.status(404).json({ error: 'Member not found.' });
  if (!str(b.subject)) return res.status(400).json({ error: 'Subject is required.' });
  const all = await db.list('requests');
  const r = {
    id: crypto.randomUUID(),
    number: all.reduce((a, x) => Math.max(a, x.number || 0), 1000) + 1,
    memberId: memberId || null,
    memberName: member ? member.name : '',
    type: REQ_TYPES.includes(b.type) ? b.type : 'Other',
    subject: str(b.subject, 200),
    description: str(b.description, 5000),
    priority: ['low', 'normal', 'high'].includes(b.priority) ? b.priority : 'normal',
    status: 'open',
    createdBy: req.user.name,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    comments: [],
  };
  await db.put('requests', r.id, r);
  res.json({ request: r });
}));

api.patch('/requests/:id', wrap(async (req, res) => {
  const r = await db.get('requests', req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  const b = req.body || {};
  if (b.status && REQ_STATUSES.includes(b.status) && b.status !== r.status) {
    r.comments.push({ by: req.user.name, at: new Date().toISOString(), text: `Status changed: ${r.status} → ${b.status}`, system: true });
    r.status = b.status;
  }
  if (b.priority && ['low', 'normal', 'high'].includes(b.priority)) r.priority = b.priority;
  if (b.comment && str(b.comment)) r.comments.push({ by: req.user.name, at: new Date().toISOString(), text: str(b.comment, 3000) });
  r.updatedAt = new Date().toISOString();
  await db.put('requests', r.id, r);
  res.json({ request: r });
}));

api.delete('/requests/:id', auth.requireAdmin, wrap(async (req, res) => {
  await db.del('requests', req.params.id);
  res.json({ ok: true });
}));

// ---------- CSV export ----------
api.get('/export/members.csv', wrap(async (req, res) => {
  const { computed } = await loadAll();
  const cols = [
    ['Customer ID', (c) => c.id], ['Name', (c) => c.name], ['Email', (c) => c.email], ['Phone', (c) => c.phone], ['City', (c) => c.city],
    ['Plan', (c) => c.plan], ['Status', (c) => c.status], ['Member since', (c) => c.membershipStart], ['Expiry', (c) => c.expiry],
    ['Memberships bought', (c) => c.membershipCount], ['Membership product ID', (c) => c.membershipProductId],
    ['Date of birth', (c) => c.dob], ['Next birthday', (c) => c.birthday && c.birthday.nextDate], ['Days to birthday', (c) => c.birthday && c.birthday.daysUntil],
    ['Orders', (c) => c.orderCount], ['Total spent', (c) => c.totalSpent], ['Reward spend', (c) => c.eligibleSpend],
    ['Ghee jars earned', (c) => c.ghee.earned], ['Ghee jars given', (c) => c.ghee.given], ['Ghee jars pending', (c) => c.ghee.pending],
    ['Last order', (c) => c.lastOrderDate && c.lastOrderDate.slice(0, 10)], ['Open requests', (c) => c.openRequests],
  ];
  const esc = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s) && !/^\+?[\d\s()-]+$/.test(s)) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = [cols.map((c) => c[0]).join(','), ...computed.map((m) => cols.map((c) => esc(c[1](m))).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="rosier-members-${todayStr()}.csv"`);
  res.send('\ufeff' + csv);
}));

// ---------- admin ----------
const admin = express.Router();
admin.use(auth.requireAdmin);

admin.get('/settings', wrap(async (req, res) => {
  const s = await getSettings();
  res.json({ settings: maskSettings(s), sync: shopify.getState(), dbMode: db.mode() });
}));

admin.put('/settings', wrap(async (req, res) => {
  const s = await getSettings();
  const b = req.body || {};
  if (b.shopify) {
    const x = b.shopify;
    if ('shopDomain' in x) {
      const d = shopify.normShop(x.shopDomain);
      if (d && !d.endsWith('.myshopify.com')) return res.status(400).json({ error: `Use your store's .myshopify.com address, not ${d}. Find it in Shopify admin → Settings → Domains.` });
      s.shopify.shopDomain = d;
    }
    if ('authMode' in x) s.shopify.authMode = x.authMode === 'token' ? 'token' : 'client_credentials';
    if ('clientId' in x) s.shopify.clientId = str(x.clientId, 200);
    if ('apiVersion' in x && /^\d{4}-\d{2}$/.test(x.apiVersion)) s.shopify.apiVersion = x.apiVersion;
    if (x.clientSecret) s.shopify.clientSecretEnc = encrypt(str(x.clientSecret, 500));
    if (x.accessToken) s.shopify.accessTokenEnc = encrypt(str(x.accessToken, 500));
    if (x.clearSecrets) { s.shopify.clientSecretEnc = ''; s.shopify.accessTokenEnc = ''; }
  }
  if (b.membership) {
    const x = b.membership;
    for (const k of ['productIds', 'productHandle', 'titleKeyword', 'ordersSince']) if (k in x) s.membership[k] = str(x[k], 1000);
  }
  if (b.rewards) {
    const x = b.rewards;
    if ('perJarAmount' in x) s.rewards.perJarAmount = Math.max(1, Number(x.perJarAmount) || 10000);
    if ('jarLabel' in x) s.rewards.jarLabel = str(x.jarLabel, 100);
    if ('spendBasis' in x && ['since_membership', 'active_period', 'lifetime'].includes(x.spendBasis)) s.rewards.spendBasis = x.spendBasis;
    if ('excludeMembershipFee' in x) s.rewards.excludeMembershipFee = !!x.excludeMembershipFee;
    if ('maxJars' in x) s.rewards.maxJars = Math.max(0, parseInt(x.maxJars, 10) || 0);
  }
  if (b.birthday) {
    const x = b.birthday;
    if ('windowDays' in x) s.birthday.windowDays = Math.max(1, Math.min(60, parseInt(x.windowDays, 10) || 7));
    if ('metafields' in x) s.birthday.metafields = str(x.metafields, 500);
    if ('attributeKeywords' in x) s.birthday.attributeKeywords = str(x.attributeKeywords, 200);
  }
  if (b.sync && 'intervalMinutes' in b.sync) s.sync.intervalMinutes = Math.max(0, parseInt(b.sync.intervalMinutes, 10) || 0);
  await db.put('settings', 'main', s);
  res.json({ settings: maskSettings(s) });
}));

admin.post('/shopify/test', wrap(async (req, res) => {
  try {
    const shop = await shopify.testConnection(await getSettings());
    res.json({ ok: true, shop });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}));

admin.post('/sync', wrap(async (req, res) => {
  const s = await getSettings();
  if (shopify.getState().running) return res.status(409).json({ error: 'A sync is already running.' });
  shopify.runSync(db, s).catch((e) => console.error('[sync]', e.message));
  res.json({ started: true });
}));

admin.get('/sync', wrap(async (req, res) => {
  const log = (await db.list('synclog')).sort((a, b) => b.id.localeCompare(a.id)).slice(0, 20);
  res.json({ state: shopify.getState(), log });
}));

admin.post('/demo', wrap(async (req, res) => {
  const members = makeDemo(todayStr());
  await db.putMany('members', members);
  res.json({ ok: true, count: members.length });
}));

admin.delete('/demo', wrap(async (req, res) => {
  const n = await db.delWhere('members', (m) => m.demo);
  await db.delWhere('gifts', (g) => String(g.memberId).startsWith('demo-'));
  await db.delWhere('requests', (r) => String(r.memberId || '').startsWith('demo-'));
  res.json({ ok: true, removed: n });
}));

admin.get('/users', wrap(async (req, res) => {
  res.json({ users: (await db.list('users')).map(auth.publicUser).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) });
}));

admin.post('/users', wrap(async (req, res) => {
  const b = req.body || {};
  const username = str(b.username, 60).toLowerCase();
  if (!/^[a-z0-9._@-]{3,60}$/.test(username)) return res.status(400).json({ error: 'Login ID: 3+ characters, letters, numbers, . _ - @ only.' });
  if (String(b.password || '').length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  const users = await db.list('users');
  if (users.some((u) => u.username === username)) return res.status(409).json({ error: 'That login ID is taken.' });
  const u = {
    id: crypto.randomUUID(), username, name: str(b.name, 100) || username,
    role: b.role === 'admin' ? 'admin' : 'staff', active: true,
    passwordHash: await auth.bcrypt.hash(String(b.password), 10), createdAt: new Date().toISOString(),
  };
  await db.put('users', u.id, u);
  res.json({ user: auth.publicUser(u) });
}));

admin.patch('/users/:id', wrap(async (req, res) => {
  const u = await db.get('users', req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found.' });
  const b = req.body || {};
  const admins = (await db.list('users')).filter((x) => x.role === 'admin' && x.active !== false);
  const removingLastAdmin = u.role === 'admin' && admins.length <= 1 && ((b.role && b.role !== 'admin') || b.active === false);
  if (removingLastAdmin) return res.status(400).json({ error: 'Keep at least one active admin.' });
  if (b.name) u.name = str(b.name, 100);
  if (b.role) u.role = b.role === 'admin' ? 'admin' : 'staff';
  if ('active' in b) u.active = !!b.active;
  if (b.password) {
    if (String(b.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    u.passwordHash = await auth.bcrypt.hash(String(b.password), 10);
  }
  await db.put('users', u.id, u);
  res.json({ user: auth.publicUser(u) });
}));

admin.delete('/users/:id', wrap(async (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: "You can't delete yourself." });
  const u = await db.get('users', req.params.id);
  if (u && u.role === 'admin') {
    const admins = (await db.list('users')).filter((x) => x.role === 'admin' && x.active !== false);
    if (admins.length <= 1) return res.status(400).json({ error: 'Keep at least one active admin.' });
  }
  await db.del('users', req.params.id);
  res.json({ ok: true });
}));

api.use('/admin', admin);
app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ---------- static SPA ----------
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: '1h' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

// ---------- auto sync ----------
let lastAuto = 0;
setInterval(async () => {
  try {
    const s = await getSettings();
    const mins = Number(s.sync.intervalMinutes) || 0;
    if (!mins || shopify.getState().running) return;
    if (!shopify.isConfigured(shopify.shopifyConfig(s))) return;
    const lastLog = (await db.list('synclog')).sort((a, b) => b.id.localeCompare(a.id))[0];
    const last = Math.max(lastAuto, lastLog ? Date.parse(lastLog.id) : 0);
    if (Date.now() - last >= mins * 60000) {
      lastAuto = Date.now();
      console.log('[sync] automatic sync starting');
      await shopify.runSync(db, s);
      console.log('[sync] done');
    }
  } catch (e) {
    console.error('[sync] automatic sync failed:', e.message);
  }
}, 60 * 1000);

const PORT = process.env.PORT || 3000;
(async () => {
  const mode = await db.init();
  await auth.ensureAdmin();
  app.listen(PORT, () => console.log(`Rosier members portal on http://localhost:${PORT} (storage: ${mode})`));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
