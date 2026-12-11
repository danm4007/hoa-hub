// What the app may send to Google Analytics: only the kind of page, never ids, tokens or Legal.
const test = require('node:test');
const assert = require('node:assert');

test('analytics page names hide ids and skip Legal and sign-in pages', async () => {
  const { analyticsPage } = await import('../client/src/analytics-path.mjs');
  assert.deepStrictEqual(analyticsPage('/a/1'), { path: '/a/:hoa', title: 'Home' });
  assert.deepStrictEqual(analyticsPage('/a/12/invoices/345'), { path: '/a/:hoa/invoices/:id', title: 'Invoices' });
  assert.deepStrictEqual(analyticsPage('/a/12/invoices/new?x=1#y'), { path: '/a/:hoa/invoices/new', title: 'Invoices' });
  assert.deepStrictEqual(analyticsPage('/a/1/dues/account/B-14'), { path: '/a/:hoa/dues/account/:id', title: 'Dues' });
  assert.deepStrictEqual(analyticsPage('/a/1/calendar/9/edit'), { path: '/a/:hoa/calendar/:id/edit', title: 'Calendar' });
  assert.deepStrictEqual(analyticsPage('/a/1/records/77'), { path: '/a/:hoa/records/:id', title: 'Records' });
  assert.strictEqual(analyticsPage('/a/1/legal'), null);
  assert.strictEqual(analyticsPage('/a/1/legal/5'), null);
  assert.strictEqual(analyticsPage('/a/1/legal/security'), null);
  assert.strictEqual(analyticsPage('/a/1/something-new'), null);
  for (const p of ['/', '/login', '/invite/abc123', '/reset/abc', '/signin/abc', '/lookup/abc', '/creator', '/setup']) assert.strictEqual(analyticsPage(p), null, p);
});
