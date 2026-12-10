// One-time copy of the whole database from another database on the same server, used when the app moves to a
// new website with its own database. It runs at start only when SOURCE_DB_NAME is set AND this app's database
// is still empty, so it can never overwrite data. Remove the SOURCE_DB_* settings once the copy is done.
const mysql = require('mysql2/promise');
const config = require('./config');

module.exports = async function copyFromSource() {
  const env = process.env;
  if (!env.SOURCE_DB_NAME) return;
  const target = await mysql.createConnection({ ...config.db, dateStrings: true, charset: 'utf8mb4', timezone: 'Z' });
  try {
    const [existing] = await target.query('SHOW TABLES');
    if (existing.length) { console.log(`copy-db: skipped, ${config.db.database} already has ${existing.length} tables.`); return; }
    const source = await mysql.createConnection({
      host: config.db.host, port: config.db.port, user: env.SOURCE_DB_USER, password: env.SOURCE_DB_PASSWORD,
      database: env.SOURCE_DB_NAME, dateStrings: true, charset: 'utf8mb4', timezone: 'Z',
    });
    try {
      for (const c of [source, target]) await c.query("SET time_zone = '+00:00'");
      await target.query('SET FOREIGN_KEY_CHECKS=0');
      const [tables] = await source.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
      let rowsCopied = 0;
      for (const t of tables) {
        const name = Object.values(t)[0];
        const [[ddl]] = await source.query('SHOW CREATE TABLE ??', [name]);
        await target.query(ddl['Create Table']);
        if (name === 'sessions') continue; // sign-ins don't carry over to a new address anyway
        let offset = 0;
        for (;;) {
          const [rows] = await source.query('SELECT * FROM ?? LIMIT 500 OFFSET ?', [name, offset]);
          if (!rows.length) break;
          const cols = Object.keys(rows[0]);
          await target.query(`INSERT INTO ?? (${cols.map(() => '??').join(',')}) VALUES ?`, [name, ...cols, rows.map((r) => cols.map((k) => r[k]))]);
          rowsCopied += rows.length;
          offset += rows.length;
        }
      }
      await target.query('SET FOREIGN_KEY_CHECKS=1');
      console.log(`copy-db: copied ${tables.length} tables and ${rowsCopied} rows from ${env.SOURCE_DB_NAME}.`);
    } finally { await source.end(); }
  } finally { await target.end(); }
};
