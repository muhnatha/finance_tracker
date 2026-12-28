const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../merge.js');

const tx = (o = {}) => ({ type: 'out', amount: 10, cat: 'Food', note: '', date: '2026-12-01', at: 1, ...o });
const dec = items => ({ 'tx-2026-12': { items } });
const loan = (o = {}) => ({ loans: { items: { l: { name: 'A', amount: 100, note: '', pays: [], ...o } } } });

test('entries added on each side are all kept', () => {
  const base = dec({ a: tx() });
  const { docs, conflicts } = M.merge(base, dec({ a: tx(), b: tx({ note: 'phone' }) }), dec({ a: tx(), c: tx({ note: 'computer' }) }));
  assert.deepEqual(Object.keys(docs['tx-2026-12'].items).sort(), ['a', 'b', 'c']);
  assert.equal(conflicts.length, 0);
});

test('different fields of one record merge, the same field conflicts', () => {
  const ok = M.merge(loan(), loan({ note: 'x' }), loan({ amount: 200 }));
  assert.deepEqual([ok.docs.loans.items.l.note, ok.docs.loans.items.l.amount, ok.conflicts.length], ['x', 200, 0]);
  const { docs, conflicts } = M.merge(loan(), loan({ amount: 150 }), loan({ amount: 200 }));
  assert.equal(docs.loans.items.l.amount, 200);
  assert.deepEqual(conflicts, [{ doc: 'loans', id: 'l', mine: { amount: 150 }, theirs: { amount: 200 } }]);
  assert.equal(M.resolve(docs, conflicts[0], 'mine')[0][2].amount, 150);
});

test('repayments from both sides are kept and deleted ones stay deleted', () => {
  const p = id => ({ id, amount: 5, date: '2026-12-02', at: 1 });
  const { docs, conflicts } = M.merge(loan({ pays: [p('old')] }), loan({ pays: [p('m')] }), loan({ pays: [p('old'), p('t')] }));
  assert.deepEqual(docs.loans.items.l.pays.map(x => x.id).sort(), ['m', 't']);
  assert.equal(conflicts.length, 0);
});

test('a deletion carries over, unless the other side edited the record', () => {
  const base = dec({ a: tx() });
  assert.equal(M.merge(base, dec({ a: null }), base).docs['tx-2026-12'].items.a, null);
  const { docs, conflicts } = M.merge(base, dec({ a: null }), dec({ a: tx({ amount: 20 }) }));
  assert.equal(docs['tx-2026-12'].items.a.amount, 20);
  assert.equal(conflicts[0].deleted, 'mine');
  assert.deepEqual(M.resolve(docs, conflicts[0], 'mine'), [['tx-2026-12', 'a', null]]);
  assert.deepEqual(M.resolve(docs, conflicts[0], 'theirs'), []);
});

test('an emptied computer does not wipe the phone', () => {
  const all = { ...dec({ a: tx() }), ...loan() };
  assert.deepEqual(M.merge(all, all, {}).docs, all);
});

test('an entry moved to another month here and edited there comes out once', () => {
  const moved = { 'tx-2026-12': { items: { a: null } }, 'tx-2026-11': { items: { a: tx({ date: '2026-11-05' }) } } };
  const { docs, conflicts } = M.merge(dec({ a: tx() }), moved, dec({ a: tx({ note: 'x' }) }));
  assert.equal(docs['tx-2026-12'].items.a, null);
  assert.deepEqual(docs['tx-2026-11'].items.a, tx({ date: '2026-11-05', note: 'x' }));
  assert.equal(conflicts.length, 0);
});

test('choosing a conflicting date moves the entry to its month', () => {
  const at = (m, d) => ({ [m]: { items: { a: tx({ date: d }) } } });
  const { docs, conflicts } = M.merge(dec({ a: tx() }), { ...dec({ a: null }), ...at('tx-2026-11', '2026-11-05') }, { ...dec({ a: null }), ...at('tx-2026-10', '2026-10-05') });
  assert.deepEqual(M.resolve(docs, conflicts[0], 'mine').map(x => [x[0], x[2] && x[2].date]), [['tx-2026-11', '2026-11-05'], ['tx-2026-10', null]]);
});

test('the later cash correction wins whole, beside a currency change', () => {
  const p = o => ({ prefs: { items: { main: { currency: 'USD', cash: 1, since: '2026-12-01', sinceAt: 1, ...o } } } });
  const { docs, conflicts } = M.merge(p(), p({ cash: 5, since: '2026-12-03', sinceAt: 9 }), p({ cash: 7, sinceAt: 4, currency: 'IDR' }));
  assert.deepEqual(docs.prefs.items.main, { currency: 'IDR', cash: 5, since: '2026-12-03', sinceAt: 9 });
  assert.equal(conflicts.length, 0);
});

test('merging again changes nothing', () => {
  const one = M.merge(loan(), loan({ note: 'x' }), loan({ amount: 2 })).docs;
  assert.deepEqual(M.merge(loan(), loan({ note: 'x' }), one), { docs: one, conflicts: [] });
  assert.equal(M.differing(one, one), 0);
});

test('what arrives is cleaned', () => {
  const bad = JSON.parse('{"__proto__":{"items":{}},"other":{"items":{}},"loans":{"items":{"__proto__":{"x":1},"a b":{},"ok":{},"n":3}},"inv":4}');
  assert.deepEqual(M.clean(bad), { loans: { items: { ok: {} } } });
  assert.deepEqual(M.clean(null), {});
});

test('a plan changed on both devices merges week by week', () => {
  const p = o => ({ plan: { items: { '2026-12': { income: 100, save: 10, ...o } } } });
  assert.deepEqual(M.clean(p()), p());
  const { docs, conflicts } = M.merge(p({ w1: 5 }), p({ w1: null, n2: 'Rent' }), p({ w1: 5, w2: 40 }));
  assert.deepEqual(docs.plan.items['2026-12'], { income: 100, save: 10, w1: null, w2: 40, n2: 'Rent' });
  assert.equal(conflicts.length, 0);
  // Planned separately on each before they ever met.
  const both = M.merge({}, p({ w1: null }), p({ income: 200, w1: 7 }));
  assert.deepEqual(both.conflicts, [{ doc: 'plan', id: '2026-12', mine: { income: 100 }, theirs: { income: 200 } }]);
  assert.equal(both.docs.plan.items['2026-12'].w1, 7);
  assert.equal(M.resolve(both.docs, both.conflicts[0], 'mine')[0][2].income, 100);
});

test('a week split on both devices merges by category', () => {
  const p = o => ({ plan: { items: { '2026-12': { income: 100, ...o } } } });
  const { docs, conflicts } = M.merge(p({ 'c1 Food': 5, 'c1 Fun': 3 }), p({ 'c1 Food': 6, 'c1 Fun': null }), p({ 'c1 Food': 7, 'c1 Fun': 3, 'c1 Home': 9 }));
  assert.deepEqual(docs.plan.items['2026-12'], { income: 100, 'c1 Food': 7, 'c1 Fun': null, 'c1 Home': 9 });
  assert.deepEqual(conflicts, [{ doc: 'plan', id: '2026-12', mine: { 'c1 Food': 6 }, theirs: { 'c1 Food': 7 } }]);
});
