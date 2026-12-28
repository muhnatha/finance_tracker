// Money rules, with no page code, so they can be tested with `npm test`.
//
// Stored shape: a map of documents, each { items: { id: record | null } }.
//   tx-YYYY-MM  income and spending of that month
//   loans       money lent to people
//   inv         investments
//   plan        one item per month, "YYYY-MM": income expected, how much of it to keep, and for each week a
//               spending limit (w1 to w5, null = shared out) a note (n1 to n5)
//               and how the limit is split, one field per category ("c1 Food": amount, null = removed)
//   prefs       one item, "main": currency and cash balance
// A null item is a deleted one (saving merges, so a key cannot be dropped).
(function (root) {
  'use strict';

  const num = v => (typeof v === 'number' && isFinite(v) ? v : 0);
  const str = v => (typeof v === 'string' ? v : '');
  const day = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '1970-01-01');
  const round = n => Math.round(n * 100) / 100;
  const sum = (list, f) => round(list.reduce((a, x) => a + f(x), 0));
  const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
  const byTime = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.at - b.at);

  function localDay(d = new Date()) {
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function shiftMonth(month, by) {
    const [y, m] = month.split('-').map(Number);
    return localDay(new Date(y, m - 1 + by, 1)).slice(0, 7);
  }

  // Turn stored documents into clean lists. Nothing in them is trusted to be well formed.
  function read(docs) {
    const out = { tx: [], loans: [], inv: [], plans: {}, prefs: null };
    const entry = x => ({ id: str(x.id), date: day(x.date), at: num(x.at) });
    const items = d => Object.entries((d && d.items) || {}).filter(([, v]) => v && typeof v === 'object');
    for (const [name, doc] of Object.entries(docs)) {
      if (/^tx-\d{4}-\d{2}$/.test(name)) {
        for (const [id, t] of items(doc)) {
          out.tx.push({ ...entry(t), id, doc: name, type: t.type === 'in' ? 'in' : 'out', amount: num(t.amount), cat: str(t.cat) || 'Other', note: str(t.note) });
        }
      } else if (name === 'loans') {
        for (const [id, l] of items(doc)) {
          out.loans.push({
            ...entry(l), id, name: str(l.name) || 'Someone', amount: num(l.amount), due: l.due ? day(l.due) : '', note: str(l.note),
            offCash: l.offCash === true, forgiven: l.forgiven === true,
            pays: list(l.pays).map(p => ({ ...entry(p), amount: num(p.amount) })).sort(byTime),
          });
        }
      } else if (name === 'inv') {
        for (const [id, v] of items(doc)) {
          out.inv.push({
            id, at: num(v.at), name: str(v.name) || 'Investment', kind: str(v.kind) || 'Other',
            moves: list(v.moves).map(m => ({ ...entry(m), amount: num(m.amount), offCash: m.offCash === true })).sort(byTime),
            values: list(v.values).map(x => ({ ...entry(x), value: num(x.value) })).sort(byTime),
          });
        }
      } else if (name === 'plan') {
        for (const [id, p] of items(doc)) {
          if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(id)) continue;
          out.plans[id] = {
            income: Math.max(0, num(p.income)), save: Math.max(0, num(p.save)),
            weeks: [1, 2, 3, 4, 5].map(i => ({ limit: typeof p['w' + i] === 'number' ? Math.max(0, num(p['w' + i])) : null, note: str(p['n' + i]),
              split: Object.entries(p).filter(([k, v]) => k.startsWith(`c${i} `) && num(v) > 0).map(([k, v]) => ({ cat: k.slice(3), amount: v })).sort((a, b) => b.amount - a.amount) })),
          };
        }
      } else if (name === 'prefs') {
        const p = doc && doc.items && doc.items.main;
        if (p) out.prefs = { currency: str(p.currency) || 'USD', cash: num(p.cash), since: day(p.since), sinceAt: num(p.sinceAt) };
      }
    }
    out.tx.sort((a, b) => byTime(b, a));
    return out;
  }

  // ---- Loans ----
  const repaid = l => sum(l.pays, p => p.amount);
  const remaining = l => round(Math.max(0, l.amount - repaid(l)));
  const owed = l => (l.forgiven ? 0 : remaining(l));

  // ---- Investments. A move is money put in (+) or taken out (-); a value is what it was worth. ----
  function investedAt(v, date = '9999') {
    return sum(v.moves.filter(m => m.date <= date), m => m.amount);
  }
  // The last value entered, plus any money moved since then.
  function valueAt(v, date = '9999') {
    const last = v.values.filter(x => x.date <= date).at(-1);
    const moves = v.moves.filter(m => m.date <= date && (!last || byTime(m, last) > 0));
    return round((last ? last.value : 0) + sum(moves, m => m.amount));
  }
  function progress(v) {
    const invested = investedAt(v), value = valueAt(v), gain = round(value - invested);
    const putIn = sum(v.moves.filter(m => m.amount > 0), m => m.amount);
    return { invested, value, gain, putIn, pct: putIn ? (gain / putIn) * 100 : 0, checked: v.values.length ? v.values.at(-1).date : '' };
  }
  function history(invs, today) {
    const dates = new Set();
    for (const v of invs) for (const x of [...v.moves, ...v.values]) dates.add(x.date);
    if (dates.size) dates.add(today);
    return [...dates].filter(d => d <= today).sort().map(date => ({ date, invested: sum(invs, v => investedAt(v, date)), value: sum(invs, v => valueAt(v, date)) }));
  }

  // ---- Cash: the balance the user stated, plus everything recorded as happening after that. ----
  function cash(data) {
    const p = data.prefs;
    if (!p) return 0;
    const after = x => x.date > p.since || (x.date === p.since && x.at > p.sinceAt);
    let n = p.cash;
    for (const t of data.tx) if (after(t)) n += t.type === 'in' ? t.amount : -t.amount;
    for (const l of data.loans) {
      if (after(l) && !l.offCash) n -= l.amount;
      for (const x of l.pays) if (after(x)) n += x.amount;
    }
    for (const v of data.inv) for (const m of v.moves) if (after(m) && !m.offCash) n -= m.amount;
    return round(n);
  }
  // What the cash balance was at the end of a day, worked back or forward from the balance the user stated.
  function cashAt(data, date) {
    const p = data.prefs;
    if (!p) return 0;
    const after = x => x.date > p.since || (x.date === p.since && x.at > p.sinceAt);
    const flows = [
      ...data.tx.map(t => ({ ...t, n: t.type === 'in' ? t.amount : -t.amount })),
      ...data.loans.flatMap(l => [{ ...l, n: -l.amount }, ...l.pays.map(x => ({ ...x, n: x.amount }))]),
      ...data.inv.flatMap(v => v.moves.map(m => ({ ...m, n: -m.amount }))),
    ];
    let n = p.cash;
    for (const f of flows) {
      if (after(f)) { if (f.date <= date && !f.offCash) n += f.n; }
      else if (f.date > date) n -= f.n;
    }
    return round(n);
  }
  function worthAt(data, date) {
    const lent = sum(data.loans.filter(l => l.date <= date && !l.forgiven), l => Math.max(0, l.amount - sum(l.pays.filter(x => x.date <= date), x => x.amount)));
    return round(cashAt(data, date) + sum(data.inv, v => valueAt(v, date)) + lent);
  }
  // The day the first record was entered. Before it there is nothing to go on. At most a year back.
  function startDay(data, today) {
    const ats = [data.prefs && data.prefs.sinceAt, ...[...data.tx, ...data.loans, ...data.loans.flatMap(l => l.pays), ...data.inv.flatMap(v => [...v.moves, ...v.values])].map(x => x.at)].filter(Boolean);
    const first = ats.length ? localDay(new Date(Math.min(...ats))) : today, year = shiftMonth(today.slice(0, 7), -12) + '-01';
    return first > today ? today : first < year ? year : first;
  }
  function worthHistory(data, today) {
    const start = startDay(data, today), dates = new Set([start, today]);
    for (const x of [...data.tx, ...data.loans, ...data.loans.flatMap(l => l.pays), ...data.inv.flatMap(v => [...v.moves, ...v.values])]) if (x.date > start && x.date < today) dates.add(x.date);
    return [...dates].sort().map(date => ({ date, total: worthAt(data, date) }));
  }
  const daysIn = m => { const [y, n] = m.split('-').map(Number); return new Date(y, n, 0).getDate(); };
  // Spending added up day by day, this month beside last month.
  function pace(data, today) {
    const m = today.slice(0, 7), prev = shiftMonth(m, -1), day = Number(today.slice(8));
    const upTo = (month, d) => sum(data.tx.filter(t => t.type === 'out' && t.date.slice(0, 7) === month && Number(t.date.slice(8)) <= d), t => t.amount);
    const spent = upTo(m, day);
    // Averaged over the days there are records for, when tracking began partway through the month.
    const first = [startDay(data, today), ...data.tx.map(t => t.date)].filter(d => d.slice(0, 7) <= m).sort()[0];
    const counted = first.slice(0, 7) === m ? Math.max(1, day - Number(first.slice(8)) + 1) : day, perDay = spent / counted;
    return {
      spent, before: upTo(prev, day), counted, perDay: round(perDay), expected: round(spent + perDay * (daysIn(m) - day)),
      days: Array.from({ length: Math.max(daysIn(m), daysIn(prev)) }, (_, i) => ({ day: i + 1, now: i < day ? upTo(m, i + 1) : null, last: i < daysIn(prev) ? upTo(prev, i + 1) : null })),
    };
  }
  // ---- The plan for a month. It is only compared with entries, and never changes a balance. ----
  // Weeks are days 1-7, 8-14, 15-21, 22-28 and whatever is left. Weeks without a limit of their own share,
  // by their number of days, what the others leave.
  function plan(data, m, today) {
    const p = data.plans[m];
    if (!p) return null;
    const last = daysIn(m), unit = 10 ** cur(data.prefs && data.prefs.currency)[1], pad = n => String(n).padStart(2, '0');
    const weeks = p.weeks.map((w, i) => ({ ...w, n: i + 1, from: i * 7 + 1, to: Math.min(i * 7 + 7, last) })).filter(w => w.from <= last);
    const budget = round(p.income - p.save), free = weeks.filter(w => w.limit === null), days = free.reduce((a, w) => a + w.to - w.from + 1, 0);
    const rest = Math.max(0, round(budget - sum(weeks, w => w.limit || 0)));
    let seen = 0, given = 0;
    for (const w of weeks) {
      w.shared = w.limit === null;
      if (w.shared) {
        // Rounded as a running total, so the weeks add up to exactly what there was.
        seen += w.to - w.from + 1;
        const upTo = seen === days ? rest : Math.floor((rest * seen / days) * unit) / unit;
        w.limit = round(upTo - given); given = upTo;
      }
      const a = `${m}-${pad(w.from)}`, b = `${m}-${pad(w.to)}`;
      const tx = data.tx.filter(t => t.type === 'out' && t.date >= a && t.date <= b);
      w.spent = sum(tx, t => t.amount);
      w.parts = w.split.map(x => { const spent = sum(tx.filter(t => t.cat === x.cat), t => t.amount); return { cat: x.cat, limit: x.amount, spent, left: round(x.amount - spent) }; });
      // Spending in categories the split doesn't mention, and how much of the limit isn't split (below 0: too much is).
      w.other = round(w.spent - sum(w.parts, x => x.spent));
      w.unsplit = round(w.limit - sum(w.parts, x => x.limit));
      w.left = round(w.limit - w.spent);
      w.when = b < today ? 'past' : a > today ? 'ahead' : 'now';
      if (w.when === 'now') w.daysLeft = w.to - Number(today.slice(8)) + 1;
    }
    const limit = sum(weeks, w => w.limit), spent = sum(weeks, w => w.spent);
    const cats = [...new Set(weeks.flatMap(w => w.split.map(x => x.cat)))].map(cat => {
      const limit = sum(weeks.flatMap(w => w.split), x => (x.cat === cat ? x.amount : 0)), spent = sum(data.tx.filter(t => t.type === 'out' && t.cat === cat && t.date.slice(0, 7) === m), t => t.amount);
      return { cat, limit, spent, left: round(limit - spent) };
    }).sort((a, b) => b.limit - a.limit);
    // gap: above 0 the weeks add up to more than the budget, below 0 some of it isn't in any week.
    return { income: p.income, save: p.save, budget, weeks, cats, limit, spent, left: round(limit - spent), gap: round(limit - budget), week: weeks.find(w => w.when === 'now') };
  }
  function totals(data) {
    const c = cash(data), invest = sum(data.inv, v => valueAt(v)), lent = sum(data.loans, owed);
    return { cash: c, invest, lent, all: round(c + invest + lent) };
  }

  // Lending and investing are reported beside income and spending, never inside them.
  function month(data, m) {
    const inM = x => x.date.slice(0, 7) === m;
    const tx = data.tx.filter(inM);
    const cats = type => {
      const o = new Map();
      for (const t of tx) if (t.type === type) o.set(t.cat, round((o.get(t.cat) || 0) + t.amount));
      return [...o].map(([cat, amount]) => ({ cat, amount })).sort((a, b) => b.amount - a.amount);
    };
    const income = sum(tx.filter(t => t.type === 'in'), t => t.amount);
    const spent = sum(tx.filter(t => t.type === 'out'), t => t.amount);
    const moves = data.inv.flatMap(v => v.moves).filter(inM);
    return {
      tx, income, spent, left: round(income - spent), inCats: cats('in'), outCats: cats('out'),
      lent: sum(data.loans.filter(inM), l => l.amount),
      back: sum(data.loans.flatMap(l => l.pays).filter(inM), p => p.amount),
      invested: sum(moves.filter(x => x.amount > 0), x => x.amount),
      withdrawn: -sum(moves.filter(x => x.amount < 0), x => x.amount) || 0,
    };
  }

  // ---- Typing amounts the way the currency writes them (1.500.000 or 1,500,000.50) ----
  const CUR = {
    IDR: ['id-ID', 0, 'Indonesian rupiah'], MYR: ['en-MY', 2, 'Malaysian ringgit'], SGD: ['en-SG', 2, 'Singapore dollar'],
    USD: ['en-US', 2, 'US dollar'], EUR: ['de-DE', 2, 'Euro'], GBP: ['en-GB', 2, 'British pound'], AUD: ['en-AU', 2, 'Australian dollar'],
    JPY: ['ja-JP', 0, 'Japanese yen'], INR: ['en-IN', 2, 'Indian rupee'], PHP: ['en-PH', 2, 'Philippine peso'], THB: ['en-US', 2, 'Thai baht'],
  };
  const cur = code => CUR[code] || CUR.USD;
  const decimalMark = code => (cur(code)[0] === 'de-DE' || cur(code)[0] === 'id-ID' ? ',' : '.');
  function parseAmount(text, code) {
    const d = decimalMark(code);
    const s = [...String(text)].filter(c => /\d/.test(c) || c === d).join('').replace(d, '.');
    const n = Number(s);
    return s && isFinite(n) ? round(n) : 0;
  }
  function typeAmount(text, code) {
    const [loc, dec] = cur(code), d = decimalMark(code);
    const clean = [...String(text)].filter(c => /\d/.test(c) || (dec && c === d)).join('').slice(0, 16);
    if (!clean) return '';
    const [a, ...b] = clean.split(d);
    return new Intl.NumberFormat(loc).format(Number(a || 0)) + (b.length ? d + b.join('').slice(0, dec) : '');
  }
  const showAmount = (n, code) => typeAmount(String(n).replace('.', decimalMark(code)), code);

  function csv(data) {
    // A leading = + - @ would run as a formula when a spreadsheet opens the file.
    const cell = v => {
      const s = typeof v === 'number' ? String(v) : String(v).replace(/^([=+\-@\t\r])/, "'$1");
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [];
    for (const t of data.tx) rows.push([t.date, t.type === 'in' ? 'Income' : 'Spending', t.amount, t.cat, t.note]);
    for (const l of data.loans) {
      rows.push([l.date, 'Lent', l.amount, l.name, l.note]);
      for (const p of l.pays) rows.push([p.date, 'Got back', p.amount, l.name, '']);
    }
    for (const v of data.inv) {
      for (const m of v.moves) rows.push([m.date, m.amount < 0 ? 'Taken out of investment' : 'Invested', Math.abs(m.amount), v.name, v.kind]);
      for (const x of v.values) rows.push([x.date, 'Investment value', x.value, v.name, v.kind]);
    }
    rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return [['Date', 'Type', 'Amount', 'Category or name', 'Note'], ...rows].map(r => r.map(cell).join(',')).join('\n');
  }

  const api = { CUR, cur, localDay, shiftMonth, read, repaid, remaining, owed, investedAt, valueAt, progress, history, cash, cashAt, worthAt, startDay, worthHistory, pace, plan, totals, month, parseAmount, typeAmount, showAmount, csv, round, sum };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(globalThis);
