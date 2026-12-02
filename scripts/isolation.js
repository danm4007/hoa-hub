// Checks that one HOA's people can't reach another HOA's records. Run after smoke.js against the same database.
// Usage: BASE=http://localhost:3000 node scripts/isolation.js   (with the server's DB_* settings in the environment)
const bcrypt = require('bcryptjs');
const BASE = process.env.BASE || 'http://localhost:3000';
const db = require('../server/db');
const modules = require('../server/modules');
const { createAssociation } = require('../server/core');
const assert = (c, m) => { if (!c) throw new Error('FAILED: ' + m); };

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const r = await fetch(BASE + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
  };
  return { get: (p) => call('GET', p), post: (p, b) => call('POST', p, b) };
}

(async () => {
  const a = await db.one('SELECT id FROM associations ORDER BY id LIMIT 1');
  const aFile = await db.one('SELECT id FROM files WHERE association_id=? ORDER BY id LIMIT 1', [a.id]);
  // A second HOA with its own board member, one home and one board-only file.
  const b = await createAssociation({ name: 'Second Test HOA', unitLabels: ['Unit 1'] }, modules);
  const u = await db.q('INSERT INTO users (email, password_hash, name) VALUES (?,?,?)', ['other-board@example.com', await bcrypt.hash('other-board-pass', 10), 'Other Board']);
  await db.q("INSERT INTO memberships (association_id, user_id, role, is_admin) VALUES (?,?,'board',1)", [b, u.insertId]);
  const f = await db.q("INSERT INTO files (association_id, name, mime, size_bytes, storage_key, visibility) VALUES (?,?,?,?,?,'board')", [b, 'secret.txt', 'text/plain', 6, 'none/secret.txt']);

  const boardA = client();
  assert((await boardA.post('/api/auth/login', { email: 'pres@example.com', password: 'board-password-1' })).data.ok, 'board A signs in');
  let r = await boardA.get(`/api/a/${b}/context`);
  assert(r.status === 403, 'board A cannot open HOA B: ' + r.status);
  r = await boardA.get(`/api/a/${b}/insurance/owners`);
  assert(r.status === 403, 'board A cannot list HOA B homes');
  r = await boardA.get(`/api/a/${a.id}/files/${f.insertId}`);
  assert(r.status === 404, 'board A cannot fetch HOA B file through HOA A: ' + r.status);
  r = await boardA.get('/api/auth/me');
  assert(r.data.associations.length === 1 && r.data.associations[0].id === a.id, 'board A sees only HOA A');

  const boardB = client();
  assert((await boardB.post('/api/auth/login', { email: 'other-board@example.com', password: 'other-board-pass' })).data.ok, 'board B signs in');
  for (const p of ['context', 'members', 'invoices', 'dues', 'insurance', 'insurance/owners', 'records', 'audit', 'export']) {
    r = await boardB.get(`/api/a/${a.id}/${p}`);
    assert(r.status === 403, `board B blocked from HOA A ${p}: ${r.status}`);
  }
  r = await boardB.get(`/api/a/${b}/files/${aFile.id}`);
  assert(r.status === 404, 'board B cannot fetch HOA A file through HOA B: ' + r.status);
  r = await boardB.get(`/api/a/${b}/insurance/owners`);
  assert(r.data.counts.homes === 1, 'HOA B sees only its own home');
  r = await boardB.get(`/api/a/${b}/members`);
  assert(r.data.members.length === 1, 'HOA B sees only its own people');
  r = await boardB.get(`/api/a/${b}/invoices`);
  assert(r.data.invoices.length === 0, 'HOA B sees none of HOA A invoices');
  // With two HOAs on one install, the public invitation form can't know which board to ask, so it's off.
  r = await client().get('/api/auth/setup');
  assert(r.data.accessRequests === false, 'invitation form off with two HOAs');
  console.log('ISOLATION CHECKS PASSED');
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
