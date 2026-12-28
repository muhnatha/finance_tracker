// Three-way merge of two copies of the records, the way git merges branches:
// `base` is what both copies held when they last met, `mine` and `theirs` are the copies now.
// Whatever changed on one side only is taken. What changed on both to different things is a conflict:
// the merged copy holds `theirs` until someone chooses, and the choice is returned beside it.
(function (root) {
  'use strict';
  const DOC = /^(tx-\d{4}-\d{2}|loans|inv|plan|prefs)$/;
  const TX = /^tx-/;
  const LISTS = ['pays', 'moves', 'values'];
  const CASH = ['cash', 'since', 'sinceAt']; // one statement, never mixed from two sides

  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  // Text that is equal exactly when two values are, whatever the order of their keys.
  const text = v => JSON.stringify(v ?? null, (k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
  const same = (a, b) => a === b || text(a) === text(b);
  const keys = (...objs) => [...new Set(objs.flatMap(o => Object.keys(o || {})))].filter(k => k !== '__proto__');

  // Keep only what could be a record. Used on everything that arrives over the network.
  function clean(docs) {
    const out = {};
    for (const d of keys(isObj(docs) ? docs : {})) {
      if (!DOC.test(d) || !isObj(docs[d]) || !isObj(docs[d].items)) continue;
      const items = {};
      for (const id of keys(docs[d].items)) {
        const r = docs[d].items[id];
        if (/^[\w-]+$/.test(id) && (r === null || isObj(r))) items[id] = r;
      }
      out[d] = { items };
    }
    return out;
  }

  // Repayments, moves and values: lines added on either side are kept, lines deleted on either side go.
  function mergeList(base, mine, theirs) {
    const map = l => new Map((Array.isArray(l) ? l : []).map(x => [(x && x.id) || text(x), x]));
    const b = map(base), m = map(mine), t = map(theirs), out = [];
    for (const k of new Set([...t.keys(), ...m.keys()])) {
      if (m.has(k) && t.has(k)) out.push(same(t.get(k), b.get(k)) ? m.get(k) : t.get(k));
      else if (!b.has(k)) out.push(m.has(k) ? m.get(k) : t.get(k));
    }
    return out;
  }

  // Returns [record, conflict or null].
  function mergeRecord(base, mine, theirs, isPrefs) {
    // A deletion is stored as null. A record that is simply absent was never seen there, so it isn't deleted.
    if (mine === undefined) return [theirs, null];
    if (theirs === undefined) return [mine, null];
    if (same(mine, theirs) || same(mine, base)) return [theirs, null];
    if (same(theirs, base)) return [mine, null];
    if (!mine || !theirs) return [mine || theirs, { deleted: mine ? 'theirs' : 'mine' }];

    const b = base || {}, rec = {}, clash = { mine: {}, theirs: {} };
    // Of two corrected cash balances the later one is right.
    const cashFrom = isPrefs && (same(CASH.map(k => mine[k]), CASH.map(k => b[k])) ? theirs
      : same(CASH.map(k => theirs[k]), CASH.map(k => b[k])) ? mine : (mine.sinceAt || 0) > (theirs.sinceAt || 0) ? mine : theirs);
    for (const k of keys(theirs, mine)) {
      let v;
      if (cashFrom && CASH.includes(k)) v = cashFrom[k];
      else if (LISTS.includes(k)) v = mergeList(b[k], mine[k], theirs[k]);
      else if (same(mine[k], theirs[k]) || same(mine[k], b[k])) v = theirs[k];
      else if (same(theirs[k], b[k])) v = mine[k];
      else { v = theirs[k]; clash.mine[k] = mine[k] ?? null; clash.theirs[k] = theirs[k] ?? null; }
      if (v !== undefined) rec[k] = v;
    }
    return [rec, Object.keys(clash.mine).length ? clash : null];
  }

  // Income and spending sit in one document per month, and editing the date moves an entry between them.
  // They are merged as a single set, or an entry moved here and edited there would come out twice.
  function flatTx(docs) {
    const out = {};
    for (const d of keys(docs)) if (TX.test(d)) for (const id of keys(docs[d].items)) out[id] = docs[d].items[id] || out[id] || null;
    return out;
  }
  const monthDoc = r => (/^\d{4}-\d{2}-\d{2}$/.test(r.date) ? 'tx-' + r.date.slice(0, 7) : null);

  function merge(base, mine, theirs) {
    const docs = {}, conflicts = [];
    const each = (doc, b, m, t, put) => {
      for (const id of keys(t, m)) {
        const [rec, clash] = mergeRecord((b || {})[id], (m || {})[id], (t || {})[id], doc === 'prefs');
        put(id, rec);
        if (clash) conflicts.push({ doc, id, ...clash });
      }
    };
    for (const d of keys(theirs, mine)) {
      docs[d] = { items: {} };
      if (!TX.test(d)) each(d, base[d]?.items, mine[d]?.items, theirs[d]?.items, (id, r) => { docs[d].items[id] = r; });
      else for (const id of keys(theirs[d]?.items, mine[d]?.items)) docs[d].items[id] = null;
    }
    const held = id => keys(theirs, mine).find(d => TX.test(d) && (theirs[d]?.items[id] || mine[d]?.items[id]));
    each('tx', flatTx(base), flatTx(mine), flatTx(theirs), (id, r) => {
      if (r) (docs[monthDoc(r) || held(id)] ||= { items: {} }).items[id] = r;
    });
    return { docs, conflicts };
  }

  // What to save, as [document, id, record or null], once someone has chosen 'mine' or 'theirs'.
  function resolve(docs, c, side) {
    const doc = c.doc === 'tx' ? keys(docs).find(d => TX.test(d) && docs[d].items[c.id]) : c.doc;
    const now = docs[doc]?.items[c.id];
    if (!now) return [];
    if (c.deleted) return c.deleted === side ? [[doc, c.id, null]] : [];
    const rec = { ...now };
    for (const k of keys(c[side])) { if (c[side][k] === null) delete rec[k]; else rec[k] = c[side][k]; }
    const to = c.doc === 'tx' ? monthDoc(rec) || doc : doc;
    return to === doc ? [[doc, c.id, rec]] : [[to, c.id, rec], [doc, c.id, null]];
  }

  // How many records differ between two copies.
  function differing(a, b) {
    let n = 0;
    const count = (x, y) => { for (const id of keys(x, y)) if (!same((x || {})[id], (y || {})[id])) n++; };
    for (const d of keys(a, b)) if (!TX.test(d)) count(a[d]?.items, b[d]?.items);
    count(flatTx(a), flatTx(b));
    return n;
  }

  const api = { DOC, merge, resolve, clean, same, differing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Merge = api;
})(globalThis);
