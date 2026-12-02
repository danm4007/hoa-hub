// Insurance: the HOA's own policies with renewal reminders, homeowners' policies uploaded per home with a
// coverage list for the board, and vendors' certificates of insurance with expiration warnings.
const db = require('../../db');
const L = require('../../lib');
const config = require('../../config');
const records = require('../records');
const { fail, wrap, str } = L;

const HOA_COVERAGES = {
  property: 'Property (buildings)', liability: 'General liability', do: 'Directors & officers (D&O)', flood: 'Flood', wind: 'Windstorm',
  umbrella: 'Umbrella / excess liability', crime: 'Crime / fidelity', workers: "Workers' compensation", other: 'Other',
};
const OWNER_TYPES = { ho3: 'Homeowners (HO-3)', ho5: 'Homeowners (HO-5)', ho6: 'Condo unit (HO-6)', dp3: 'Landlord / rental (DP-3)', flood: 'Flood', other: 'Other' };
const VENDOR_COVERAGES = { gl: 'General liability', workers: "Workers' compensation", auto: 'Commercial auto', umbrella: 'Umbrella', other: 'Other' };
const STATUS_LABELS = { current: 'Current', renewal: 'Renewal due', expiring: 'Ends soon', expired: 'Ended', missing: 'Not on file', rejected: 'Needs a new upload' };

const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const todayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
const plusDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 864e5);
const ymd = (v) => (v ? String(v).slice(0, 10) : null);
// HOA policies flag renewal 90 days out; owners' and vendors' 30 days out.
function statusOf(endsOn, today, window) {
  if (!endsOn) return 'missing';
  const d = daysBetween(today, ymd(endsOn));
  if (d < 0) return 'expired';
  if (d <= window) return window > 30 ? 'renewal' : 'expiring';
  return 'current';
}
const LEVEL = { current: 'ok', renewal: 'warn', expiring: 'warn', expired: 'bad', missing: 'mute', rejected: 'bad' };
const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

function dates(body, { endLabel = 'The end date' } = {}) {
  const startsOn = isDate(body.startsOn) ? body.startsOn : null;
  const endsOn = isDate(body.endsOn) ? body.endsOn : null;
  if (!endsOn) fail(400, `${endLabel} is required.`);
  if (startsOn && startsOn > endsOn) fail(400, 'The start date must be before the end date.');
  return { startsOn, endsOn };
}

function policyView(p, today, showPremium) {
  const status = statusOf(p.ends_on, today, 90);
  return {
    id: p.id, coverage: p.coverage, coverageLabel: HOA_COVERAGES[p.coverage] || p.coverage, carrier: p.carrier, policyNumber: p.policy_number,
    agent: p.agent, agentContact: p.agent_contact, limits: p.limits, deductible: p.deductible,
    premium: showPremium && p.premium_cents != null ? L.money(p.premium_cents) : null, premiumCents: showPremium ? p.premium_cents : null,
    startsOn: ymd(p.starts_on), endsOn: ymd(p.ends_on), daysLeft: daysBetween(today, ymd(p.ends_on)), status, statusLabel: STATUS_LABELS[status], level: LEVEL[status],
    fileId: p.file_id, notes: p.notes, replaced: !!p.replaced_by,
  };
}
function ownerPolicyView(p, today) {
  const status = p.status === 'rejected' ? 'rejected' : statusOf(p.ends_on, today, 30);
  return {
    id: p.id, unit: p.unit_label, type: p.policy_type, typeLabel: OWNER_TYPES[p.policy_type] || p.policy_type, carrier: p.carrier, policyNumber: p.policy_number,
    startsOn: ymd(p.starts_on), endsOn: ymd(p.ends_on), hoaListed: !!p.hoa_listed, fileId: p.file_id, status, statusLabel: STATUS_LABELS[status], level: LEVEL[status],
    reviewNote: p.review_note, uploadedBy: p.uploaded_by_name || null, uploadedAt: L.iso(p.created_at),
  };
}
function vendorView(v, today) {
  const status = statusOf(v.ends_on, today, 30);
  return {
    id: v.id, vendor: v.vendor, coverages: (v.coverages || '').split(',').filter(Boolean).map((k) => VENDOR_COVERAGES[k] || k), coverageKeys: (v.coverages || '').split(',').filter(Boolean),
    carrier: v.carrier, endsOn: ymd(v.ends_on), daysLeft: daysBetween(today, ymd(v.ends_on)), hoaInsured: !!v.hoa_insured, fileId: v.file_id, notes: v.notes,
    status, statusLabel: STATUS_LABELS[status], level: LEVEL[status],
  };
}

// The policy that counts for a home: the latest-ending one on file that isn't flood-only or sent back.
// A home whose latest upload the board sent back, and that has no current policy, shows as "needs a new upload".
async function homeStatus(aid, today, unitId) {
  const rows = await db.q(`SELECT p.*, u.id AS unit_id, u.label AS unit_label, us.name AS uploaded_by_name
      FROM units u LEFT JOIN owner_policies p ON p.id = (SELECT p2.id FROM owner_policies p2 WHERE p2.unit_id=u.id AND p2.status<>'rejected' AND p2.policy_type<>'flood'
        ORDER BY p2.ends_on DESC, p2.id DESC LIMIT 1)
      LEFT JOIN users us ON us.id=p.uploaded_by
      WHERE u.association_id=? ${unitId ? 'AND u.id=?' : ''} ORDER BY LENGTH(u.label), u.label`, unitId ? [aid, unitId] : [aid]);
  const sentBack = await db.q(`SELECT p.*, u.label AS unit_label, us.name AS uploaded_by_name FROM owner_policies p JOIN units u ON u.id=p.unit_id LEFT JOIN users us ON us.id=p.uploaded_by
      WHERE p.association_id=? ${unitId ? 'AND p.unit_id=?' : ''} AND p.status='rejected' AND NOT EXISTS (SELECT 1 FROM owner_policies o2 WHERE o2.unit_id=p.unit_id AND o2.id>p.id)`,
    unitId ? [aid, unitId] : [aid]);
  const back = new Map(sentBack.map((p) => [p.unit_id, ownerPolicyView(p, today)]));
  return rows.map((r) => {
    const base = { unitId: r.unit_id, unit: r.unit_label };
    const v = r.id ? ownerPolicyView(r, today) : null;
    if ((!v || v.status === 'expired') && back.has(r.unit_id)) return { ...base, status: 'rejected', statusLabel: STATUS_LABELS.rejected, level: LEVEL.rejected, policy: back.get(r.unit_id) };
    if (!v) return { ...base, status: 'missing', statusLabel: STATUS_LABELS.missing, level: LEVEL.missing, policy: null };
    return { ...base, status: v.status, statusLabel: v.statusLabel, level: v.level, policy: v };
  });
}
// Homes without a current policy: never uploaded, ended, or sent back by the board.
const hasGap = (h) => ['missing', 'expired', 'rejected'].includes(h.status);
function countHomes(homes) {
  const c = { homes: homes.length, current: 0, expiring: 0, expired: 0, missing: 0, rejected: 0 };
  for (const x of homes) c[x.status] = (c[x.status] || 0) + 1;
  return c;
}

// People to tell about one home's policy: its active owners.
async function ownersOf(aid, unitId) {
  return db.q(`SELECT DISTINCT u.id, u.email, u.name FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.association_id=? AND m.unit_id=? AND m.role='owner' AND m.active=1`, [aid, unitId]);
}

async function remind(kind, refId, daysLeft, milestones) {
  // Records every milestone that is due; reports whether the latest one is new (so a late entry sends one message, not a burst).
  const due = milestones.filter((m) => daysLeft <= m);
  if (!due.length) return false;
  const latest = Math.min(...due);
  let fresh = false;
  for (const m of due) {
    const r = await db.q('INSERT IGNORE INTO insurance_reminders (kind, ref_id, milestone) VALUES (?,?,?)', [kind, refId, m]);
    if (m === latest && r.affectedRows) fresh = true;
  }
  return fresh;
}

module.exports = {
  key: 'insurance',
  name: 'Insurance',
  hint: 'Policies, renewals, certificates',
  hintFor: (req) => (req.can('insurance.upload_own') ? 'HOA policies and your home policy' : null),
  visible: (req) => req.can('insurance.view') || req.can('insurance.upload_own'),

  async canSeeFile(req, f) {
    const own = await db.one('SELECT unit_id FROM owner_policies WHERE file_id=? AND association_id=?', [f.id, req.a.id]);
    if (own) return req.can('insurance.owners') || !!(req.m.unit && req.m.unit.id === own.unit_id && req.can('insurance.upload_own'));
    if (await db.one('SELECT id FROM vendor_certificates WHERE file_id=? AND association_id=?', [f.id, req.a.id])) return req.can('insurance.vendors');
    return req.can('insurance.view');
  },

  async exportData(aid) {
    return {
      insurance_policies: await db.q('SELECT * FROM insurance_policies WHERE association_id=?', [aid]),
      owner_policies: await db.q('SELECT * FROM owner_policies WHERE association_id=?', [aid]),
      vendor_certificates: await db.q('SELECT * FROM vendor_certificates WHERE association_id=?', [aid]),
    };
  },

  async alerts(req) {
    const out = [];
    const aid = req.a.id; const today = todayIn(req.a.timezone); const s = req.a.settings.insurance;
    if (req.can('insurance.manage')) {
      const due = await db.q('SELECT * FROM insurance_policies WHERE association_id=? AND removed=0 AND replaced_by IS NULL AND ends_on <= ? ORDER BY ends_on', [aid, plusDays(today, 90)]);
      for (const p of due.slice(0, 3)) {
        const d = daysBetween(today, ymd(p.ends_on));
        out.push({ tag: 'Insurance', level: d < 0 ? 'bad' : d <= 30 ? 'bad' : 'warn', link: '/insurance',
          text: d < 0 ? `HOA ${HOA_COVERAGES[p.coverage] || p.coverage} policy ended ${L.fmtDate(p.ends_on, req.a.timezone)}. Add the renewal.` : `HOA ${HOA_COVERAGES[p.coverage] || p.coverage} policy renews in ${d} day${d === 1 ? '' : 's'} (${L.fmtDate(p.ends_on, req.a.timezone)})` });
      }
    }
    if (req.can('insurance.vendors')) {
      const n = (await db.one(`SELECT COUNT(*) AS n FROM vendor_certificates v WHERE v.association_id=? AND v.removed=0 AND v.replaced_by IS NULL AND v.ends_on < ?`, [aid, today])).n;
      if (n) out.push({ tag: 'Insurance', level: 'bad', link: '/insurance?tab=vendors', text: `${n} vendor certificate${n > 1 ? 's have' : ' has'} expired` });
    }
    if (req.can('insurance.owners') && s.ownersRequired) {
      const c = countHomes(await homeStatus(aid, today));
      const gap = c.missing + c.expired + c.rejected;
      if (gap) out.push({ tag: 'Insurance', level: 'warn', link: '/insurance?tab=owners', text: `${gap} of ${c.homes} homes have no current insurance policy on file` });
    }
    if (req.can('insurance.upload_own') && req.m.unit) {
      const [h] = await homeStatus(aid, today, req.m.unit.id);
      if (h.status === 'rejected') out.push({ tag: 'Insurance', level: 'bad', link: '/insurance', text: `The board asked for a new copy of your home policy${h.policy.reviewNote ? `: ${h.policy.reviewNote}` : ''}` });
      else if (h.status === 'expired') out.push({ tag: 'Insurance', level: 'bad', link: '/insurance', text: `Your home policy on file ended ${L.fmtDate(h.policy.endsOn, req.a.timezone)}. Upload the renewal.` });
      else if (h.status === 'expiring') out.push({ tag: 'Insurance', level: 'warn', link: '/insurance', text: `Your home policy ends ${L.fmtDate(h.policy.endsOn, req.a.timezone)}. Upload the renewal when you get it.` });
      else if (h.status === 'missing' && s.ownersRequired) out.push({ tag: 'Insurance', level: 'warn', link: '/insurance', text: 'Upload your home insurance policy' });
    }
    return out;
  },

  async tick() {
    const assocs = await db.q('SELECT id, name, timezone, enabled_modules FROM associations');
    for (const a of assocs) {
      const on = L.parseJson(a.enabled_modules, null);
      if (on && !on.includes('insurance')) continue;
      const today = todayIn(a.timezone);
      const link = (p) => `${config.baseUrl}/a/${a.id}/insurance${p || ''}`;
      // HOA policies: 90, 60 and 30 days before, and the day after it ends.
      const pols = await db.q('SELECT * FROM insurance_policies WHERE association_id=? AND removed=0 AND replaced_by IS NULL AND ends_on <= ?', [a.id, plusDays(today, 90)]);
      for (const p of pols) {
        const d = daysBetween(today, ymd(p.ends_on));
        if (!(await remind('policy', p.id, d, [90, 60, 30, -1]))) continue;
        const what = `HOA ${HOA_COVERAGES[p.coverage] || p.coverage} policy (${p.carrier})`;
        const title = d < 0 ? `${what} ended ${L.fmtDate(p.ends_on, a.timezone)}` : `${what} renews in ${d} day${d === 1 ? '' : 's'}, on ${L.fmtDate(p.ends_on, a.timezone)}`;
        await L.notifyRoles(a.id, ['board', 'manager'], title, '/insurance');
        const staff = await db.q(`SELECT DISTINCT u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.association_id=? AND m.active=1 AND m.role IN ('board','manager')`, [a.id]);
        for (const x of staff) await L.sendEmail(a.id, x.email, title, `${title}.\n\nWhen the renewal comes in, add it in ${config.appName}: ${link()}\n\n${a.name}`);
      }
      // Homeowners: 30 days before their policy ends, and after it ends.
      const homes = await db.q(`SELECT p.*, u.label AS unit_label FROM owner_policies p JOIN units u ON u.id=p.unit_id
        WHERE p.association_id=? AND p.status<>'rejected' AND p.policy_type<>'flood' AND p.ends_on <= ?
          AND NOT EXISTS (SELECT 1 FROM owner_policies o2 WHERE o2.unit_id=p.unit_id AND o2.status<>'rejected' AND o2.policy_type<>'flood' AND (o2.ends_on > p.ends_on OR (o2.ends_on = p.ends_on AND o2.id > p.id)))`,
        [a.id, plusDays(today, 30)]);
      for (const p of homes) {
        const d = daysBetween(today, ymd(p.ends_on));
        if (!(await remind('owner', p.id, d, [30, -1]))) continue;
        const title = d < 0 ? `Your home insurance policy on file ended ${L.fmtDate(p.ends_on, a.timezone)}` : `Your home insurance policy ends ${L.fmtDate(p.ends_on, a.timezone)}`;
        for (const o of await ownersOf(a.id, p.unit_id)) {
          await L.notifyUser(a.id, o.id, title, '/insurance', 'Upload the renewal so the HOA has your current policy on file.');
          await L.sendEmail(a.id, o.email, `${title} (${p.unit_label})`, `Hi ${o.name},\n\n${title}. Please upload the renewal's declarations page so ${a.name} has your current policy on file:\n${link()}\n\nThank you.`);
        }
      }
      // Vendor certificates: 30 days before and after they expire.
      const certs = await db.q('SELECT * FROM vendor_certificates WHERE association_id=? AND removed=0 AND replaced_by IS NULL AND ends_on <= ?', [a.id, plusDays(today, 30)]);
      for (const v of certs) {
        const d = daysBetween(today, ymd(v.ends_on));
        if (!(await remind('vendor', v.id, d, [30, -1]))) continue;
        await L.notifyRoles(a.id, ['board', 'manager'], d < 0 ? `${v.vendor}'s insurance certificate expired ${L.fmtDate(v.ends_on, a.timezone)}` : `${v.vendor}'s insurance certificate expires ${L.fmtDate(v.ends_on, a.timezone)}`, '/insurance?tab=vendors', 'Ask the vendor for a current certificate before more work or payment.');
      }
    }
  },

  // Used by the invoice page: warns when a vendor's certificate on file has expired.
  async vendorCoverage(aid, tz, vendor) {
    const v = await db.one(`SELECT * FROM vendor_certificates WHERE association_id=? AND removed=0 AND replaced_by IS NULL AND LOWER(TRIM(vendor))=LOWER(TRIM(?))
      ORDER BY ends_on DESC LIMIT 1`, [aid, vendor || '']);
    if (!v) return null;
    return vendorView(v, todayIn(tz));
  },

  routes(r) {
    const tz = (req) => req.a.timezone;
    const fileTo = async (req, { folder, visibility }) => {
      if (!req.file) return null;
      const f = folder ? await records.folderBySlug(req.a.id, folder) : null;
      return L.saveFile(req, req.file, { folderId: f ? f.id : null, module: 'insurance', visibility });
    };

    r.get('/', wrap(async (req, res) => {
      if (!req.can('insurance.view') && !req.can('insurance.upload_own')) fail(403, 'Not allowed.');
      const today = todayIn(tz(req)); const aid = req.a.id; const s = req.a.settings.insurance;
      const showPremium = req.can('insurance.manage') || req.can('invoices.view');
      const rows = req.can('insurance.view') ? await db.q(`SELECT * FROM insurance_policies WHERE association_id=? AND removed=0 ORDER BY replaced_by IS NOT NULL, FIELD(coverage,'property','wind','flood','liability','umbrella','do','crime','workers','other'), ends_on DESC`, [aid]) : [];
      const out = {
        today, requirement: { ownersRequired: !!s.ownersRequired, text: s.requirement || '' },
        policies: rows.filter((p) => !p.replaced_by).map((p) => policyView(p, today, showPremium)),
        pastPolicies: req.can('insurance.manage') ? rows.filter((p) => p.replaced_by).slice(0, 30).map((p) => policyView(p, today, showPremium)) : [],
        coverages: Object.entries(HOA_COVERAGES).map(([key, label]) => ({ key, label })),
        ownerTypes: Object.entries(OWNER_TYPES).map(([key, label]) => ({ key, label })),
        vendorCoverages: Object.entries(VENDOR_COVERAGES).map(([key, label]) => ({ key, label })),
        can: { manage: req.can('insurance.manage'), owners: req.can('insurance.owners'), vendors: req.can('insurance.vendors'), uploadOwn: req.can('insurance.upload_own') && !!req.m.unit },
        mine: null,
      };
      if (out.can.uploadOwn) {
        const [home] = await homeStatus(aid, today, req.m.unit.id);
        const all = await db.q(`SELECT p.*, u.label AS unit_label, us.name AS uploaded_by_name FROM owner_policies p JOIN units u ON u.id=p.unit_id LEFT JOIN users us ON us.id=p.uploaded_by
          WHERE p.unit_id=? ORDER BY p.id DESC LIMIT 20`, [req.m.unit.id]);
        out.mine = {
          unit: req.m.unit.label, status: home.status, statusLabel: home.statusLabel, level: home.level,
          currentId: home.policy && home.status !== 'rejected' ? home.policy.id : null,
          sentBackNote: home.status === 'rejected' ? home.policy.reviewNote : null,
          policies: all.map((p) => ownerPolicyView(p, today)),
        };
      }
      res.json(out);
    }));

    // --- HOA policies ---
    r.post('/policies', L.upload.single('file'), wrap(async (req, res) => {
      req.need('insurance.manage');
      const b = req.body;
      if (!HOA_COVERAGES[b.coverage]) fail(400, 'Pick the type of coverage.');
      const { startsOn, endsOn } = dates(b, { endLabel: 'The policy end date' });
      const renewOf = Number(b.renewOf) || null;
      if (renewOf && !(await db.one('SELECT id FROM insurance_policies WHERE id=? AND association_id=? AND replaced_by IS NULL AND removed=0', [renewOf, req.a.id]))) fail(400, 'That policy was already renewed or removed.');
      const fileId = await fileTo(req, { folder: 'insurance', visibility: 'owners' });
      const rr = await db.q(`INSERT INTO insurance_policies (association_id, coverage, carrier, policy_number, agent, agent_contact, limits, deductible, premium_cents, starts_on, ends_on, file_id, notes, created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [req.a.id, b.coverage, str(b.carrier, 160, { required: true, label: 'The insurance company' }), str(b.policyNumber, 80) || null,
        str(b.agent, 160) || null, str(b.agentContact, 160) || null, str(b.limits, 255) || null, str(b.deductible, 160) || null,
        String(b.premium || '').trim() ? L.toCents(b.premium) : null, startsOn, endsOn, fileId, str(b.notes, 500) || null, req.user.id]);
      if (renewOf) await db.q('UPDATE insurance_policies SET replaced_by=? WHERE id=?', [rr.insertId, renewOf]);
      await L.audit(req, renewOf ? 'insurance.policy.renew' : 'insurance.policy.add', 'insurance_policy', rr.insertId, { name: `${HOA_COVERAGES[b.coverage]} · ${b.carrier}`, endsOn });
      if (renewOf || req.m.role !== 'board') await L.notifyRoles(req.a.id, ['board'], `${renewOf ? 'Renewal added' : 'Policy added'}: HOA ${HOA_COVERAGES[b.coverage]} with ${b.carrier}, through ${L.fmtDate(endsOn, tz(req))}`, '/insurance', null, req.user.id);
      res.json({ ok: true, id: rr.insertId });
    }));

    r.post('/policies/:id(\\d+)', L.upload.single('file'), wrap(async (req, res) => {
      req.need('insurance.manage');
      const p = await db.one('SELECT * FROM insurance_policies WHERE id=? AND association_id=? AND removed=0', [req.params.id, req.a.id]);
      if (!p) fail(404, 'Policy not found.');
      const b = req.body;
      if (b.remove === '1' || b.remove === true) {
        await db.q('UPDATE insurance_policies SET removed=1 WHERE id=?', [p.id]);
        await L.audit(req, 'insurance.policy.remove', 'insurance_policy', p.id, { name: `${HOA_COVERAGES[p.coverage]} · ${p.carrier}` });
        return res.json({ ok: true });
      }
      if (!HOA_COVERAGES[b.coverage]) fail(400, 'Pick the type of coverage.');
      const { startsOn, endsOn } = dates(b, { endLabel: 'The policy end date' });
      const fileId = (await fileTo(req, { folder: 'insurance', visibility: 'owners' })) || p.file_id;
      await db.q(`UPDATE insurance_policies SET coverage=?, carrier=?, policy_number=?, agent=?, agent_contact=?, limits=?, deductible=?, premium_cents=?, starts_on=?, ends_on=?, file_id=?, notes=? WHERE id=?`,
        [b.coverage, str(b.carrier, 160, { required: true, label: 'The insurance company' }), str(b.policyNumber, 80) || null, str(b.agent, 160) || null, str(b.agentContact, 160) || null,
          str(b.limits, 255) || null, str(b.deductible, 160) || null, String(b.premium || '').trim() ? L.toCents(b.premium) : null, startsOn, endsOn, fileId, str(b.notes, 500) || null, p.id]);
      if (ymd(p.ends_on) !== endsOn) await db.q("DELETE FROM insurance_reminders WHERE kind='policy' AND ref_id=?", [p.id]);
      await L.audit(req, 'insurance.policy.update', 'insurance_policy', p.id, { name: `${HOA_COVERAGES[b.coverage]} · ${b.carrier}` });
      res.json({ ok: true });
    }));

    // --- Homeowners' policies ---
    r.post('/mine', L.upload.single('file'), wrap(async (req, res) => {
      req.need('insurance.upload_own');
      if (!req.m.unit) fail(400, 'Your account is not linked to a home yet. Ask the board.');
      const b = req.body;
      if (!OWNER_TYPES[b.type]) fail(400, 'Pick the type of policy.');
      const { startsOn, endsOn } = dates(b, { endLabel: 'The policy end date' });
      if (endsOn < todayIn(tz(req))) fail(400, 'That policy has already ended. Upload your current one.');
      if (!req.file) fail(400, 'Attach the declarations page (PDF or photo).');
      const fileId = await fileTo(req, { folder: null, visibility: 'board' });
      const rr = await db.q(`INSERT INTO owner_policies (association_id, unit_id, policy_type, carrier, policy_number, starts_on, ends_on, hoa_listed, file_id, uploaded_by)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, [req.a.id, req.m.unit.id, b.type, str(b.carrier, 160, { required: true, label: 'The insurance company' }),
        str(b.policyNumber, 80, { required: true, label: 'The policy number' }), startsOn, endsOn, b.hoaListed === '1' || b.hoaListed === 'true' ? 1 : 0, fileId, req.user.id]);
      await L.audit(req, 'insurance.owner.upload', 'owner_policy', rr.insertId, { name: req.m.unit.label, endsOn });
      res.json({ ok: true, id: rr.insertId });
    }));

    r.get('/owners', wrap(async (req, res) => {
      req.need('insurance.owners');
      const today = todayIn(tz(req));
      const homes = await homeStatus(req.a.id, today);
      const owners = await db.q(`SELECT m.unit_id, GROUP_CONCAT(DISTINCT u.name ORDER BY u.name SEPARATOR ', ') AS names FROM memberships m JOIN users u ON u.id=m.user_id
        WHERE m.association_id=? AND m.role='owner' AND m.active=1 AND m.unit_id IS NOT NULL GROUP BY m.unit_id`, [req.a.id]);
      const byUnit = new Map(owners.map((o) => [o.unit_id, o.names]));
      const lastAsk = await db.one("SELECT created_at FROM audit_log WHERE association_id=? AND action='insurance.owner.request' ORDER BY id DESC LIMIT 1", [req.a.id]);
      res.json({
        counts: countHomes(homes),
        homes: homes.map((h) => ({ ...h, owners: byUnit.get(h.unitId) || null })),
        lastAsked: lastAsk ? L.iso(lastAsk.created_at) : null,
      });
    }));

    r.get('/owners/unit/:unitId(\\d+)', wrap(async (req, res) => {
      req.need('insurance.owners');
      const today = todayIn(tz(req));
      const u = await db.one('SELECT id, label FROM units WHERE id=? AND association_id=?', [req.params.unitId, req.a.id]);
      if (!u) fail(404, 'Home not found.');
      const all = await db.q(`SELECT p.*, u.label AS unit_label, us.name AS uploaded_by_name FROM owner_policies p JOIN units u ON u.id=p.unit_id LEFT JOIN users us ON us.id=p.uploaded_by
        WHERE p.unit_id=? ORDER BY p.ends_on DESC, p.id DESC LIMIT 30`, [u.id]);
      res.json({ unit: u.label, policies: all.map((p) => ownerPolicyView(p, today)) });
    }));

    r.post('/owners/:id(\\d+)/send-back', wrap(async (req, res) => {
      req.need('insurance.owners');
      const p = await db.one('SELECT p.*, u.label AS unit_label FROM owner_policies p JOIN units u ON u.id=p.unit_id WHERE p.id=? AND p.association_id=?', [req.params.id, req.a.id]);
      if (!p) fail(404, 'Policy not found.');
      const note = str(req.body.note, 500, { required: true, label: 'A reason' });
      await db.q("UPDATE owner_policies SET status='rejected', review_note=?, reviewed_by=?, reviewed_at=UTC_TIMESTAMP() WHERE id=?", [note, req.user.id, p.id]);
      await L.audit(req, 'insurance.owner.reject', 'owner_policy', p.id, { name: p.unit_label, note });
      for (const o of await ownersOf(req.a.id, p.unit_id)) await L.notifyUser(req.a.id, o.id, 'The board asked for a new copy of your home insurance policy', '/insurance', note);
      res.json({ ok: true });
    }));

    // Ask every owner whose home has no current policy on file to upload one.
    r.post('/owners/request', wrap(async (req, res) => {
      req.need('insurance.owners');
      const recent = await db.one("SELECT id FROM audit_log WHERE association_id=? AND action='insurance.owner.request' AND created_at > UTC_TIMESTAMP() - INTERVAL 1 DAY", [req.a.id]);
      if (recent) fail(400, 'A request already went out in the last day.');
      const today = todayIn(tz(req));
      const gaps = (await homeStatus(req.a.id, today)).filter(hasGap);
      const s = req.a.settings.insurance;
      let people = 0; let noAccount = 0;
      for (const h of gaps) {
        const owners = await ownersOf(req.a.id, h.unitId);
        if (!owners.length) noAccount++;
        for (const o of owners) {
          people++;
          await L.notifyUser(req.a.id, o.id, 'Please upload your home insurance policy', '/insurance', s.requirement || null);
          await L.sendEmail(req.a.id, o.email, `${req.a.name}: please upload your home insurance policy`,
            `Hi ${o.name},\n\nThe board asks every owner to keep a current home insurance policy on file. We don't have a current one for ${h.unit}.${s.requirement ? `\n\nWhat's required: ${s.requirement}` : ''}\n\nUpload the declarations page here (it takes a minute; only the board sees it):\n${config.baseUrl}/a/${req.a.id}/insurance\n\nThank you,\n${req.user.name}\n${req.a.name}`);
        }
      }
      await L.audit(req, 'insurance.owner.request', 'association', req.a.id, { homes: gaps.length, people });
      res.json({ ok: true, homes: gaps.length, people, noAccount });
    }));

    r.get('/owners.csv', wrap(async (req, res) => {
      req.need('insurance.owners');
      const homes = await homeStatus(req.a.id, todayIn(tz(req)));
      const lines = [['Home', 'Status', 'Type', 'Insurance company', 'Policy number', 'Starts', 'Ends', 'HOA listed'].join(',')].concat(homes.map((h) => {
        const p = h.policy || {};
        return [h.unit, h.statusLabel, p.typeLabel, p.carrier, p.policyNumber, p.startsOn, p.endsOn, h.policy ? (p.hoaListed ? 'Yes' : 'No') : ''].map(csvCell).join(',');
      }));
      await L.audit(req, 'insurance.export', 'association', req.a.id);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${req.a.slug}-owner-insurance-${todayIn(tz(req))}.csv"`);
      res.send(String.fromCharCode(0xfeff) + lines.join('\r\n') + '\r\n');
    }));

    // --- Vendor certificates ---
    r.get('/vendors', wrap(async (req, res) => {
      req.need('insurance.vendors');
      const today = todayIn(tz(req));
      const rows = await db.q('SELECT * FROM vendor_certificates WHERE association_id=? AND removed=0 AND replaced_by IS NULL ORDER BY ends_on', [req.a.id]);
      res.json({ certificates: rows.map((v) => vendorView(v, today)), canManage: req.can('insurance.manage') });
    }));

    r.post('/vendors', L.upload.single('file'), wrap(async (req, res) => {
      req.need('insurance.manage');
      const b = req.body;
      const vendor = str(b.vendor, 160, { required: true, label: 'The vendor' });
      const { endsOn } = dates(b, { endLabel: 'The expiration date' });
      const keys = String(b.coverages || '').split(',').filter((k) => VENDOR_COVERAGES[k]);
      const fileId = await fileTo(req, { folder: 'contracts', visibility: 'staff' });
      const rr = await db.q(`INSERT INTO vendor_certificates (association_id, vendor, coverages, carrier, ends_on, hoa_insured, file_id, notes, created_by) VALUES (?,?,?,?,?,?,?,?,?)`,
        [req.a.id, vendor, keys.join(',') || null, str(b.carrier, 160) || null, endsOn, b.hoaInsured === '1' || b.hoaInsured === 'true' ? 1 : 0, fileId, str(b.notes, 500) || null, req.user.id]);
      // A new certificate for the same vendor replaces the old one.
      await db.q('UPDATE vendor_certificates SET replaced_by=? WHERE association_id=? AND id<>? AND replaced_by IS NULL AND removed=0 AND LOWER(TRIM(vendor))=LOWER(TRIM(?))', [rr.insertId, req.a.id, rr.insertId, vendor]);
      await L.audit(req, 'insurance.vendor.add', 'vendor_certificate', rr.insertId, { vendor, endsOn });
      res.json({ ok: true, id: rr.insertId });
    }));

    r.post('/vendors/:id(\\d+)/remove', wrap(async (req, res) => {
      req.need('insurance.manage');
      const v = await db.one('SELECT * FROM vendor_certificates WHERE id=? AND association_id=?', [req.params.id, req.a.id]);
      if (!v) fail(404, 'Certificate not found.');
      await db.q('UPDATE vendor_certificates SET removed=1 WHERE id=?', [v.id]);
      await L.audit(req, 'insurance.vendor.remove', 'vendor_certificate', v.id, { vendor: v.vendor });
      res.json({ ok: true });
    }));
  },

  _test: { statusOf, daysBetween, plusDays },
};
