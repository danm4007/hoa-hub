// Parking passes: residents request, the board or management approves and issues a numbered pass,
// and security or the towing company checks plates on a lookup page.
const db = require('../../db');
const L = require('../../lib');
const { fail, wrap, str } = L;

const norm = (p) => String(p || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
const today = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York' }).format(new Date());
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const addMonths = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

function effective(p, tz) {
  if (p.status !== 'issued') return p.status;
  const t = today(tz);
  if (p.ends_on < t) return 'expired';
  if (p.starts_on > t) return 'upcoming';
  return 'valid';
}
const LABELS = { pending: 'Pending', issued: 'Issued', valid: 'Valid', upcoming: 'Starts later', expired: 'Expired', denied: 'Denied', revoked: 'Revoked' };
const LEVELS = { pending: 'warn', valid: 'ok', upcoming: 'info', expired: 'mute', denied: 'bad', revoked: 'bad' };

function view(p, tz) {
  const st = effective(p, tz);
  return {
    id: p.id, plate: p.plate, plateState: p.plate_state, vehicle: p.vehicle, kind: p.kind, kindLabel: p.kind === 'resident' ? 'Resident' : 'Guest',
    startsOn: p.starts_on, endsOn: p.ends_on, status: st, statusLabel: LABELS[st], level: LEVELS[st] || 'mute', passNo: p.pass_no, note: p.note,
    unit: p.unit_label, requestedBy: p.requested_by_name, createdAt: L.iso(p.created_at),
  };
}

async function lookup(aid, plate, tz) {
  const n = norm(plate);
  if (n.length < 2) fail(400, 'Enter at least 2 characters of the plate.');
  const rows = await db.q(`SELECT p.*, u.label AS unit_label FROM parking_passes p LEFT JOIN units u ON u.id=p.unit_id
    WHERE p.association_id=? AND p.plate_norm LIKE ? ORDER BY p.ends_on DESC LIMIT 10`, [aid, `%${n}%`]);
  return rows.map((p) => ({ plate: p.plate, passNo: p.pass_no, unit: p.unit_label, kind: p.kind === 'resident' ? 'Resident' : 'Guest', status: effective(p, tz), statusLabel: LABELS[effective(p, tz)], startsOn: p.starts_on, endsOn: p.ends_on }));
}

module.exports = {
  key: 'parking',
  name: 'Parking passes',
  hint: 'Request, approve, look up',
  hintFor: (req) => (['owner', 'tenant'].includes(req.m.role) ? 'Request a pass' : null),
  visible: (req) => req.can('parking.request') || req.can('parking.manage'),

  async exportData(aid) {
    return { parking_passes: await db.q('SELECT * FROM parking_passes WHERE association_id=?', [aid]) };
  },

  async alerts(req) {
    const out = [];
    if (req.can('parking.manage')) {
      const n = (await db.one("SELECT COUNT(*) AS n FROM parking_passes WHERE association_id=? AND status='pending'", [req.a.id])).n;
      if (n) out.push({ tag: 'Parking', level: 'warn', text: `${n} parking pass${n > 1 ? 'es' : ''} to approve`, link: '/parking' });
    }
    if (req.m.unit && req.can('parking.request')) {
      const rows = await db.q(`SELECT * FROM parking_passes WHERE association_id=? AND unit_id=? AND (status='pending' OR (status IN ('issued','denied') AND decided_at > UTC_TIMESTAMP() - INTERVAL 7 DAY))
        ORDER BY id DESC LIMIT 5`, [req.a.id, req.m.unit.id]);
      for (const p of rows) {
        const st = effective(p, req.a.timezone);
        out.push({ tag: 'Pass', level: LEVELS[st] || 'info', text: `${p.plate}: ${st === 'pending' ? 'waiting for approval' : st === 'denied' ? 'denied' : `pass ${p.pass_no}, valid to ${L.fmtDate(p.ends_on, req.a.timezone)}`}`, link: '/parking' });
      }
    }
    return out;
  },

  publicRoutes(r) {
    // Plate lookup for security or towing, reached with the HOA's private lookup link.
    r.get('/lookup/:token', wrap(async (req, res) => {
      const all = await db.q('SELECT id, name, timezone, settings FROM associations');
      const a = all.find((x) => (L.parseJson(x.settings, {}).parking || {}).lookupToken === req.params.token);
      if (!a) fail(404, 'This lookup link is not valid.');
      if (!req.query.plate) return res.json({ association: a.name });
      res.json({ association: a.name, results: await lookup(a.id, req.query.plate, a.timezone) });
    }));
  },

  routes(r) {
    r.get('/', wrap(async (req, res) => {
      const manage = req.can('parking.manage');
      if (!manage && !req.can('parking.request')) fail(403, 'Not allowed.');
      if (!manage && !req.m.unit) return res.json({ passes: [], manage, rules: req.a.settings.parking, noUnit: true });
      const rows = await db.q(`SELECT p.*, u.label AS unit_label, us.name AS requested_by_name FROM parking_passes p
        LEFT JOIN units u ON u.id=p.unit_id LEFT JOIN users us ON us.id=p.requested_by
        WHERE p.association_id=? ${manage ? '' : 'AND p.unit_id=?'} ORDER BY FIELD(p.status,'pending','issued','denied','revoked'), p.ends_on DESC LIMIT 300`,
        manage ? [req.a.id] : [req.a.id, req.m.unit.id]);
      const s = req.a.settings.parking;
      res.json({ passes: rows.map((p) => view(p, req.a.timezone)), manage, canRequest: req.can('parking.request'), rules: { guestMaxDays: s.guestMaxDays, residentMonths: s.residentMonths } });
    }));

    r.post('/', wrap(async (req, res) => {
      req.need('parking.request');
      if (!req.m.unit) fail(400, 'Your account is not linked to a unit yet. Ask the board.');
      const plate = str(req.body.plate, 20, { required: true, label: 'License plate' }).toUpperCase();
      if (norm(plate).length < 2) fail(400, 'Enter the license plate.');
      const kind = req.body.kind === 'resident' ? 'resident' : 'guest';
      const s = req.a.settings.parking;
      const start = /^\d{4}-\d{2}-\d{2}$/.test(req.body.startsOn || '') ? req.body.startsOn : today(req.a.timezone);
      if (start < today(req.a.timezone)) fail(400, 'The start date cannot be in the past.');
      let end;
      if (kind === 'guest') {
        const days = Math.max(1, Math.min(s.guestMaxDays, Number(req.body.days) || 1));
        end = addDays(start, days - 1);
      } else end = addMonths(start, s.residentMonths);
      const rr = await db.q(`INSERT INTO parking_passes (association_id, unit_id, requested_by, plate, plate_norm, plate_state, vehicle, kind, starts_on, ends_on)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, [req.a.id, req.m.unit.id, req.user.id, plate, norm(plate), str(req.body.plateState, 4).toUpperCase() || null, str(req.body.vehicle, 120) || null, kind, start, end]);
      await L.audit(req, 'parking.request', 'parking_pass', rr.insertId, { plate, kind });
      await L.notifyRoles(req.a.id, ['board', 'manager'], `Parking pass request: ${plate} (${req.m.unit.label})`, '/parking', null, req.user.id);
      res.json({ ok: true, id: rr.insertId });
    }));

    r.post('/:id(\\d+)/decide', wrap(async (req, res) => {
      req.need('parking.manage');
      const p = await db.one('SELECT * FROM parking_passes WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!p) fail(404, 'Pass not found.');
      if (p.status !== 'pending') fail(400, 'This request was already decided.');
      const approve = !!req.body.approve;
      const note = str(req.body.note, 255) || null;
      if (approve) {
        const passNo = `P-${new Date().getUTCFullYear()}-${String(p.id).padStart(4, '0')}`;
        await db.q("UPDATE parking_passes SET status='issued', pass_no=?, note=?, decided_by=?, decided_at=UTC_TIMESTAMP() WHERE id=?", [passNo, note, req.user.id, p.id]);
        await L.notifyUser(req.a.id, p.requested_by, `Parking pass ${passNo} issued for ${p.plate}`, '/parking', `Valid ${p.starts_on} to ${p.ends_on}`);
      } else {
        await db.q("UPDATE parking_passes SET status='denied', note=?, decided_by=?, decided_at=UTC_TIMESTAMP() WHERE id=?", [note, req.user.id, p.id]);
        await L.notifyUser(req.a.id, p.requested_by, `Parking pass for ${p.plate} was denied`, '/parking', note);
      }
      await L.audit(req, approve ? 'parking.issue' : 'parking.deny', 'parking_pass', p.id, { note });
      res.json({ ok: true });
    }));

    r.post('/:id(\\d+)/revoke', wrap(async (req, res) => {
      req.need('parking.manage');
      const p = await db.one('SELECT * FROM parking_passes WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!p || p.status !== 'issued') fail(400, 'Only issued passes can be revoked.');
      await db.q("UPDATE parking_passes SET status='revoked', note=?, decided_by=?, decided_at=UTC_TIMESTAMP() WHERE id=?", [str(req.body.note, 255) || null, req.user.id, p.id]);
      await L.notifyUser(req.a.id, p.requested_by, `Parking pass ${p.pass_no} was revoked`, '/parking');
      await L.audit(req, 'parking.revoke', 'parking_pass', p.id);
      res.json({ ok: true });
    }));

    r.get('/lookup', wrap(async (req, res) => {
      req.need('parking.manage');
      res.json({ results: await lookup(req.a.id, req.query.plate, req.a.timezone) });
    }));
  },
};
