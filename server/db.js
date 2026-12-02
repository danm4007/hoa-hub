const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
const config = require('./config');

const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true,
  multipleStatements: false,
  charset: 'utf8mb4',
  timezone: 'Z',
});
// All DATETIME values are stored in UTC.
pool.pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));

async function q(sql, params) {
  const [rows] = await pool.query(sql, params);
  return rows;
}
async function one(sql, params) {
  const rows = await q(sql, params);
  return rows[0] || null;
}
async function tx(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const res = await fn({
      q: async (sql, params) => (await conn.query(sql, params))[0],
      one: async (sql, params) => ((await conn.query(sql, params))[0] || [])[0] || null,
    });
    await conn.commit();
    return res;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

// Splits a .sql file into statements (no stored procedures, so ';' at line end is safe).
function statements(sql) {
  return sql
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);
}

// Applies core migrations, then each module's migrations, once each, in order.
async function migrate(modules) {
  await q(`CREATE TABLE IF NOT EXISTS schema_migrations (
    id VARCHAR(150) PRIMARY KEY, applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
  const done = new Set((await q('SELECT id FROM schema_migrations')).map((r) => r.id));
  const sources = [{ key: 'core', dir: path.join(__dirname, 'migrations') }];
  for (const m of modules) {
    const dir = path.join(__dirname, 'modules', m.key, 'migrations');
    if (fs.existsSync(dir)) sources.push({ key: m.key, dir });
  }
  const applied = [];
  for (const src of sources) {
    const files = fs.readdirSync(src.dir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      const id = `${src.key}/${f}`;
      if (done.has(id)) continue;
      for (const st of statements(fs.readFileSync(path.join(src.dir, f), 'utf8'))) await q(st);
      await q('INSERT INTO schema_migrations (id) VALUES (?)', [id]);
      applied.push(id);
    }
  }
  return applied;
}

module.exports = { pool, q, one, tx, migrate };
