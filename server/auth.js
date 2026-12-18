const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('./db');
const { appSecret } = require('./secrets');

const COOKIE = 'rp_session';
const attempts = new Map(); // ip -> { n, until }

function publicUser(u) {
  return { id: u.id, username: u.username, name: u.name, role: u.role, active: u.active !== false, createdAt: u.createdAt };
}

async function ensureAdmin() {
  const users = await db.list('users');
  if (users.length) return;
  const username = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    password = crypto.randomBytes(9).toString('base64url');
    console.log('\n==============================================');
    console.log(' First admin created');
    console.log(`   Login ID: ${username}`);
    console.log(`   Password: ${password}`);
    console.log(' Change it after logging in (top-right menu).');
    console.log('==============================================\n');
  }
  const u = {
    id: crypto.randomUUID(),
    username,
    name: 'Administrator',
    role: 'admin',
    active: true,
    passwordHash: await bcrypt.hash(password, 10),
    createdAt: new Date().toISOString(),
  };
  await db.put('users', u.id, u);
}

async function login(req, res) {
  const ip = req.ip;
  const a = attempts.get(ip);
  if (a && a.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  const password = String((req.body && req.body.password) || '');
  const users = await db.list('users');
  const u = users.find((x) => x.username === username && x.active !== false);
  const ok = u && (await bcrypt.compare(password, u.passwordHash));
  if (!ok) {
    const n = (a ? a.n : 0) + 1;
    attempts.set(ip, { n, until: n >= 8 ? Date.now() + 10 * 60000 : 0 });
    return res.status(401).json({ error: 'Wrong login ID or password.' });
  }
  attempts.delete(ip);
  const token = jwt.sign({ sub: u.id, role: u.role }, appSecret, { expiresIn: '12h' });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 12 * 3600 * 1000,
  });
  res.json({ user: publicUser(u) });
}

function logout(req, res) {
  res.clearCookie(COOKIE);
  res.json({ ok: true });
}

async function requireAuth(req, res, next) {
  try {
    const token = req.cookies[COOKIE];
    if (!token) return res.status(401).json({ error: 'Please log in.' });
    const p = jwt.verify(token, appSecret);
    const u = await db.get('users', p.sub);
    if (!u || u.active === false) return res.status(401).json({ error: 'Account disabled.' });
    req.user = u;
    next();
  } catch (e) {
    res.status(401).json({ error: 'Session expired. Please log in again.' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Admins only.' });
  next();
}

module.exports = { ensureAdmin, login, logout, requireAuth, requireAdmin, publicUser, bcrypt };
