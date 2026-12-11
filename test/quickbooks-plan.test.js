// The decisions the QuickBooks sync makes about one bill. No database or Intuit needed:
//   npm test
const test = require('node:test');
const assert = require('node:assert');
const plan = require('../server/modules/quickbooks/plan');

const money = (c) => '$' + (c / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
const opts = { needed: (c) => (c >= 100000 ? 2 : 1), money, now: '2026-12-11 12:00:00' };
const inv = (over) => ({ id: 1, vendor: 'Green Lawn LLC', status: 'pending', amount_cents: 50000, approved_amount_cents: null, qbo_balance_cents: 50000, qbo_paid_at: null, qbo_flag: null, ...over });
const bill = (total, balance) => ({ Id: '101', TotalAmt: total, Balance: balance });

test('1. a bill paid in QuickBooks before approval stays pending and is flagged once', () => {
  const p = plan.planBill(inv(), bill(500, 0), opts);
  assert.strictEqual(p.set.status, undefined, 'approval status is left alone');
  assert.strictEqual(p.set.qbo_flag, 'paid_before_approval');
  assert.strictEqual(p.set.qbo_paid_at, opts.now);
  assert.strictEqual(p.set.qbo_balance_cents, 0);
  assert.match(p.events[0].note, /^Paid in QuickBooks before the board approved it/);
  assert.deepStrictEqual(p.notify[0].roles, ['board', 'bookkeeper']);
  const again = plan.planBill(inv({ qbo_flag: 'paid_before_approval', qbo_paid_at: opts.now, qbo_balance_cents: 0 }), bill(500, 0), opts);
  assert.deepStrictEqual([again.events, again.notify, again.set], [[], [], {}], 'nothing repeated on the next check');
});

test('1. a partial payment before approval is flagged too', () => {
  const p = plan.planBill(inv(), bill(500, 200), opts);
  assert.strictEqual(p.set.qbo_flag, 'paid_before_approval');
  assert.strictEqual(p.set.qbo_paid_at, undefined, 'not paid in full yet');
  assert.match(p.events[0].note, /Partly paid \(\$200 still owed\)/);
});

test('1. a payment after the board rejected the bill is flagged', () => {
  const p = plan.planBill(inv({ status: 'rejected' }), bill(500, 0), opts);
  assert.strictEqual(p.set.qbo_flag, 'paid_after_rejection');
  assert.match(p.notify[0].title, /Paid after rejection/);
});

test('an approved bill paid in QuickBooks is marked paid', () => {
  const p = plan.planBill(inv({ status: 'approved', approved_amount_cents: 50000 }), bill(500, 0), opts);
  assert.strictEqual(p.set.status, 'paid');
  assert.strictEqual(p.paid, true);
  assert.strictEqual(p.events[0].action, 'paid');
});

test('an amount change while pending voids earlier approvals', () => {
  const p = plan.planBill(inv(), bill(550, 550), opts);
  assert.strictEqual(p.voidApprovals, true);
  assert.strictEqual(p.set.amount_cents, 55000);
  assert.strictEqual(p.set.status, undefined);
});

test('2. an amount change that lands after the final approval sends the bill back for approval of the new amount', () => {
  // The case behind finding 2: the sync read the invoice as pending, a director's final approval committed, and the
  // sync then locked the row. Read again under the lock, the invoice is approved, and the new amount is not.
  const p = plan.planBill(inv({ status: 'approved', approved_amount_cents: 50000 }), bill(550, 550), opts);
  assert.strictEqual(p.set.status, 'pending');
  assert.strictEqual(p.voidApprovals, true);
  assert.strictEqual(p.set.amount_cents, 55000);
  assert.strictEqual(p.set.approved_at, null);
  assert.strictEqual(p.set.qbo_note, null, 'the decision is written again once the new amount is approved');
  assert.match(p.events[0].note, /board approved \$500, so the new amount needs approval/);
});

test('4. an approved bill paid at a different amount shows the QuickBooks amount, keeps the approved one, and is flagged', () => {
  const p = plan.planBill(inv({ status: 'approved', approved_amount_cents: 50000 }), bill(550, 0), opts);
  assert.strictEqual(p.set.amount_cents, 55000, 'current QuickBooks amount shown');
  assert.strictEqual(p.set.approved_amount_cents, undefined, 'approved amount kept');
  assert.strictEqual(p.set.qbo_flag, 'amount_differs');
  assert.strictEqual(p.set.status, 'paid', 'payment status is not left stale');
  assert.strictEqual(p.paid, true);
});

test('4. a change after payment updates the amount and flags the difference; changing back clears it', () => {
  const paid = inv({ status: 'paid', approved_amount_cents: 50000, qbo_balance_cents: 0, qbo_paid_at: opts.now });
  const p = plan.planBill(paid, bill(475, 0), opts);
  assert.strictEqual(p.set.amount_cents, 47500);
  assert.strictEqual(p.set.qbo_flag, 'amount_differs');
  assert.match(p.events[0].note, /after payment, from \$500 to \$475\. The board approved \$500/);
  const back = plan.planBill({ ...paid, amount_cents: 47500, qbo_flag: 'amount_differs' }, bill(500, 0), opts);
  assert.strictEqual(back.set.qbo_flag, null);
});

test('4. a "paid before approval" mark is not replaced by a later amount change', () => {
  const p = plan.planBill(inv({ status: 'paid', approved_amount_cents: 50000, qbo_flag: 'paid_before_approval', qbo_balance_cents: 0, qbo_paid_at: opts.now }), bill(600, 0), opts);
  assert.strictEqual(p.set.qbo_flag, undefined);
  assert.strictEqual(p.set.amount_cents, 60000);
});

test('planBill only ever sets known columns', () => {
  for (const status of ['pending', 'approved', 'paid', 'rejected']) {
    for (const [t, b] of [[500, 500], [500, 0], [550, 550], [550, 0], [550, 100]]) {
      const p = plan.planBill(inv({ status, approved_amount_cents: 50000 }), bill(t, b), opts);
      for (const c of Object.keys(p.set)) assert.ok(plan.COLUMNS.includes(c), c);
    }
  }
});

test('7. the decision goes on top and the bookkeeper\'s note is never cut', () => {
  const r = plan.noteWithDecision('Entered by Barb', 'Approved in Our HOA Office on Dec 11, 2026 by Pat, for $500.');
  assert.deepStrictEqual(r, { note: 'Approved in Our HOA Office on Dec 11, 2026 by Pat, for $500.\nEntered by Barb', changed: true });
  const long = 'x'.repeat(3990);
  const full = plan.noteWithDecision(long, 'Approved in Our HOA Office on Dec 11, 2026 by Pat, for $500.');
  assert.deepStrictEqual(full, { full: true, changed: false }, 'refuses rather than cutting');
  assert.deepStrictEqual(plan.noteWithDecision('A\nEntered by Barb', 'A'), { note: 'A\nEntered by Barb', changed: false }, 'written once');
  assert.strictEqual(plan.noteWithDecision('', 'A').note, 'A');
});

test('6. the import checkpoint moves to just before the newest bill and never backwards', () => {
  const bills = [{ MetaData: { CreateTime: '2026-12-11T07:15:00-08:00' } }, { MetaData: { CreateTime: '2026-12-11T06:00:00-08:00' } }];
  assert.strictEqual(plan.nextCheckpoint('2026-12-01 00:00:00', bills), '2026-12-11 15:05:00');
  assert.strictEqual(plan.nextCheckpoint('2026-12-12 00:00:00', bills), '2026-12-12 00:00:00');
  assert.strictEqual(plan.nextCheckpoint('2026-12-01 00:00:00', []), '2026-12-01 00:00:00');
});

test('5. attachments: files only, the vendor PDF or picture first', () => {
  const list = plan.orderAttachments([
    { Id: '1', FileName: 'notes.txt', ContentType: 'text/plain' },
    { Id: '2', Note: 'a note, no file' },
    { Id: '3', FileName: 'invoice.pdf', ContentType: 'application/pdf' },
  ]);
  assert.deepStrictEqual(list.map((x) => x.Id), ['3', '1']);
});
