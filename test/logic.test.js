const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../logic.js');

const prefs = { items: { main: { currency: 'IDR', cash: 1000, since: '2026-12-10', sinceAt: 100 } } };
const make = o => L.read({ prefs, ...o });

test('lending is not spending and repayment is not income', () => {
  const d = make({
    'tx-2026-12': { items: { a: { type: 'in', amount: 500, date: '2026-12-11', at: 1 }, b: { type: 'out', amount: 200, date: '2026-12-12', at: 1 }, gone: null } },
    loans: { items: { l: { name: 'A', amount: 300, date: '2026-12-13', pays: [{ id: 'p', amount: 100, date: '2026-12-14' }] } } },
  });
  const m = L.month(d, '2026-12');
  assert.deepEqual([m.income, m.spent, m.left, m.lent, m.back], [500, 200, 300, 300, 100]);
  assert.deepEqual(L.totals(d), { cash: 1100, invest: 0, lent: 200, all: 1300 });
});

test('a write-off removes the debt without touching cash', () => {
  const loan = { name: 'A', amount: 300, date: '2026-12-13', pays: [] };
  const before = L.totals(make({ loans: { items: { l: loan } } }));
  const after = L.totals(make({ loans: { items: { l: { ...loan, forgiven: true } } } }));
  assert.equal(before.cash, after.cash);
  assert.equal(after.lent, 0);
});

test('cash ignores what happened before the balance was entered', () => {
  const tx = (date, at) => ({ 'tx-2026-12': { items: { a: { type: 'out', amount: 50, date, at } } } });
  assert.equal(L.cash(make(tx('2026-12-09', 999))), 1000);
  assert.equal(L.cash(make(tx('2026-12-10', 99))), 1000);
  assert.equal(L.cash(make(tx('2026-12-10', 101))), 950);
  const old = { name: 'A', amount: 300, date: '2026-12-20', offCash: true };
  assert.equal(L.cash(make({ loans: { items: { l: old } } })), 1000);
});

test('investment value is the last value plus later moves', () => {
  const inv = { items: { v: { name: 'Fund', moves: [{ amount: 100, date: '2026-12-11', at: 1 }, { amount: 50, date: '2026-12-15', at: 5 }, { amount: -30, date: '2026-12-20', at: 1 }], values: [{ value: 120, date: '2026-12-15', at: 4 }] } } };
  const d = make({ inv }), v = d.inv[0];
  assert.equal(L.valueAt(v, '2026-12-12'), 100);
  assert.equal(L.valueAt(v, '2026-12-15'), 170);
  const p = L.progress(v);
  assert.deepEqual([p.invested, p.value, p.gain, p.putIn], [120, 140, 20, 150]);
  assert.equal(L.cash(d), 880);
  // Until a new value is entered, buying or selling changes no gain.
  assert.equal(L.totals(d).all, 1020);
});

test('a plan lists every date that has come round', () => {
  const plan = o => L.read({ inv: { items: { v: { name: 'F', plan: { amount: 5, ...o } } } } }).inv[0].plan;
  const p = plan({ every: 'month', next: '2026-12-31', day: 31 });
  assert.deepEqual(L.planDue(p, '2026-12-30'), { dates: [], next: '2026-12-31' });
  assert.deepEqual(L.planDue(p, '2027-03-30'), { dates: ['2026-12-31', '2027-01-31', '2027-02-28'], next: '2027-03-31' });
  // Settling in February must not turn the 31st into the 28th for good.
  assert.equal(L.planDue(plan({ every: 'month', next: '2027-02-28', day: 31 }), '2027-02-28').next, '2027-03-31');
  assert.deepEqual(L.planDue(plan({ every: 'week', next: '2026-12-25' }), '2027-01-01'), { dates: ['2026-12-25', '2027-01-01'], next: '2027-01-08' });
  assert.equal(plan({ next: 'soon' }), null);
});

test('amounts follow the currency', () => {
  assert.equal(L.typeAmount('1500000', 'IDR'), '1.500.000');
  assert.equal(L.parseAmount('1.500.000', 'IDR'), 1500000);
  assert.equal(L.typeAmount('1234.567', 'USD'), '1,234.56');
  assert.equal(L.parseAmount('1.234,5', 'EUR'), 1234.5);
  for (const c of Object.keys(L.CUR)) assert.equal(L.parseAmount(L.showAmount(1234567, c), c), 1234567);
  assert.equal(L.parseAmount(L.showAmount(12.5, 'EUR'), 'EUR'), 12.5);
});

test('malformed data does not break reading', () => {
  const d = L.read({ 'tx-2026-12': { items: { a: { amount: 'x' }, b: 3 } }, loans: null, inv: { items: { v: { moves: 'no' } } }, junk: {} });
  assert.equal(d.tx[0].amount, 0);
  assert.equal(L.progress(d.inv[0]).pct, 0);
});

test('months and csv', () => {
  assert.equal(L.shiftMonth('2026-01', -1), '2025-12');
  const d = make({ 'tx-2026-12': { items: { a: { type: 'out', amount: 5, date: '2026-12-11', cat: '=SUM(A1)', note: 'a "b", c' } } } });
  assert.match(L.csv(d), /2026-12-11,Spending,5,'=SUM\(A1\),"a ""b"", c"/);
});
