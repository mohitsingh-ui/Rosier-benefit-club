// Tiny document store. Uses PostgreSQL when DATABASE_URL is set (production),
// otherwise a local JSON file (handy for trying the portal on your laptop).
const fs = require('fs');
const path = require('path');

let mode = null;
let pool = null;
let filePath = null;
let mem = {};
let writeTimer = null;
// Own table name, so the portal can share a database with another app safely.
const T = /^[a-z_][a-z0-9_]{0,62}$/.test(process.env.DB_TABLE || '') ? process.env.DB_TABLE : 'docs';

async function init() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    const url = process.env.DATABASE_URL;
    const local = /localhost|127\.0\.0\.1/.test(url);
    const sslOff = process.env.DATABASE_SSL === 'false' || local;
    pool = new Pool({ connectionString: url, ssl: sslOff ? false : { rejectUnauthorized: false }, max: 5 });
    await pool.query(`CREATE TABLE IF NOT EXISTS ${T} (
      collection TEXT NOT NULL,
      id TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (collection, id)
    )`);
    mode = 'pg';
  } else {
    filePath = process.env.DATA_FILE || path.join(__dirname, '..', 'data', 'db.json');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (fs.existsSync(filePath)) mem = JSON.parse(fs.readFileSync(filePath, 'utf8') || '{}');
    mode = 'file';
  }
  return mode;
}

function flush() {
  clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(mem));
    fs.renameSync(tmp, filePath);
  }, 50);
}

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

async function get(collection, id) {
  if (mode === 'pg') {
    const r = await pool.query(`SELECT data FROM ${T} WHERE collection=$1 AND id=$2`, [collection, String(id)]);
    return r.rows[0] ? r.rows[0].data : null;
  }
  return clone((mem[collection] || {})[id]) || null;
}

async function list(collection) {
  if (mode === 'pg') {
    const r = await pool.query(`SELECT data FROM ${T} WHERE collection=$1`, [collection]);
    return r.rows.map((x) => x.data);
  }
  return Object.values(mem[collection] || {}).map(clone);
}

async function put(collection, id, data) {
  if (mode === 'pg') {
    await pool.query(
      `INSERT INTO ${T} (collection, id, data, updated_at) VALUES ($1,$2,$3,now())
       ON CONFLICT (collection, id) DO UPDATE SET data=EXCLUDED.data, updated_at=now()`,
      [collection, String(id), data]
    );
    return data;
  }
  mem[collection] = mem[collection] || {};
  mem[collection][id] = clone(data);
  flush();
  return data;
}

async function putMany(collection, items, idKey = 'id') {
  if (mode === 'pg') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const it of items) {
        await client.query(
          `INSERT INTO ${T} (collection, id, data, updated_at) VALUES ($1,$2,$3,now())
           ON CONFLICT (collection, id) DO UPDATE SET data=EXCLUDED.data, updated_at=now()`,
          [collection, String(it[idKey]), it]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
    return;
  }
  mem[collection] = mem[collection] || {};
  for (const it of items) mem[collection][it[idKey]] = clone(it);
  flush();
}

async function del(collection, id) {
  if (mode === 'pg') {
    await pool.query(`DELETE FROM ${T} WHERE collection=$1 AND id=$2`, [collection, String(id)]);
    return;
  }
  if (mem[collection]) delete mem[collection][id];
  flush();
}

async function delWhere(collection, predicate) {
  const all = await list(collection);
  const ids = all.filter(predicate).map((d) => d.id);
  for (const id of ids) await del(collection, id);
  return ids.length;
}

module.exports = { init, get, list, put, putMany, del, delWhere, mode: () => mode };
