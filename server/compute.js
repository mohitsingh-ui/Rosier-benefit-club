// Derived member data: membership status, spend, ghee jars, birthdays.
const DAY = 86400000;
const TZ = process.env.PORTAL_TIMEZONE || 'Asia/Kolkata';

function todayStr() {
  return new Date().toLocaleDateString('en-CA', { timeZone: TZ }); // YYYY-MM-DD
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function mk(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1900 && y <= 2100)) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

// Accepts YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY (Indian order), "12 March 1990", "March 12, 1990".
function parseDob(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return mk(m[1], m[2], m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += y > 30 ? 1900 : 2000;
    return mk(y, m[2], m[1]);
  }
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*,?\s+(\d{4})$/i);
  if (m && MONTHS[m[2].toLowerCase()]) return mk(m[3], MONTHS[m[2].toLowerCase()], m[1]);
  m = s.match(/^([a-z]{3})[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i);
  if (m && MONTHS[m[1].toLowerCase()]) return mk(m[3], MONTHS[m[1].toLowerCase()], m[2]);
  return null;
}

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const iso = (t) => new Date(t).toISOString().slice(0, 10);

function birthdayInfo(dob, today) {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const occ = (year) => Date.UTC(year, m - 1, m === 2 && d === 29 && !isLeap(year) ? 28 : d);
  const t = Date.UTC(ty, tm - 1, td);
  let next = occ(ty);
  if (next < t) next = occ(ty + 1);
  const last = occ(ty) <= t ? occ(ty) : occ(ty - 1);
  const nextYear = new Date(next).getUTCFullYear();
  return {
    nextDate: iso(next),
    daysUntil: Math.round((next - t) / DAY),
    daysSince: Math.round((t - last) / DAY),
    cycleYear: nextYear,
    lastYear: new Date(last).getUTCFullYear(),
    turning: y > 1900 ? nextYear - y : null,
    month: m,
    day: d,
  };
}

function addMonths(dateStr, months) {
  const d = new Date(dateStr);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

function planMonths(text) {
  const s = String(text || '').toLowerCase();
  let m = s.match(/(\d+)\s*(months?|mon|mo|m\b)/);
  if (m) return Number(m[1]);
  m = s.match(/(\d+)\s*(years?|yr)/);
  if (m) return Number(m[1]) * 12;
  if (/annual|yearly|1 year/.test(s)) return 12;
  if (/half[- ]?year/.test(s)) return 6;
  if (/quarter/.test(s)) return 3;
  return null;
}

const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);

function computeMember(member, meta, gifts, requests, settings, today) {
  today = today || todayStr();
  meta = meta || {};
  gifts = gifts || [];
  requests = requests || [];
  const rw = settings.rewards;

  // Memberships (one entry per membership line item purchased)
  const memberships = (member.memberships || [])
    .map((ms) => {
      const months = ms.months || planMonths(ms.variantTitle) || planMonths(ms.productTitle);
      const start = ms.date.slice(0, 10);
      return { ...ms, months, start, expiry: months ? addMonths(start, months) : null };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const latest = memberships.slice().sort((a, b) => (b.expiry || b.start).localeCompare(a.expiry || a.start))[0] || null;
  let status = 'unknown';
  if (latest && latest.expiry) {
    if (latest.expiry < today) status = 'expired';
    else {
      const daysLeft = Math.round((Date.parse(latest.expiry) - Date.parse(today)) / DAY);
      status = daysLeft <= 15 ? 'expiring' : 'active';
    }
  }

  // Orders & spend
  const orders = (member.orders || []).slice().sort((a, b) => b.date.localeCompare(a.date));
  const valid = orders.filter((o) => !o.cancelled);
  const memFee = (o) => sum((o.items || []).filter((i) => i.isMembership), (i) => i.amount);
  const net = (o) => Math.max(0, (Number(o.total) || 0) - (rw.excludeMembershipFee ? memFee(o) : 0));
  const firstStart = memberships[0] ? memberships[0].date : null;

  let eligibleOrders = valid;
  if (rw.spendBasis === 'since_membership' && firstStart) {
    eligibleOrders = valid.filter((o) => o.date >= firstStart);
  } else if (rw.spendBasis === 'active_period') {
    eligibleOrders = valid.filter((o) => {
      const d = o.date.slice(0, 10);
      return memberships.some((ms) => d >= ms.start && (!ms.expiry || d <= ms.expiry));
    });
  }
  const totalSpent = sum(valid, (o) => o.total);
  const eligibleSpend = Math.round(sum(eligibleOrders, net) * 100) / 100;

  // Ghee jars
  const per = Number(rw.perJarAmount) || 10000;
  let earned = Math.floor(eligibleSpend / per);
  if (Number(rw.maxJars) > 0) earned = Math.min(earned, Number(rw.maxJars));
  const gheeGifts = gifts.filter((g) => g.type === 'ghee');
  const given = sum(gheeGifts, (g) => g.quantity || 1);
  const pending = Math.max(0, earned - given);
  const nextAt = (earned + 1) * per;
  const progress = Math.min(100, Math.round(((eligibleSpend - earned * per) / per) * 100));

  // Birthday
  const dob = meta.dob || member.dob || null;
  const dobSource = meta.dob ? 'manual' : member.dobSource || null;
  const b = birthdayInfo(dob, today);
  let birthday = null;
  if (b) {
    const window = Number(settings.birthday.windowDays) || 7;
    const bGifts = gifts.filter((g) => g.type === 'birthday');
    const givenUpcoming = bGifts.find((g) => Number(g.year) === b.cycleYear) || null;
    const givenLast = bGifts.find((g) => Number(g.year) === b.lastYear) || null;
    let state = 'later';
    if (b.daysUntil === 0) state = givenUpcoming ? 'given' : 'today';
    else if (b.daysUntil <= window) state = givenUpcoming ? 'given' : 'upcoming';
    else if (b.daysSince > 0 && b.daysSince <= window && !givenLast) state = 'missed';
    else if (b.daysSince > 0 && b.daysSince <= window && givenLast) state = 'given_recent';
    birthday = { ...b, state, giftYear: state === 'missed' ? b.lastYear : b.cycleYear, givenUpcoming, givenLast };
  }

  const openRequests = requests.filter((r) => r.status !== 'resolved' && r.status !== 'closed').length;
  const mainProduct = latest || memberships[memberships.length - 1] || null;

  return {
    id: member.id,
    customerGid: member.customerGid,
    name: member.name || 'Unnamed customer',
    email: meta.email || member.email || '',
    phone: meta.phone || member.phone || '',
    city: member.city || '',
    tags: member.tags || [],
    demo: !!member.demo,
    shopifyOrdersCount: member.shopifyOrdersCount,
    shopifyAmountSpent: member.shopifyAmountSpent,
    notes: meta.notes || '',
    plan: latest ? latest.variantTitle || latest.productTitle : '',
    planMonths: latest ? latest.months : null,
    status,
    membershipStart: firstStart ? firstStart.slice(0, 10) : null,
    currentStart: latest ? latest.start : null,
    expiry: latest ? latest.expiry : null,
    membershipCount: memberships.length,
    membershipProductId: mainProduct ? mainProduct.productId : '',
    membershipProductTitle: mainProduct ? mainProduct.productTitle : '',
    memberships,
    dob,
    dobSource,
    birthday,
    orderCount: valid.length,
    cancelledCount: orders.length - valid.length,
    totalSpent: Math.round(totalSpent * 100) / 100,
    eligibleSpend,
    eligibleOrderCount: eligibleOrders.length,
    lastOrderDate: orders[0] ? orders[0].date : null,
    ghee: { perJar: per, earned, given, pending, nextAt, toNext: Math.max(0, nextAt - eligibleSpend), progress },
    openRequests,
    orders,
    gifts: gifts.slice().sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    syncedAt: member.syncedAt,
  };
}

function slim(c) {
  const { orders, memberships, gifts, ...rest } = c;
  return rest;
}

module.exports = { computeMember, slim, parseDob, todayStr, birthdayInfo, planMonths, addMonths };
