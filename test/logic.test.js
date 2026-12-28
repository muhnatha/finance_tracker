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

test('past totals are worked back from the stated balance', () => {
  const tx = (type, amount, date, at) => ({ type, amount, date, at });
  const d = make({
    'tx-2026-12': { items: { a: tx('out', 200, '2026-12-08', 1), b: tx('in', 500, '2026-12-12', 1), c: tx('out', 50, '2026-12-14', 1) } },
    loans: { items: { l: { name: 'A', amount: 300, date: '2026-12-13', at: 1, pays: [{ id: 'p', amount: 100, date: '2026-12-15', at: 1 }] } } },
    inv: { items: { v: { name: 'F', moves: [{ amount: 100, date: '2026-12-09', at: 1, offCash: true }], values: [{ value: 130, date: '2026-12-15', at: 2 }] } } },
  });
  assert.deepEqual(['07', '08', '09', '10', '12', '13', '15'].map(x => L.cashAt(d, '2026-12-' + x)), [1300, 1100, 1000, 1000, 1500, 1200, 1250]);
  // Lending and investing move money without changing the total. Spending, income and gains change it.
  assert.deepEqual(['08', '09', '12', '13', '14', '15'].map(x => L.worthAt(d, '2026-12-' + x)), [1100, 1100, 1600, 1600, 1550, 1580]);
  assert.equal(L.worthAt(d, '2026-12-15'), L.totals(d).all);
  const hist = L.worthHistory(d, '2026-12-20');
  assert.deepEqual([hist[0].date, hist.at(-1)], ['2025-12-01', { date: '2026-12-20', total: 1580 }]);
});

test('spending pace compares with the same day last month', () => {
  const out = (amount, date) => ({ type: 'out', amount, date, at: 1 });
  const d = make({ 'tx-2026-03': { items: { a: out(10, '2026-03-02'), b: out(20, '2026-03-10') } }, 'tx-2026-02': { items: { c: out(5, '2026-02-01'), d: out(7, '2026-02-20') } } });
  const p = L.pace(d, '2026-03-10');
  assert.deepEqual([p.spent, p.before, p.perDay, p.expected, p.days.length], [30, 5, 3, 93, 31]);
  assert.deepEqual([p.days[1].now, p.days[10].now, p.days[27].last, p.days[28].last], [10, null, 12, null]);
  const late = L.read({ 'tx-2026-03': { items: { a: { ...out(60, '2026-03-26'), at: +new Date(2026, 2, 26, 9) } } } });
  const q = L.pace(late, '2026-03-28');
  assert.deepEqual([q.counted, q.perDay, q.expected], [3, 20, 120]);
});

test('a plan shares what is left over the weeks', () => {
  const out = (amount, date) => ({ type: 'out', amount, date, at: 1 });
  const d = make({
    plan: { items: { '2026-12': { income: 4000, save: 900, w1: 1000, n1: 'Rent', w2: null }, '2026-13': { income: 1 }, '2027-02': { income: 1000, save: 0, w5: 400 }, gone: null } },
    'tx-2026-12': { items: { a: out(1100, '2026-12-07'), b: out(100, '2026-12-08'), c: { ...out(50, '2026-12-08'), type: 'in' } } },
  });
  const p = L.plan(d, '2026-12', '2026-12-10');
  assert.deepEqual(p.weeks.map(w => [w.from, w.to, w.when]), [[1, 7, 'past'], [8, 14, 'now'], [15, 21, 'ahead'], [22, 28, 'ahead'], [29, 31, 'ahead']]);
  assert.equal(p.weeks[0].left, -100);
  // 2100 over 24 days, in whole rupiah, adding up exactly.
  assert.deepEqual(p.weeks.map(w => w.limit), [1000, 612, 613, 612, 263]);
  assert.deepEqual([p.limit, p.spent, p.left, p.gap, p.week.n, p.week.daysLeft], [3100, 1200, 1900, 0, 2, 5]);
  // A short February has no week 5, and its limit isn't counted.
  const feb = L.plan(d, '2027-02', '2026-12-10');
  assert.deepEqual([feb.weeks.length, feb.limit, feb.week], [4, 1000, undefined]);
  assert.equal(L.plan(d, '2026-11', '2026-12-10'), null);
  assert.deepEqual(Object.keys(d.plans), ['2026-12', '2027-02']);
  assert.equal(L.totals(d).all, 1000);
});

test('a plan whose weeks do not match the budget says by how much', () => {
  const of = o => L.plan(make({ plan: { items: { '2027-02': { income: 100, save: 0, ...o } } } }), '2027-02', '2027-02-01');
  assert.deepEqual([of({ w1: 150 }).gap, of({ w1: 150 }).weeks[1].limit], [50, 0]);
  assert.equal(of({ w1: 10, w2: 10, w3: 10, w4: 10 }).gap, -60);
});

test('a week split into categories is compared with spending on each', () => {
  const out = (amount, cat, date) => ({ type: 'out', amount, cat, date, at: 1 });
  const d = make({
    plan: { items: { '2027-02': { income: 4000, save: 0, w1: 1000, 'c1 Food': 600, 'c1 Eating out': 300, 'c1 Fun': null, 'c2 Food': 1200, 'c9 X': 5, 'c1 Bad': 'x' } } },
    'tx-2027-02': { items: { a: out(700, 'Food', '2027-02-03'), b: out(50, 'Fun', '2027-02-04'), c: out(100, 'Food', '2027-02-08') } },
  });
  const p = L.plan(d, '2027-02', '2027-02-05'), [one, two, three] = p.weeks;
  assert.deepEqual(one.parts, [{ cat: 'Food', limit: 600, spent: 700, left: -100 }, { cat: 'Eating out', limit: 300, spent: 0, left: 300 }]);
  assert.deepEqual([one.other, one.unsplit, two.unsplit, three.parts], [50, 100, -200, []]);
  assert.deepEqual(p.cats, [{ cat: 'Food', limit: 1800, spent: 800, left: 1000 }, { cat: 'Eating out', limit: 300, spent: 0, left: 300 }]);
});
