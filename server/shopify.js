// Shopify Admin GraphQL client + membership sync.
const { decrypt } = require('./secrets');
const { parseDob, planMonths } = require('./compute');

const tokenCache = new Map(); // shop -> { token, exp }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normShop(s) {
  s = String(s || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (s && !s.includes('.')) s += '.myshopify.com';
  return s;
}

function shopifyConfig(settings) {
  const s = settings.shopify || {};
  return {
    shop: normShop(s.shopDomain || process.env.SHOPIFY_SHOP_DOMAIN),
    authMode: s.authMode || (process.env.SHOPIFY_ACCESS_TOKEN ? 'token' : 'client_credentials'),
    accessToken: decrypt(s.accessTokenEnc) || process.env.SHOPIFY_ACCESS_TOKEN || '',
    clientId: s.clientId || process.env.SHOPIFY_CLIENT_ID || '',
    clientSecret: decrypt(s.clientSecretEnc) || process.env.SHOPIFY_CLIENT_SECRET || '',
    apiVersion: s.apiVersion || process.env.SHOPIFY_API_VERSION || '2025-10',
  };
}

function isConfigured(cfg) {
  if (!cfg.shop) return false;
  return cfg.authMode === 'token' ? !!cfg.accessToken : !!(cfg.clientId && cfg.clientSecret);
}

async function safeFetch(url, opts, shop) {
  try {
    return await fetch(url, opts);
  } catch (e) {
    throw new Error(`Could not reach ${shop}. Check the store domain (it should end in .myshopify.com). (${e.cause ? e.cause.code || e.message : e.message})`);
  }
}

async function getToken(cfg) {
  if (cfg.authMode === 'token') {
    if (!cfg.accessToken) throw new Error('No Admin API access token saved.');
    return cfg.accessToken;
  }
  const key = cfg.shop + '|' + cfg.clientId;
  const hit = tokenCache.get(key);
  if (hit && hit.exp > Date.now() + 60000) return hit.token;
  const res = await safeFetch(`https://${cfg.shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: cfg.clientId, client_secret: cfg.clientSecret }),
  }, cfg.shop);
  const text = await res.text();
  let j = {};
  try { j = JSON.parse(text); } catch (e) { /* not json */ }
  if (!res.ok || !j.access_token) {
    throw new Error(`Shopify token request failed (${res.status}): ${j.error_description || j.error || text.slice(0, 200)}`);
  }
  tokenCache.set(key, { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 86399) * 1000 });
  return j.access_token;
}

async function gql(cfg, query, variables = {}, attempt = 0) {
  const token = await getToken(cfg);
  const res = await safeFetch(`https://${cfg.shop}/admin/api/${cfg.apiVersion}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query, variables }),
  }, cfg.shop);
  if (res.status === 429 || res.status >= 500) {
    if (attempt > 6) throw new Error(`Shopify API error ${res.status}`);
    await sleep(1500 * (attempt + 1));
    return gql(cfg, query, variables, attempt + 1);
  }
  if (res.status === 401 || res.status === 403) {
    tokenCache.clear();
    throw new Error(`Shopify rejected the credentials (${res.status}). Check the app is installed on the store and has read_orders, read_all_orders, read_customers and read_products scopes.`);
  }
  const j = await res.json();
  if (j.errors && j.errors.length) {
    const throttled = j.errors.some((e) => e.extensions && e.extensions.code === 'THROTTLED');
    if (throttled && attempt < 8) {
      await sleep(2000 * (attempt + 1));
      return gql(cfg, query, variables, attempt + 1);
    }
    throw new Error('Shopify GraphQL: ' + j.errors.map((e) => e.message).join('; '));
  }
  // Respect the leaky bucket
  const t = j.extensions && j.extensions.cost && j.extensions.cost.throttleStatus;
  if (t && t.currentlyAvailable < 400) await sleep(Math.ceil((400 - t.currentlyAvailable) / (t.restoreRate || 50)) * 1000);
  return j.data;
}

async function testConnection(settings) {
  const cfg = shopifyConfig(settings);
  if (!isConfigured(cfg)) throw new Error('Shopify is not configured yet.');
  if (!cfg.shop.endsWith('.myshopify.com')) throw new Error(`Store domain must be the .myshopify.com address (Shopify admin → Settings → Domains), not ${cfg.shop}.`);
  const d = await gql(cfg, '{ shop { name myshopifyDomain currencyCode ianaTimezone } }');
  return d.shop;
}

const numId = (gid) => (gid ? String(gid).split('/').pop() : '');
const toProductGid = (v) => {
  const s = String(v).trim();
  if (!s) return null;
  if (s.startsWith('gid://')) return s;
  const m = s.match(/(\d{5,})/);
  return m ? `gid://shopify/Product/${m[1]}` : null;
};
const safeIdent = (s) => /^[a-zA-Z0-9_-]+$/.test(s);

const ORDERS_Q = `query Orders($cursor: String, $q: String) {
  orders(first: 25, after: $cursor, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id name createdAt cancelledAt
      displayFinancialStatus displayFulfillmentStatus
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      customAttributes { key value }
      customer { id }
      lineItems(first: 30) {
        nodes {
          title variantTitle quantity sku
          product { id }
          discountedTotalSet { shopMoney { amount } }
          customAttributes { key value }
        }
      }
    }
  }
}`;

function customerQuery(metafields, legacy) {
  const mf = metafields.map((m, i) => `mf${i}: metafield(namespace: "${m.ns}", key: "${m.key}") { value }`).join('\n');
  const contact = legacy ? 'email phone' : 'defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber }';
  return `query Customers($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Customer {
        id firstName lastName displayName note tags createdAt
        ${contact}
        numberOfOrders
        amountSpent { amount currencyCode }
        defaultAddress { city province phone }
        ${mf}
      }
    }
  }`;
}

function parseMetafieldList(str) {
  return String(str || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => {
      const i = x.lastIndexOf('.');
      return { ns: x.slice(0, i), key: x.slice(i + 1) };
    })
    .filter((m) => m.ns && m.key && safeIdent(m.ns) && safeIdent(m.key))
    .slice(0, 6);
}

function dobFromAttributes(attrs, keywords) {
  for (const a of attrs || []) {
    const k = String(a.key || '').toLowerCase().replace(/[^a-z]/g, '');
    if (keywords.some((w) => k.includes(w))) {
      const d = parseDob(a.value);
      if (d) return d;
    }
  }
  return null;
}

let state = { running: false, startedAt: null, finishedAt: null, phase: 'idle', pages: 0, orders: 0, members: 0, error: null };
const getState = () => ({ ...state });

async function runSync(db, settings) {
  if (state.running) throw new Error('A sync is already running.');
  const cfg = shopifyConfig(settings);
  if (!isConfigured(cfg)) throw new Error('Connect Shopify in Admin → Shopify connection first.');
  state = { running: true, startedAt: new Date().toISOString(), finishedAt: null, phase: 'Finding membership product', pages: 0, orders: 0, members: 0, error: null };
  const ms = settings.membership;
  const bd = settings.birthday;
  const keywords = String(bd.attributeKeywords || 'birth,dob')
    .split(',').map((x) => x.trim().toLowerCase().replace(/[^a-z]/g, '')).filter(Boolean);

  try {
    // 1. Membership product IDs
    const productIds = new Set(String(ms.productIds || '').split(/[\s,]+/).map(toProductGid).filter(Boolean));
    if (ms.productHandle && /^[a-z0-9-]+$/i.test(ms.productHandle)) {
      const d = await gql(cfg, `{ products(first: 5, query: "handle:${ms.productHandle}") { nodes { id title handle } } }`);
      d.products.nodes.filter((p) => p.handle === ms.productHandle).forEach((p) => productIds.add(p.id));
    }
    const keyword = String(ms.titleKeyword || '').trim().toLowerCase();
    if (!productIds.size && !keyword) throw new Error('No membership product found. Add the product ID or handle in Admin → Membership rules.');
    const isMembershipItem = (li) =>
      (li.product && productIds.has(li.product.id)) || (keyword && String(li.title || '').toLowerCase().includes(keyword));

    // 2. Orders
    state.phase = 'Reading orders';
    const since = /^\d{4}-\d{2}-\d{2}$/.test(ms.ordersSince || '') ? ms.ordersSince : '2023-01-01';
    const byCustomer = new Map();
    const memberIds = new Set();
    const dobHints = new Map();
    let cursor = null;
    do {
      const d = await gql(cfg, ORDERS_Q, { cursor, q: `created_at:>=${since}` });
      const conn = d.orders;
      for (const o of conn.nodes) {
        if (!o.customer) continue;
        const cid = o.customer.id;
        const items = o.lineItems.nodes.map((li) => ({
          title: li.title,
          variant: li.variantTitle || '',
          qty: li.quantity,
          sku: li.sku || '',
          productId: li.product ? numId(li.product.id) : '',
          amount: Number(li.discountedTotalSet.shopMoney.amount) || 0,
          isMembership: isMembershipItem(li),
          attrs: li.customAttributes || [],
        }));
        const order = {
          id: numId(o.id),
          name: o.name,
          date: o.createdAt,
          cancelled: !!o.cancelledAt,
          financialStatus: o.displayFinancialStatus,
          fulfillmentStatus: o.displayFulfillmentStatus,
          total: Number(o.currentTotalPriceSet.shopMoney.amount) || 0,
          currency: o.currentTotalPriceSet.shopMoney.currencyCode,
          items,
        };
        if (!byCustomer.has(cid)) byCustomer.set(cid, []);
        byCustomer.get(cid).push(order);
        if (items.some((i) => i.isMembership) && !order.cancelled) {
          memberIds.add(cid);
          const memLine = items.find((i) => i.isMembership);
          const hint = dobFromAttributes(memLine.attrs, keywords) || dobFromAttributes(o.customAttributes, keywords);
          if (hint) dobHints.set(cid, hint);
        }
        if (!dobHints.has(cid)) {
          const anyHint = dobFromAttributes(o.customAttributes, keywords);
          if (anyHint) dobHints.set(cid, anyHint);
        }
        state.orders++;
      }
      state.pages++;
      cursor = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
    } while (cursor);

    // 3. Customer details for members
    state.phase = 'Reading member profiles';
    const metafields = parseMetafieldList(bd.metafields);
    const ids = [...memberIds];
    const customers = new Map();
    let legacy = false;
    for (let i = 0; i < ids.length; i += 50) {
      const batch = ids.slice(i, i + 50);
      let d;
      try {
        d = await gql(cfg, customerQuery(metafields, legacy), { ids: batch });
      } catch (e) {
        if (!legacy && /defaultEmailAddress|defaultPhoneNumber/.test(e.message)) {
          legacy = true;
          d = await gql(cfg, customerQuery(metafields, legacy), { ids: batch });
        } else throw e;
      }
      for (const c of d.nodes) if (c) customers.set(c.id, c);
    }

    // 4. Build member documents
    state.phase = 'Saving';
    const now = new Date().toISOString();
    const docs = ids.map((cid) => {
      const c = customers.get(cid) || {};
      const orders = (byCustomer.get(cid) || []).map((o) => ({
        ...o,
        items: o.items.map(({ attrs, ...rest }) => rest),
      }));
      const memberships = [];
      for (const o of byCustomer.get(cid) || []) {
        if (o.cancelled) continue;
        for (const it of o.items.filter((x) => x.isMembership)) {
          for (let q = 0; q < Math.max(1, it.qty); q++) {
            memberships.push({
              orderId: o.id,
              orderName: o.name,
              date: o.date,
              productId: it.productId,
              productTitle: it.title,
              variantTitle: it.variant,
              months: planMonths(it.variant) || planMonths(it.title),
              amount: it.amount / Math.max(1, it.qty),
            });
          }
        }
      }
      let dob = null;
      let dobSource = null;
      metafields.forEach((m, idx) => {
        const v = c['mf' + idx] && c['mf' + idx].value;
        if (!dob && v && parseDob(v)) { dob = parseDob(v); dobSource = `metafield ${m.ns}.${m.key}`; }
      });
      if (!dob && dobHints.get(cid)) { dob = dobHints.get(cid); dobSource = 'order form'; }
      if (!dob && c.note) {
        const m = c.note.match(/(?:dob|birth(?:day|date)?)[^0-9a-z]*([0-9a-z ,/.-]{6,20})/i);
        if (m && parseDob(m[1].trim())) { dob = parseDob(m[1].trim()); dobSource = 'customer note'; }
      }
      const email = c.defaultEmailAddress ? c.defaultEmailAddress.emailAddress : c.email;
      const phone = (c.defaultPhoneNumber ? c.defaultPhoneNumber.phoneNumber : c.phone) || (c.defaultAddress && c.defaultAddress.phone) || '';
      return {
        id: numId(cid),
        customerGid: cid,
        name: c.displayName || [c.firstName, c.lastName].filter(Boolean).join(' ') || email || 'Customer ' + numId(cid),
        email: email || '',
        phone,
        city: c.defaultAddress ? [c.defaultAddress.city, c.defaultAddress.province].filter(Boolean).join(', ') : '',
        tags: c.tags || [],
        shopifyOrdersCount: c.numberOfOrders != null ? Number(c.numberOfOrders) : null,
        shopifyAmountSpent: c.amountSpent ? Number(c.amountSpent.amount) : null,
        customerSince: c.createdAt || null,
        dob,
        dobSource,
        memberships,
        orders,
        syncedAt: now,
      };
    });
    await db.delWhere('members', (m) => m.demo);
    await db.putMany('members', docs);
    state.members = docs.length;
    state.phase = 'Done';
    state.finishedAt = new Date().toISOString();
    await db.put('synclog', state.finishedAt, { id: state.finishedAt, ok: true, ...state, running: false });
    return getState();
  } catch (e) {
    state.error = e.message;
    state.phase = 'Failed';
    state.finishedAt = new Date().toISOString();
    await db.put('synclog', state.finishedAt, { id: state.finishedAt, ok: false, ...state, running: false });
    throw e;
  } finally {
    state.running = false;
  }
}

module.exports = { shopifyConfig, isConfigured, testConnection, runSync, getState, normShop };
