// Decisions about one QuickBooks bill, kept apart from the database and from Intuit so they can be tested alone.
// The sync reads the invoice under a row lock, asks planBill what to change, and applies the answer in the same
// transaction, so an approval and a change coming from QuickBooks can't overlap.

const NOTE_MAX = 4000; // QuickBooks keeps at most 4,000 characters in a bill's private note.
const OVERLAP_MS = 10 * 60 * 1000; // each import looks back this far, so a bill saved just as the last one ran isn't missed

const toCents = (v) => Math.round(Number(v || 0) * 100);

// Columns planBill may change. Anything else is refused, because the names go into SQL.
const COLUMNS = ['amount_cents', 'approvals_needed', 'status', 'approved_at', 'paid_ref', 'paid_at', 'qbo_balance_cents', 'qbo_paid_at', 'qbo_flag', 'qbo_note', 'qbo_note_error'];

const FLAG_TEXT = {
  paid_before_approval: 'Paid in QuickBooks before the board approved it',
  paid_after_rejection: 'Paid in QuickBooks after the board rejected it',
  amount_differs: 'The amount in QuickBooks is not the amount the board approved',
};

/**
 * What to change on an invoice after reading its bill in QuickBooks.
 * inv: the invoice row, read under a lock. bill: the Bill from QuickBooks.
 * opts.needed(cents): approvals a new amount needs; opts.money(cents): "$1,250"; opts.now: UTC 'YYYY-MM-DD HH:MM:SS'.
 * Returns { set, voidApprovals, events: [{ action, note }], notify: [{ roles, title }], paid }.
 */
function planBill(inv, bill, { needed, money, now }) {
  const total = toCents(bill.TotalAmt);
  const balance = Math.max(0, toCents(bill.Balance));
  const paidInFull = balance === 0;
  const partPaid = !paidInFull && balance < total;
  const was = Number(inv.amount_cents);
  const approved = inv.approved_amount_cents == null ? was : Number(inv.approved_amount_cents);
  const out = { set: {}, voidApprovals: false, events: [], notify: [], paid: false };
  const event = (note, action = 'comment') => out.events.push({ action, note });
  const tell = (roles, title) => out.notify.push({ roles, title });
  let status = inv.status;

  if (inv.qbo_balance_cents == null || Number(inv.qbo_balance_cents) !== balance) out.set.qbo_balance_cents = balance;

  // 1. The amount. The invoice always shows what QuickBooks says now; the approved amount stays as it was approved.
  if (total !== was) {
    out.set.amount_cents = total;
    if (status === 'pending') {
      out.voidApprovals = true;
      out.set.approvals_needed = needed(total);
      event(`The amount was changed in QuickBooks from ${money(was)} to ${money(total)}. Approvals given before the change no longer count.`);
      tell(['board'], `Amount changed in QuickBooks: ${inv.vendor}, now ${money(total)}`);
    } else if (status === 'approved' && !paidInFull) {
      // Not paid yet: the board approves the new amount.
      out.voidApprovals = true;
      status = 'pending';
      Object.assign(out.set, { status: 'pending', approvals_needed: needed(total), approved_at: null, qbo_note: null, qbo_note_error: null });
      event(`The amount was changed in QuickBooks after approval, from ${money(was)} to ${money(total)}. The board approved ${money(approved)}, so the new amount needs approval.`);
      tell(['board', 'bookkeeper'], `Approve again: ${inv.vendor} changed in QuickBooks to ${money(total)}`);
    } else if (status === 'approved' || status === 'paid') {
      // Already paid in QuickBooks: nothing to approve again, so the difference is shown and kept.
      // A "paid before approval" or "paid after rejection" mark stays; the history says the rest.
      if (total !== approved && !/^paid_/.test(inv.qbo_flag || '')) out.set.qbo_flag = 'amount_differs';
      if (total === approved && inv.qbo_flag === 'amount_differs') out.set.qbo_flag = null;
      event(`The amount was changed in QuickBooks ${status === 'paid' ? 'after payment' : 'after approval'}, from ${money(was)} to ${money(total)}. The board approved ${money(approved)}.`);
      if (total !== approved) tell(['board', 'bookkeeper'], `Check this bill: ${inv.vendor} is ${money(total)} in QuickBooks, approved ${money(approved)}`);
    } else {
      event(`The amount was changed in QuickBooks from ${money(was)} to ${money(total)}.`);
    }
  }

  // 2. Payment, tracked on its own, whatever the approval says.
  if (paidInFull || partPaid) {
    if (status === 'approved' && paidInFull) {
      Object.assign(out.set, { status: 'paid', paid_ref: 'Paid in QuickBooks', paid_at: now, qbo_paid_at: inv.qbo_paid_at || now });
      event('Paid in QuickBooks', 'paid');
      out.paid = true;
    } else if (status === 'pending' || status === 'rejected') {
      const flag = status === 'pending' ? 'paid_before_approval' : 'paid_after_rejection';
      if (inv.qbo_flag !== flag) {
        out.set.qbo_flag = flag;
        const how = paidInFull ? 'Paid' : `Partly paid (${money(balance)} still owed)`;
        event(`${how} in QuickBooks ${status === 'pending' ? 'before the board approved it' : 'after the board rejected it'}.`);
        tell(['board', 'bookkeeper'], `${status === 'pending' ? 'Paid before approval' : 'Paid after rejection'}: ${inv.vendor}, ${money(total)}`);
      }
      if (paidInFull && !inv.qbo_paid_at) out.set.qbo_paid_at = now;
    } else if (status === 'paid' && paidInFull && !inv.qbo_paid_at) {
      out.set.qbo_paid_at = now;
    }
  }

  for (const c of Object.keys(out.set)) if (!COLUMNS.includes(c)) throw new Error(`planBill: unexpected column ${c}`);
  return out;
}

// The bill's private note with the board's decision on top. The bookkeeper's own note is never cut: if both don't
// fit in QuickBooks' 4,000 characters, nothing is written and the caller says so.
function noteWithDecision(existing, decision, max = NOTE_MAX) {
  const old = String(existing || '');
  if (old.includes(decision)) return { note: old, changed: false };
  const note = old ? `${decision}\n${old}` : decision;
  if (note.length > max) return { full: true, changed: false };
  return { note, changed: true };
}

// QuickBooks times look like 2026-12-11T07:15:00-08:00. Returns UTC 'YYYY-MM-DD HH:MM:SS' or null.
function utcSql(qboTime) {
  const d = new Date(qboTime);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 19).replace('T', ' ');
}

// Where the next import starts: just before the newest bill seen, never earlier than where this one started.
function nextCheckpoint(current, bills) {
  let newest = null;
  for (const b of bills) {
    const t = b.MetaData && b.MetaData.CreateTime ? new Date(b.MetaData.CreateTime).getTime() : NaN;
    if (!Number.isNaN(t) && (newest === null || t > newest)) newest = t;
  }
  if (newest === null) return current;
  const from = new Date(newest - OVERLAP_MS);
  const cur = new Date(String(current).replace(' ', 'T') + 'Z');
  return (from > cur ? from : cur).toISOString().slice(0, 19).replace('T', ' ');
}

// Files attached to a bill, the vendor's PDF or picture first. Attachables without a file (notes) are left out.
function attachmentKey(att) {
  return String(att.Id || att.FileName || '').slice(0, 60);
}
function orderAttachments(list) {
  const files = (list || []).filter((x) => x && x.FileName && attachmentKey(x));
  const rank = (x) => (/pdf|image/i.test(x.ContentType || '') ? 0 : 1);
  return files.map((x, i) => [x, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((p) => p[0]);
}

module.exports = { planBill, noteWithDecision, nextCheckpoint, utcSql, orderAttachments, attachmentKey, toCents, FLAG_TEXT, NOTE_MAX, COLUMNS };
