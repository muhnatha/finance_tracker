{
  const L = window.Logic;
  const $ = id => document.getElementById(id);
  const h = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const main = $('main'), dlg = $('dlg');
  const DEFAULT_CATS = {
    out: ['Food', 'Transport', 'Home', 'Bills', 'Shopping', 'Health', 'Fun', 'Family', 'Education', 'Other'],
    in: ['Salary', 'Freelance', 'Business', 'Gift', 'Interest', 'Other'],
  };
  const KINDS = ['Mutual fund', 'Stocks', 'Gold', 'Crypto', 'Bonds', 'Deposit', 'Other'];
  const VIEWS = ['home', 'money', 'plan', 'invest', 'lent', 'setup'];

  let docs = {}, data = L.read({}), store = null, ready = false, seen = false, dead = false;
  const ui = { month: L.localDay().slice(0, 7), plan: L.localDay().slice(0, 7), type: '', q: '', inv: '' };
  let code = 'USD', charts = [];

  // ---------- formatting ----------
  const money = (n, opt = {}) => {
    const [loc, dec] = L.cur(code);
    return new Intl.NumberFormat(loc, { style: 'currency', currency: code, minimumFractionDigits: 0, maximumFractionDigits: dec, ...opt }).format(n);
  };
  const short = n => money(n, { notation: 'compact', maximumFractionDigits: 1 });
  const signed = n => (n > 0 ? '+' : '') + money(n);
  const toDate = d => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x || 1); };
  const date = d => toDate(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const monthName = (m, o = { month: 'long', year: 'numeric' }) => toDate(m).toLocaleDateString('en-GB', o);
  const pct = n => (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  const tone = n => (n > 0 ? 'good' : n < 0 ? 'bad' : '');
  const dot = c => `<i class="dot" style="background:var(--${c})"></i>`;
  const daysAgo = d => Math.round((toDate(L.localDay()) - toDate(d)) / 864e5);
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  // ---------- saving ----------
  let toastTimer;
  function toast(text, undo) {
    const t = $('toast');
    t.textContent = text;
    if (undo) {
      const b = document.createElement('button');
      b.className = 'text'; b.textContent = 'Undo';
      b.onclick = () => { t.hidden = true; undo(); };
      t.append(b);
    }
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, undo ? 8000 : 3500);
  }
  // Each change is [document, id, record or null]. Resolves true when saved.
  async function save(changes, said, undo) {
    if (!ready || dead) { toast('Not saved: your records haven’t loaded yet.'); return false; }
    try {
      const by = {};
      for (const [d, id, rec] of changes) (by[d] ||= {})[id] = rec;
      for (const d in by) await store.put(d, by[d]);
      if (said) toast(said, undo);
      return true;
    } catch (e) {
      toast(e && e.code === 'outdated' ? 'Not saved: the tracker was updated. Stop it and run npm start again.' : e && e.code === 'quota_exceeded' ? 'Not saved: storage is full.' : 'Not saved. Check your connection and try again.');
      return false;
    }
  }
  const raw = (d, id) => JSON.parse(JSON.stringify(docs[d].items[id]));
  const change = (d, id, rec, said) => { const old = raw(d, id); return save([[d, id, rec]], said, () => save([[d, id, old]], 'Put back')); };

  // ---------- dialog forms ----------
  let form = null;
  const FIELD = {
    money: f => `<label for="f-${f.id}">${h(f.label)}</label><input id="f-${f.id}" class="money" inputmode="decimal" autocomplete="off" placeholder="0" value="${h(f.value ? L.showAmount(f.value, code) : f.zero && f.value === 0 ? '0' : '')}" ${f.optional ? '' : 'required'}>`,
    text: f => `<label for="f-${f.id}">${h(f.label)}</label><input id="f-${f.id}" maxlength="120" autocomplete="off" value="${h(f.value || '')}" ${f.optional ? '' : 'required'}>`,
    date: f => `<label for="f-${f.id}">${h(f.label)}</label><input id="f-${f.id}" type="date" ${f.future ? '' : `max="${L.localDay()}"`} value="${h(f.value ?? (f.optional ? '' : L.localDay()))}" ${f.optional ? '' : 'required'}>`,
    select: f => `<label for="f-${f.id}">${h(f.label)}</label><select id="f-${f.id}">${f.options.map(([v, t]) => `<option value="${h(v)}" ${v === f.value ? 'selected' : ''}>${h(t)}</option>`).join('')}</select>`,
    chips: f => `<fieldset><legend>${h(f.label)}</legend><div class="chips">${f.options.map(([v, t], i) => `<label><input type="radio" id="f-${f.id}-${i}" name="${f.id}" value="${h(v)}" ${v === f.value ? 'checked' : ''} required>${h(t)}</label>`).join('')}</div></fieldset>`,
    check: f => `<label class="check"><input type="checkbox" id="f-${f.id}" ${f.value ? 'checked' : ''}><span>${h(f.label)}<span class="hint">${h(f.hint || '')}</span></span></label>`,
  };
  const splitRow = (i, cat, value) => `<div class="part">${cat === null ? `<input id="f-name-${i}" maxlength="40" autocomplete="off" placeholder="What for" aria-label="What for">` : `<label for="f-part-${i}">${h(cat)}</label>`}<input id="f-part-${i}" class="money" inputmode="decimal" autocomplete="off" placeholder="0" value="${value ? h(L.showAmount(value, code)) : ''}" ${cat === null ? 'aria-label="Amount"' : `data-cat="${h(cat)}"`}></div>`;
  FIELD.split = f => `<fieldset><legend>${h(f.label)}</legend><p id="splitleft" role="status"></p><div id="parts">${f.options.map((c, i) => splitRow(i, c, f.value[c])).join('')}</div><button type="button" class="text" id="addpart">Add something else</button></fieldset>`;
  // { category: amount } as typed. A new name that matches a category in other capitals means that category.
  function splitValues() {
    const o = {}, names = [...dlg.querySelectorAll('#parts [data-cat]')].map(e => e.dataset.cat);
    for (const row of dlg.querySelectorAll('.part')) {
      const e = row.querySelector('.money'), amount = L.parseAmount(e.value, code), typed = row.querySelector('[id^=f-name]')?.value.trim().replace(/\s+/g, ' ');
      const cat = e.dataset.cat ?? names.find(c => c.toLowerCase() === typed.toLowerCase()) ?? typed;
      if (amount) o[cat] = L.round((o[cat] || 0) + amount);
    }
    return o;
  }
  function openForm(f) {
    form = f;
    dlg.innerHTML = `<form class="stack" novalidate><h2 id="dlgtitle">${h(f.title)}</h2>${f.intro ? `<p class="soft">${h(f.intro)}</p>` : ''}
      ${f.fields.map(x => `<div>${FIELD[x.type](x)}${x.hint && x.type !== 'check' ? `<span class="hint">${h(x.hint)}</span>` : ''}${x.quick ? `<div class="chips">${x.quick.map(([t, v]) => `<button type="button" data-fill="${v}" data-to="f-${x.id}">${h(t)}</button>`).join('')}</div>` : ''}</div>`).join('')}
      <p id="formerr" class="bad" role="alert" hidden></p>
      <div class="row"><button class="main" id="formsave">${h(f.save || 'Save')}</button><button type="button" id="formclose">Cancel</button>${f.remove ? '<button type="button" class="text bad" id="formdel">Delete</button>' : ''}</div></form>`;
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
    const first = dlg.querySelector('input.money') || dlg.querySelector('input');
    if (first && !f.restored) first.focus();
  }
  function formValues() {
    const o = {};
    for (const x of form.fields) {
      const e = $('f-' + x.id);
      if (x.type === 'split') o[x.id] = splitValues();
      else if (x.type === 'chips') o[x.id] = dlg.querySelector(`[name="${x.id}"]:checked`)?.value || '';
      else if (x.type === 'check') o[x.id] = e.checked;
      else if (x.type === 'money') o[x.id] = L.parseAmount(e.value, code);
      else o[x.id] = e.value.trim();
      if (x.type === 'money') o[x.id + 'Given'] = e.value.trim() !== '';
      // A date nobody touched means "today" at the moment of saving.
      if (x.type === 'date' && !x.optional && x.value === undefined && !e.dataset.touched) o[x.id] = L.localDay();
    }
    return o;
  }
  dlg.addEventListener('input', e => {
    const t = e.target;
    if (t.type === 'date') t.dataset.touched = '1';
    if (t.classList.contains('money')) {
      const fromEnd = t.value.length - t.selectionStart;
      t.value = L.typeAmount(t.value, code);
      const at = Math.max(0, t.value.length - fromEnd);
      t.setSelectionRange(at, at);
    }
    form?.change?.(t);
  });
  dlg.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.fill) $(b.dataset.to).value = L.showAmount(Number(b.dataset.fill), code);
    if (b.id === 'addpart') { const i = dlg.querySelectorAll('.part').length; $('parts').insertAdjacentHTML('beforeend', splitRow(i, null)); $('f-name-' + i).focus(); }
    if (b.id === 'formclose') dlg.close();
    if (b.id === 'formdel') { const f = form; dlg.close(); f.remove(); }
  });
  dlg.addEventListener('close', () => { if (!dlg.open) form = null; }); // another may have opened already
  dlg.addEventListener('submit', async e => {
    e.preventDefault();
    const f = form, v = formValues(), err = $('formerr');
    let bad = '';
    for (const x of f.fields) {
      const el = $('f-' + x.id);
      if (bad || x.optional || x.type === 'check') continue;
      if (x.type === 'money' ? !(x.zero ? v[x.id + 'Given'] : v[x.id] > 0) : !v[x.id]) { bad = `Fill in “${x.label}”.`; el?.focus(); }
    }
    for (const x of f.fields) if (!bad && x.type === 'date' && !x.future && v[x.id] > L.localDay()) bad = 'The date can’t be in the future.';
    bad ||= f.check?.(v) || '';
    err.textContent = bad; err.hidden = !bad;
    if (bad) return;
    $('formsave').disabled = true;
    const ok = await f.submit(v);
    if (ok) { if (form === f) dlg.close(); } else if (form === f) $('formsave').disabled = false;
  });

  // ---------- forms for each kind of record ----------
  const catsFor = type => {
    const n = new Map();
    for (const t of data.tx) if (t.type === type) n.set(t.cat, (n.get(t.cat) || 0) + 1);
    const planned = type === 'out' ? Object.values(data.plans).flatMap(p => p.weeks.flatMap(w => w.split.map(x => x.cat))) : [];
    return [...new Set([...DEFAULT_CATS[type], ...n.keys(), ...planned])].sort((a, b) => (n.get(b) || 0) - (n.get(a) || 0));
  };
  const F = {
    tx(id, preset) {
      const t = id && data.tx.find(x => x.id === id);
      const v = preset || t || { type: 'out' };
      openForm({
        kind: ['tx', id || ''], title: t ? 'Edit entry' : 'Add income or spending', restored: !!preset?.switched,
        fields: [
          { id: 'type', type: 'chips', label: 'Which way did it go?', options: [['out', 'Spending'], ['in', 'Income']], value: v.type },
          { id: 'amount', type: 'money', label: 'Amount', value: v.amount },
          { id: 'cat', type: 'chips', label: 'Category', options: [...catsFor(v.type).map(c => [c, c]), ['+new', 'New category']], value: v.cat },
          { id: 'newcat', type: 'text', label: 'Name of the new category', optional: true },
          { id: 'note', type: 'text', label: 'Note (optional)', value: v.note, optional: true },
          { id: 'date', type: 'date', label: 'Date', value: v.date },
        ],
        change(el) {
          if (el.name === 'type') { const now = formValues(); F.tx(id, { ...now, cat: '', date: $('f-date').dataset.touched || t ? now.date : undefined, switched: true }); }
          if (el.name === 'cat') { this.sync(); if (el.value === '+new') $('f-newcat').focus(); }
        },
        sync() { $('f-newcat').parentElement.hidden = dlg.querySelector('[name=cat]:checked')?.value !== '+new'; },
        check: o => (o.cat === '+new' && !o.newcat ? 'Name the new category.' : ''),
        submit(o) {
          const doc = 'tx-' + o.date.slice(0, 7), key = t ? t.id : newId();
          const rec = { type: o.type, amount: o.amount, cat: o.cat === '+new' ? o.newcat : o.cat, note: o.note, date: o.date, at: t ? t.at : Date.now() };
          const list = [[doc, key, rec]];
          if (t && t.doc !== doc) list.push([t.doc, key, null]);
          return save(list, t ? 'Changes saved' : `${o.type === 'in' ? 'Income' : 'Spending'} of ${money(o.amount)} saved`);
        },
        remove: t && (() => change(t.doc, t.id, null, 'Entry deleted')),
      });
      form.sync();
    },
    loan(id) {
      const l = id && data.loans.find(x => x.id === id);
      openForm({
        kind: ['loan', id || ''], title: l ? `Edit loan to ${l.name}` : 'Lend money', intro: l ? '' : 'This is tracked apart from spending, because it’s still yours.',
        fields: [
          { id: 'amount', type: 'money', label: 'How much', value: l?.amount },
          { id: 'name', type: 'text', label: 'Who to', value: l?.name },
          { id: 'date', type: 'date', label: 'When you lent it', value: l?.date },
          { id: 'due', type: 'date', label: 'Expected back by (optional)', value: l?.due || '', optional: true, future: true },
          { id: 'note', type: 'text', label: 'Note (optional)', value: l?.note, optional: true },
          { id: 'cash', type: 'check', label: 'Take it out of my cash balance', value: !l?.offCash, hint: 'Untick if the money had already left before you entered your cash balance.' },
        ],
        check: o => (l && o.amount < L.repaid(l) ? `${money(L.repaid(l))} has already come back, so the loan can’t be smaller than that.` : ''),
        submit(o) {
          const base = l ? raw('loans', id) : { pays: [], forgiven: false, at: Date.now() };
          return save([['loans', id || newId(), { ...base, name: o.name, amount: o.amount, date: o.date, due: o.due, note: o.note, offCash: !o.cash }]], l ? 'Changes saved' : `Loan to ${o.name} saved`);
        },
        remove: l && (() => change('loans', id, null, `Loan to ${l.name} deleted`)),
      });
    },
    pay(id) {
      const l = data.loans.find(x => x.id === id), left = L.remaining(l);
      openForm({
        kind: ['pay', id], title: `${l.name} paid you back`, intro: `${money(left)} of ${money(l.amount)} is still out.`,
        fields: [
          { id: 'amount', type: 'money', label: 'How much came back', quick: [['All of it', left], ['Half', L.round(left / 2)]] },
          { id: 'date', type: 'date', label: 'When' },
        ],
        check: o => (o.amount > left ? `Only ${money(left)} is still out.` : ''),
        submit(o) {
          const old = raw('loans', id);
          return save([['loans', id, { ...old, pays: [...(old.pays || []), { id: newId(), amount: o.amount, date: o.date, at: Date.now() }] }]], `${money(o.amount)} back from ${l.name}`, () => save([['loans', id, old]], 'Put back'));
        },
      });
    },
    inv(id) {
      const v = id && data.inv.find(x => x.id === id);
      openForm({
        kind: ['inv', id || ''], title: v ? `Edit ${v.name}` : 'Add an investment',
        fields: [
          { id: 'name', type: 'text', label: 'Name', value: v?.name, hint: v ? '' : 'Whatever you call it, such as the fund, the stock or “gold”.' },
          { id: 'kind', type: 'select', label: 'Kind', options: [...new Set([...KINDS, ...(v ? [v.kind] : [])])].map(k => [k, k]), value: v?.kind || KINDS[0] },
          ...(v ? [] : [
            { id: 'amount', type: 'money', label: 'Money you’ve put in so far', hint: 'What you paid, not what it’s worth.' },
            { id: 'worth', type: 'money', label: 'What it’s worth now (optional)', optional: true, hint: 'Look it up in the app where you hold it. If you’ve only just bought it, leave this empty.' },
            { id: 'date', type: 'date', label: 'When you put it in', hint: 'If it was several times, the first is close enough.' },
            { id: 'cash', type: 'check', label: 'Take it out of my cash balance', value: true, hint: 'Untick if the money had already left before you entered your cash balance.' },
          ]),
        ],
        submit(o) {
          const now = Date.now();
          const rec = v ? { ...raw('inv', id), name: o.name, kind: o.kind } : {
            name: o.name, kind: o.kind, at: now,
            moves: [{ id: newId(), amount: o.amount, date: o.date, at: now, offCash: !o.cash }],
            values: o.worthGiven ? [{ id: newId(), value: o.worth, date: L.localDay(), at: now + 1 }] : [],
          };
          return save([['inv', id || newId(), rec]], v ? 'Changes saved' : `${o.name} added`);
        },
        remove: v && (() => change('inv', id, null, `${v.name} deleted`)),
      });
    },
    value(id) {
      const v = data.inv.find(x => x.id === id), p = L.progress(v);
      addTo(id, 'values', {
        kind: ['value', id], title: `What is ${v.name} worth now?`, intro: `Last known: ${money(p.value)}. You’ve put in ${money(p.invested)}.`,
        fields: [{ id: 'amount', type: 'money', label: 'Total value today', zero: true, hint: 'The full amount shown where you hold it, not only the change.' }, { id: 'date', type: 'date', label: 'As of' }],
      }, o => ({ value: o.amount }), o => `${v.name} is now ${money(o.amount)}`);
    },
    put(id) {
      const v = data.inv.find(x => x.id === id);
      addTo(id, 'moves', {
        kind: ['put', id], title: `Put more into ${v.name}`,
        fields: [{ id: 'amount', type: 'money', label: 'Amount added' }, { id: 'date', type: 'date', label: 'When' }],
      }, o => ({ amount: o.amount }), o => `${money(o.amount)} added to ${v.name}`);
    },
    take(id) {
      const v = data.inv.find(x => x.id === id), worth = L.valueAt(v);
      addTo(id, 'moves', {
        kind: ['take', id], title: `Take money out of ${v.name}`, intro: `It’s worth ${money(worth)}. If you’re getting a different amount for all of it, update the value first.`,
        fields: [{ id: 'amount', type: 'money', label: 'Amount you received', quick: worth > 0 ? [['All of it', worth]] : null }, { id: 'date', type: 'date', label: 'When' }],
        check: o => (o.amount > worth ? `That’s more than the ${money(worth)} it’s worth. Update the value first.` : ''),
      }, o => ({ amount: -o.amount }), o => `${money(o.amount)} taken out of ${v.name}`);
    },
    plan(m) {
      const p = data.plans[m], before = L.month(data, L.shiftMonth(m, -1)).income;
      openForm({
        kind: ['plan', m], title: `Plan for ${monthName(m)}`, intro: 'What you don’t keep is shared out over the weeks. A plan never changes your balances.',
        fields: [
          { id: 'income', type: 'money', label: 'Income you expect', value: p?.income, hint: 'If none is coming, enter what you’ll use from your savings.', quick: before ? [[`Same as ${monthName(L.shiftMonth(m, -1), { month: 'long' })}`, before]] : null },
          { id: 'save', type: 'money', label: 'How much of it to keep (optional)', value: p?.save, optional: true, hint: 'Money you invest or lend counts as kept.' },
        ],
        check: o => (o.save > o.income ? 'You can’t keep more than the income you expect.' : ''),
        submit(o) {
          const old = p ? raw('plan', m) : null;
          return save([['plan', m, { ...old, income: o.income, save: o.save }]], 'Plan saved', () => save([['plan', m, old]], 'Put back'));
        },
        remove: p && (() => change('plan', m, null, 'Plan deleted')),
      });
    },
    week(id) {
      const [m, i] = id.split('_'), n = Number(i), plan = data.plans[m], w = plan.weeks[n - 1], today = L.localDay();
      // What this week gets when it has no limit of its own.
      const share = L.plan({ ...data, plans: { [m]: { ...plan, weeks: plan.weeks.map(x => (x === w ? { ...x, limit: null } : x)) } } }, m, today).weeks[n - 1].limit;
      const now = Object.fromEntries(w.split.map(x => [x.cat, x.amount]));
      openForm({
        kind: ['week', id], title: `Week ${n}, ${weekDays(m, L.plan(data, m, today).weeks[n - 1])}`,
        fields: [
          { id: 'limit', type: 'money', label: 'Most to spend this week (optional)', optional: true, zero: true, value: w.limit ?? undefined, hint: `Leave it empty to share out what the other weeks leave, now ${money(share)}.` },
          { id: 'split', type: 'split', label: 'What it’s for', optional: true, options: [...new Set([...Object.keys(now), ...catsFor('out')])], value: now },
          { id: 'note', type: 'text', label: 'What’s coming up (optional)', value: w.note, optional: true, hint: 'Such as rent, a bill or a birthday.' },
          ...(n < 4 ? [{ id: 'all', type: 'check', label: 'Use this split for the later weeks too', hint: 'Replaces the split they have. The short last week, from day 29, stays as it is.' }] : []),
        ],
        change() { this.sync(); },
        sync() {
          const e = $('f-limit'), limit = e.value.trim() ? L.parseAmount(e.value, code) : share, left = L.round(limit - L.sum(Object.values(splitValues()), x => x)), t = $('splitleft');
          t.textContent = left < 0 ? `${money(-left)} more than the ${money(limit)} for this week` : left ? `${money(left)} of ${money(limit)} still to split` : `All ${money(limit)} is split`;
          t.className = left < 0 ? 'bad' : 'soft';
        },
        check: o => ('' in o.split ? 'Say what each amount is for.' : ''),
        submit(o) {
          const rec = { ...raw('plan', m), ['w' + n]: o.limitGiven ? o.limit : null, ['n' + n]: o.note };
          for (let k = n; k <= (o.all ? 4 : n); k++) {
            for (const f in rec) if (f.startsWith(`c${k} `)) rec[f] = null;
            for (const c in o.split) rec[`c${k} ${c}`] = o.split[c];
          }
          return change('plan', m, rec, o.all ? `Weeks ${n} to 4 saved` : `Week ${n} saved`);
        },
      });
      form.sync();
    },
    cash() {
      openForm({
        kind: ['cash', ''], title: 'Correct my cash balance', intro: 'Enter what you have right now, in bank, e-wallet and pocket together. Your entries stay as they are.',
        fields: [{ id: 'amount', type: 'money', label: 'Cash I have now', zero: true, value: Math.max(0, L.cash(data)) }],
        submit: o => change('prefs', 'main', { currency: code, cash: o.amount, since: L.localDay(), sinceAt: Date.now() }, 'Cash balance updated'),
      });
    },
  };
  function addTo(id, list, f, make, said) {
    openForm({
      ...f, submit(o) {
        const old = raw('inv', id);
        const rec = { ...old, [list]: [...(old[list] || []), { id: newId(), date: o.date, at: Date.now(), ...make(o) }] };
        return save([['inv', id, rec]], said(o), () => save([['inv', id, old]], 'Put back'));
      },
    });
  }

  // ---------- light and dark ----------
  const THEME = 'finance-tracker-theme', root = document.documentElement, deviceDark = matchMedia('(prefers-color-scheme: dark)');
  const theme = () => root.dataset.theme || '';
  const isDark = () => (theme() || (deviceDark.matches ? 'dark' : 'light')) === 'dark';
  const barColour = () => { document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor; };
  function setTheme(t) {
    if (t) root.dataset.theme = t; else delete root.dataset.theme;
    try { if (t) localStorage.setItem(THEME, t); else localStorage.removeItem(THEME); } catch { /* lasts until the page closes */ }
    barColour(); render();
  }
  deviceDark.addEventListener('change', () => { barColour(); render(); });
  barColour();
  const themeButton = () => `<button class="icon" id="themebutton" data-theme-to="${isDark() ? 'light' : 'dark'}" aria-label="Switch to ${isDark() ? 'light' : 'dark'} mode" title="Switch to ${isDark() ? 'light' : 'dark'} mode"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle" aria-hidden="true">${isDark() ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>' : '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>'}</svg></button>`;

  // ---------- computer and phone ----------
  const LABEL = { amount: 'Amount', name: 'Name', date: 'Date', due: 'Expected back by', note: 'Note', cat: 'Category', type: 'Type', kind: 'Kind', forgiven: 'Written off', offCash: 'Left out of cash', currency: 'Currency',
    income: 'Expected income', save: 'Amount to keep', ...Object.fromEntries([1, 2, 3, 4, 5].flatMap(i => [['w' + i, `Week ${i} limit`], ['n' + i, `Week ${i} note`]])) };
  const showField = (k, v) => (v === null || v === '' ? 'empty' : /^(amount|income|save|w\d|c\d .+)$/.test(k) ? money(v) : k === 'date' || k === 'due' ? date(String(v)) : k === 'type' ? (v === 'in' ? 'Income' : 'Spending') : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));
  function conflictCards() {
    const list = store.conflicts?.() || [];
    if (!list.length) return '';
    return `<section class="band" style="padding-bottom:0"><h2>Changed on both devices</h2><p class="soft" style="margin:8px 0 16px">Everything else is merged. Choose which version to keep. Until you do, ${list.some(c => c.deleted) ? 'the computer’s version is used and deleted records are kept' : 'the computer’s version is used'}.</p>${list.map((c, i) => {
      const doc = c.doc === 'tx' ? data.tx : c.doc === 'loans' ? data.loans : c.doc === 'inv' ? data.inv : [];
      const rec = doc.find(x => x.id === c.id), what = c.doc === 'plan' ? `Plan for ${monthName(c.id)}` : c.doc === 'prefs' ? 'Settings' : rec ? rec.name || rec.note || rec.cat : 'A deleted record';
      const side = s => (c.deleted ? (c.deleted === s ? 'Deleted' : 'Edited') : Object.entries(c[s]).map(([k, v]) => `${LABEL[k] || k.replace(/^c(\d) /, 'Week $1, ')}: ${showField(k, v)}`).join(', '));
      return `<article class="record stack"><h3>${h(what)}</h3><div class="keys clash"><div><span class="soft">This phone</span><b>${h(side('mine'))}</b></div><div><span class="soft">Computer</span><b>${h(side('theirs'))}</b></div></div>
        <div class="row"><button data-keep="mine" data-i="${i}">Keep this phone’s</button><button data-keep="theirs" data-i="${i}">Keep the computer’s</button></div></article>`;
    }).join('')}</section>`;
  }
  async function settle(i, side) {
    const c = store.conflicts()[i];
    if (!c) return;
    const changes = Merge.resolve(docs, c, side);
    if (changes.length && !(await save(changes))) return;
    store.settle(c);
    toast('Version chosen');
    render();
  }
  function syncText() {
    const s = store.state();
    if (!s.synced) return 'Not merged with your computer yet.';
    const when = Date.now() - s.synced < 60000 ? 'just now' : new Date(s.synced).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `Last merged ${when}. ${s.waiting ? `${s.waiting} ${s.waiting === 1 ? 'change is' : 'changes are'} waiting on this phone.` : 'Nothing is waiting.'}`;
  }
  function showLink(links, i) {
    dlg.innerHTML = `<div class="stack" style="padding:24px"><h2 id="dlgtitle">Scan this with your phone</h2>
      <p>Point the phone’s camera at the code and open the link${i ? '' : ' in Chrome'}. Both must be on the same Wi-Fi.</p>${QR.svg(links[i])}
      ${links.length > 1 ? `<p class="soft">${i ? `This code opens the tracker straight from this computer (${h(new URL(links[i]).hostname)}). It only opens on this Wi-Fi, and its copy is separate from the installed app’s.` : 'Allow access to your local network when Chrome asks. Then choose “Add to Home screen” in Chrome’s menu to open it anywhere, even offline. If it doesn’t connect, try another code.'}</p>` : ''}
      <p class="soft">The code is a key to your records. Don’t share it.</p>
      <div class="row"><button class="main" id="formclose">Done</button>${links.length > 1 ? `<button id="nextlink">${i + 1 < links.length ? 'Try another code' : 'Back to the first code'}</button>` : ''}</div></div>`;
    if (!dlg.open) dlg.showModal();
    $('nextlink')?.addEventListener('click', () => showLink(links, (i + 1) % links.length));
  }
  async function setPhone(on) {
    try {
      const links = await store.setPhone(on);
      if (on) showLink(links, 0); else toast('Phones disconnected');
    } catch { toast(on ? 'Couldn’t open a connection for the phone.' : 'Couldn’t disconnect. Try again.'); }
  }
  const SAVED = {
    account: () => 'Your records are saved privately to your Claude account and show up on any device where you open this page.',
    browser: () => 'Your records are saved only in this browser. Clearing its data deletes them, so download a backup now and then.',
    computer: () => `Your records are saved on this computer, in ${store.file}.`,
    phone: () => 'This phone keeps its own copy of your records and merges it with your computer when both are on the same Wi-Fi. You can add entries anywhere.',
  };
  const DEVICES = {
    computer: () => `<div class="stack"><h2>Your phone</h2><p>Scan a code to put your records on your phone. Each device keeps its own copy. When they connect, whatever changed on either one is merged into both.</p><div class="row"><button class="main" data-phone="on">Connect my phone</button><button class="text" data-phone="">Disconnect all phones</button></div></div>`,
    phone: () => `<div class="stack"><h2>Your computer</h2><p id="syncstate">${h(syncText())}</p><p class="soft">Merging happens by itself while this page is open and the tracker is running on your computer.</p><button class="main" data-sync="1">Merge now</button></div>`,
  };

  // ---------- views ----------
  const bars = (rows, colour) => {
    const max = Math.max(...rows.map(r => r.amount), 1);
    return `<ul class="bars">${rows.map(r => `<li><span>${h(r.cat)}</span><span class="amt">${h(money(r.amount))}</span><span class="track"><i style="width:${(r.amount / max) * 100}%;background:var(--${colour})"></i></span></li>`).join('')}</ul>`;
  };
  const txRow = (t, withDate) => {
    const sub = [t.note && t.cat, withDate && date(t.date)].filter(Boolean).join(' · ');
    return `<li><button class="item" data-act="tx" data-id="${h(t.id)}"><b>${h(t.note || t.cat)}</b><span class="amt ${t.type === 'in' ? 'good' : ''}">${h((t.type === 'in' ? '+' : '−') + money(t.amount))}</span>${sub ? `<span class="soft">${h(sub)}</span>` : ''}</button></li>`;
  };
  const weekDays = (m, w) => `${w.from === w.to ? '' : w.from + '–'}${w.to} ${monthName(m, { month: 'short' })}`;
  const daysLate = l => (l.due && L.owed(l) ? daysAgo(l.due) : null);
  const dueText = l => { const n = daysLate(l); return n === null ? '' : n > 0 ? `${n} ${n === 1 ? 'day' : 'days'} late` : n === 0 ? 'due today' : `due ${date(l.due)}`; };

  // Colour and words for how much of a limit is used: on track, 80% or more, or over.
  const usage = w => (w.left < 0 ? ['bad', `${money(-w.left)} over`] : !w.spent ? ['good', `${money(w.left)} left`] : !w.left ? ['orange', 'All used'] : w.spent >= w.limit * 0.8 ? ['orange', `Nearly used, ${money(w.left)} left`] : ['good', `${money(w.left)} left`]);
  const meter = w => `<span class="track tint" style="--c:var(--${usage(w)[0]})"><i style="width:${filled(w)}%"></i></span>`;
  const filled = w => (w.limit ? Math.min(100, (w.spent / w.limit) * 100) : w.spent ? 100 : 0);

  const V = {
    welcome() {
      const region = (() => { try { return new Intl.Locale(navigator.language).region; } catch { return ''; } })();
      const guess = { ID: 'IDR', MY: 'MYR', SG: 'SGD', GB: 'GBP', AU: 'AUD', JP: 'JPY', IN: 'INR', PH: 'PHP', TH: 'THB', DE: 'EUR', FR: 'EUR', NL: 'EUR', ES: 'EUR', IT: 'EUR' }[region]
        || (/Jakarta|Makassar|Jayapura|Pontianak/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? 'IDR' : 'USD');
      return `<section class="field"><div class="band cols"><div class="stack"><h1>Start with what you have today</h1>
        <p>Give your current cash once. After that, each entry moves it up or down for you.</p>
        <p class="soft">Lending and investing move cash too, but they don’t count as spending, because the money is still yours.</p></div>
        <form id="start" class="stack"><div><label for="s-cur">Currency</label><select id="s-cur">${Object.entries(L.CUR).map(([c, x]) => `<option value="${c}" ${c === guess ? 'selected' : ''}>${x[2]} (${c})</option>`).join('')}</select></div>
        <div><label for="s-cash">Cash you have now</label><input id="s-cash" class="money" inputmode="decimal" autocomplete="off" placeholder="0"><span class="soft">Bank, e-wallet and pocket together. A rough figure is fine, and you can correct it later.</span></div>
        <button class="main">Start tracking</button>
        <div><label for="restore">Or restore a backup from this tracker</label><input id="restore" type="file" accept=".json,application/json"></div></form></div></section>`;
    },
    home() {
      const today = L.localDay(), now = today.slice(0, 7), t = L.totals(data), m = L.month(data, now), last = L.month(data, L.shiftMonth(now, -1));
      const parts = [['Cash', t.cash, 'blue'], ['Investments', t.invest, 'pink'], ['Owed to you', t.lent, 'orange']];
      const pos = parts.filter(p => p[1] > 0);
      const six = [-5, -4, -3, -2, -1, 0].map(i => { const k = L.shiftMonth(now, i); return { k, ...L.month(data, k) }; });
      const max = Math.max(...six.flatMap(x => [x.income, x.spent]), 1);
      const open = data.loans.filter(l => L.owed(l)).sort((a, b) => (a.due || '9999') < (b.due || '9999') ? -1 : 1);
      const stale = data.inv.filter(v => { const p = L.progress(v); return p.value > 0 && daysAgo(p.checked || v.moves[0]?.date || today) >= 30; });

      // Since the end of last month, or since the first day if that was later.
      const worth = L.worthHistory(data, today), start = worth[0].date, monthStart = start < now + '-01';
      const lastDay = L.localDay(new Date(toDate(now + '-01') - 432e5));
      const grew = L.round(t.all - (monthStart ? L.worthAt(data, lastDay) : worth[0].total));
      const grewText = start === today ? '' : `${grew ? `${grew > 0 ? '▲' : '▼'} ${money(Math.abs(grew))} ${grew > 0 ? 'up' : 'down'}` : 'No change'} ${monthStart ? 'this month' : `since ${date(start)}`}`;
      if (worth.length > 1) charts.push(['worthplot', { fit: true, pts: worth.map(p => ({ x: +toDate(p.date), label: date(p.date), total: p.total })), lines: [{ key: 'total', name: 'in total', colour: 'blue' }] }]);

      const p = L.pace(data, today), day = Number(today.slice(8)), gap = L.round(p.spent - p.before);
      if (p.spent || last.spent) charts.push(['paceplot', { pts: p.days.map(d => ({ x: d.day, label: `Day ${d.day}`, now: d.now, last: d.last })), ends: ['1', String(p.days.length)], lines: [...(last.spent ? [{ key: 'last', name: 'last month', colour: 'soft', dash: true }] : []), { key: 'now', name: 'this month', colour: 'orange' }] }]);

      const kept = x => (x.income ? Math.round((x.left / x.income) * 100) + '%' : '–');
      const gains = data.inv.map(L.progress), gain = L.sum(gains, x => x.gain), putIn = L.sum(gains, x => x.putIn);
      const lent = L.sum(open, l => l.amount), back = L.sum(open, L.repaid);
      const tile = (name, value, note, extra = '') => `<div class="tile"><span class="soft">${name}</span><b>${h(value)}</b>${extra}${note ? `<span class="soft">${h(note)}</span>` : ''}</div>`;
      const wk = L.plan(data, now, today)?.week;
      const tiles = [
        wk ? tile(wk.left < 0 ? 'Over this week’s plan' : 'Left this week', money(Math.abs(wk.left)), `${money(wk.spent)} of ${money(wk.limit)} spent`, meter(wk)) : '',
        tile('Income', money(m.income), last.income ? `${money(last.income)} last month` : ''),
        tile('Spending', money(m.spent), p.before ? (gap ? `${money(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than by day ${day} last month` : `Same as by day ${day} last month`) : ''),
        tile('Kept from income', kept(m), m.income ? `${money(m.left)}${last.income ? `. Last month ${kept(last)}` : ''}` : 'Shows once you add income'),
        tile('Spending per day', money(p.perDay), p.spent && p.counted >= 5 ? `About ${short(p.expected)} by month end at this rate` : ''),
        data.inv.length ? tile(`Investment ${gain < 0 ? 'loss' : 'gain'}`, signed(gain), `${pct(putIn ? (gain / putIn) * 100 : 0)} of all you put in`) : '',
        open.length ? tile('Paid back by friends', Math.round((back / lent) * 100 || 0) + '%', `${money(back)} of ${money(lent)}`, `<span class="track"><i style="width:${Math.min(100, (back / lent) * 100 || 0)}%;background:var(--orange)"></i></span>`) : '',
      ].join('');

      return `<section class="field"><div class="band hero"><div class="row between" style="align-items:flex-start;flex-wrap:nowrap"><div><h1 class="soft" style="font:500 17px/1.4 Inter,sans-serif">Everything you have</h1><p class="big">${h(money(t.all))}</p>${grewText ? `<p style="margin-top:8px;font-weight:500">${h(grewText)}</p>` : ''}</div>${themeButton()}</div>
        <div>${pos.length ? `<div class="seg" role="img" aria-label="${h(pos.map(p => `${p[0]} ${money(p[1])}`).join(', '))}">${pos.map(p => `<i style="flex:${p[1]};background:var(--${p[2]})" title="${h(p[0] + ' ' + money(p[1]))}"></i>`).join('')}</div>` : ''}
        <div class="keys">${parts.map(p => `<div><span class="soft">${dot(p[2])}${p[0]}</span><b>${h(money(p[1]))}</b></div>`).join('')}</div></div></div></section>
        ${stale.length ? `<section class="band" style="padding-bottom:0"><div class="row between"><p>${stale.length === 1 ? `<b>${h(stale[0].name)}</b> hasn’t been valued for a month or more.` : `<b>${stale.length} investments</b> haven’t been valued for a month or more.`}</p>${stale.length === 1 ? `<button data-act="value" data-id="${h(stale[0].id)}">Update value</button>` : '<button data-go="invest">Update values</button>'}</div></section>` : ''}
        <section class="band cols"><div class="stack"><h2>Your progress</h2>${worth.length > 1 ? `<p class="soft">Everything you have, since ${h(date(start))}. Worked out from your entries.</p><div class="plot" id="worthplot" tabindex="0" role="img" aria-label="${h(`From ${money(worth[0].total)} on ${date(start)} to ${money(t.all)} today`)}"></div>` : '<p class="soft">Your total is charted here from tomorrow, once there are two days to compare.</p>'}</div>
        <div class="stack"><h2>This month</h2><div class="tiles">${tiles}</div></div></section>
        <section class="band cols" style="padding-top:0"><div class="stack"><h2>Spending pace</h2>${p.spent || last.spent ? `<div class="legend"><span>${dot('orange')}This month</span>${last.spent ? `<span><svg width="22" height="8" aria-hidden="true"><path d="M0 4H22" stroke="var(--soft)" stroke-width="2" stroke-dasharray="6 4"/></svg> Last month</span>` : ''}</div><div class="plot low" id="paceplot" tabindex="0" role="img" aria-label="${h(`Spent ${money(p.spent)} by day ${day} of this month${last.spent ? `, and ${money(p.before)} by the same day last month` : ''}`)}"></div>` : '<p class="soft">Your spending adds up here day by day.</p>'}</div>
        <div class="stack"><h2>Where it went</h2>${m.outCats.length ? bars(m.outCats.slice(0, 6), 'orange') : '<p class="soft">Your spending this month will be split by category here.</p>'}</div></section>
        <section class="band cols" style="padding-top:0"><div class="stack"><h2>Last six months</h2>
          <div class="legend"><span>${dot('blue')}Income</span><span>${dot('orange')}Spending</span></div>
          <div class="months">${six.map(x => `<button data-month="${x.k}" aria-label="${h(`${monthName(x.k)}: income ${money(x.income)}, spending ${money(x.spent)}`)}" title="${h(`${monthName(x.k)}\nIncome ${money(x.income)}\nSpending ${money(x.spent)}`)}"><i style="height:${(x.income / max) * 100}%;background:var(--blue)"></i><i style="height:${(x.spent / max) * 100}%;background:var(--orange)"></i></button>`).join('')}</div>
          <div class="mlabels">${six.map(x => `<span>${monthName(x.k, { month: 'short' })}</span>`).join('')}</div>
          <details data-key="six"><summary>See the numbers</summary><table><thead><tr><th>Month</th><th>Income</th><th>Spending</th><th>Kept</th></tr></thead><tbody>${[...six].reverse().map(x => `<tr><td>${monthName(x.k, { month: 'short', year: 'numeric' })}</td><td>${h(money(x.income))}</td><td>${h(money(x.spent))}</td><td>${kept(x)}</td></tr>`).join('')}</tbody></table></details></div>
        <div class="stack"><h2>Still out with friends</h2>${open.length ? `<ul class="list">${open.slice(0, 5).map(l => `<li><button class="item" data-act="pay" data-id="${h(l.id)}"><b>${h(l.name)}</b><span class="amt">${h(money(L.owed(l)))}</span><span class="soft ${daysLate(l) > 0 ? 'bad' : ''}">${h(dueText(l) || 'lent ' + date(l.date))}</span></button></li>`).join('')}</ul><p class="soft">Tap a name when they pay you back.</p>` : '<p class="soft">Nobody owes you anything right now.</p>'}<button data-act="loan">Lend money</button></div></section>
        <section class="band stack" style="padding-top:0"><h2>Latest entries</h2>${data.tx.length ? `<ul class="list">${data.tx.slice(0, 5).map(x => txRow(x, true)).join('')}</ul>` : '<p class="soft">Add your first income or spending with the button below.</p>'}</section>`;
    },
    money() {
      const m = L.month(data, ui.month), q = ui.q.toLowerCase();
      const rows = m.tx.filter(t => (!ui.type || t.type === ui.type) && (!q || (t.cat + ' ' + t.note).toLowerCase().includes(q)));
      const days = [...new Set(rows.map(t => t.date))];
      const other = [['Lent out', m.lent], ['Got back', m.back], ['Invested', m.invested], ['Taken out of investments', m.withdrawn]].filter(x => x[1]);
      const net = L.sum(rows, t => (t.type === 'in' ? t.amount : -t.amount));
      return `<section class="field"><div class="band stack"><div class="row between"><h1>${h(monthName(ui.month))}</h1><div class="row"><button class="icon" data-shift="-1" aria-label="Previous month">‹</button><button class="icon" data-shift="1" aria-label="Next month" ${ui.month >= L.localDay().slice(0, 7) ? 'disabled style="opacity:.35"' : ''}>›</button></div></div>
        <div class="keys">${[['Income', m.income], ['Spending', m.spent], ['Left over', m.left]].map(x => `<div><span class="soft">${x[0]}</span><b>${h(money(x[1]))}</b></div>`).join('')}</div>
        ${other.length ? `<p class="soft">Moved, but not counted above: ${h(other.map(x => `${x[0].toLowerCase()} ${money(x[1])}`).join(', '))}.</p>` : ''}</div></section>
        <section class="band cols"><div><div class="filters"><select id="ftype" aria-label="Show"><option value="">Income and spending</option><option value="in" ${ui.type === 'in' ? 'selected' : ''}>Only income</option><option value="out" ${ui.type === 'out' ? 'selected' : ''}>Only spending</option></select><input id="fq" type="search" placeholder="Search" aria-label="Search this month" value="${h(ui.q)}"></div>
        ${(q || ui.type) && rows.length ? `<p class="soft" style="margin-top:14px">${rows.length} ${rows.length === 1 ? 'entry' : 'entries'}, ${h(signed(net))}</p>` : ''}
        ${days.map(d => `<h3 class="dayhead">${h(toDate(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }))}</h3><ul class="list">${rows.filter(t => t.date === d).map(t => txRow(t)).join('')}</ul>`).join('') || `<p class="soft" style="margin-top:20px">${m.tx.length ? 'Nothing matches that search.' : 'Nothing recorded in this month.'}</p>`}</div>
        <div class="stack"><h2>Spending by category</h2>${m.outCats.length ? bars(m.outCats, 'orange') : '<p class="soft">No spending in this month.</p>'}${m.inCats.length ? `<h2 style="margin-top:36px">Income by category</h2>${bars(m.inCats, 'blue')}` : ''}</div></section>`;
    },
    plan() {
      const m = ui.plan, today = L.localDay(), now = today.slice(0, 7), p = L.plan(data, m, today), prev = L.shiftMonth(m, -1), real = L.month(data, m);
      // Last year to five years on, stretched to reach the month shown and every month planned.
      const known = [Number(now.slice(0, 4)) - 1, Number(now.slice(0, 4)) + 5, ...[m, ...Object.keys(data.plans)].map(k => Number(k.slice(0, 4)))].sort((a, b) => a - b);
      const years = Array.from({ length: known.at(-1) - known[0] + 1 }, (_, i) => known[0] + i);
      const head = `<div class="row between"><h1>${h(monthName(m))}</h1><div class="row"><button class="icon" data-plan="-1" aria-label="Previous month">‹</button><button class="icon" data-plan="1" aria-label="Next month">›</button></div></div>
        <div class="pick"><div><label for="pmonth">Month to plan</label><select id="pmonth">${Array.from({ length: 12 }, (_, i) => `${m.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`).map(k => `<option value="${k.slice(5)}" ${k === m ? 'selected' : ''}>${monthName(k, { month: 'long' })}${data.plans[k] ? ' (planned)' : ''}</option>`).join('')}</select></div>
        <div><label for="pyear">Year</label><select id="pyear">${years.map(y => `<option ${y === Number(m.slice(0, 4)) ? 'selected' : ''}>${y}</option>`).join('')}</select></div></div>`;
      if (!p) return `<section class="field"><div class="band stack">${head}<p style="max-width:60ch">No plan for this month yet. Say what you expect to earn and how much of it to keep. The rest is shared out over the weeks, and what you spend counts against each week.</p>
        <div class="row"><button class="main" data-act="plan" data-id="${m}">Plan this month</button>${data.plans[prev] ? `<button data-copy="${m}">Copy the plan from ${h(monthName(prev, { month: 'long' }))}</button>` : ''}</div></div></section>`;
      const w = p.week, over = p.left < 0, behind = w ? -L.sum(p.weeks.filter(x => x.when === 'past'), x => x.left) : 0;
      const goal = (name, got, want, colour) => `<li><span>${h(name)}</span><span class="amt">${h(money(got))} of ${h(money(want))}</span><span class="track"><i style="width:${want ? Math.max(0, Math.min(100, (got / want) * 100)) : 0}%;background:var(--${colour})"></i></span></li>`;
      const part = x => `<li><span>${h(x.cat)}</span><span class="amt">${h(money(x.spent))} of ${h(money(x.limit))}</span>${meter(x)}<span class="state" style="--c:var(--${usage(x)[0]})">${h(usage(x)[1])}</span></li>`;
      const split = x => (x.parts.length ? `<details data-key="w${m}${x.n}" ${x.when === 'now' ? 'data-first="1"' : ''}><summary>${x.parts.length === 1 ? '1 part' : `${x.parts.length} parts`}${x.unsplit ? `<span class="state" style="--c:var(--${x.unsplit > 0 ? 'soft' : 'bad'})">${h(`${money(Math.abs(x.unsplit))} ${x.unsplit > 0 ? 'not split' : 'over the limit'}`)}</span>` : '<span class="state" style="--c:var(--good)">All split</span>'}</summary><ul class="bars">${x.parts.map(part).join('')}</ul>${x.other ? `<p class="soft">${h(money(x.other))} spent on things outside the split.</p>` : ''}</details>` : `<button class="text" data-act="week" data-id="${m}_${x.n}">Split this week</button>`);
      return `<section class="field"><div class="band hero">${head}<div><p>${over ? 'Over the plan by' : m > now ? 'To spend' : m < now ? 'Left unspent' : 'Left to spend this month'}</p><p class="big">${h(money(Math.abs(p.left)))}</p>${w ? `<p style="margin-top:8px;font-weight:500">${w.left > 0 ? h(`${money(w.left)} left this week, ${w.daysLeft === 1 ? 'which ends today' : `about ${money(w.left / w.daysLeft, { maximumFractionDigits: 0 })} a day for ${w.daysLeft} days`}`) : w.left ? h(`This week is over its limit by ${money(-w.left)}`) : 'Nothing left for this week'}</p>` : ''}</div>
        <div class="keys">${[['Income expected', p.income], ['To keep', p.save], ['To spend', p.limit]].map(x => `<div><span class="soft">${x[0]}</span><b>${h(money(x[1]))}</b></div>`).join('')}</div>
        <div class="row"><button class="main" data-act="plan" data-id="${m}">Change plan</button></div></div></section>
        <section class="band cols"><div class="stack"><h2>Week by week</h2><div class="legend"><span>${dot('good')}On track</span><span>${dot('orange')}80% used or more</span><span>${dot('bad')}Over</span></div>
        ${p.gap > 0 ? `<p class="bad">Your weeks add up to ${h(money(p.gap))} more than you have to spend. Lower a week, or keep less.</p>` : p.gap < 0 ? `<p class="soft">${h(money(-p.gap))} isn’t in any week yet.</p>` : ''}
        ${behind > 0 && !over ? `<p>Earlier weeks went over by ${h(money(behind))} in all. Spend that much less in the weeks left to stay on plan.</p>` : ''}
        <ul class="list">${p.weeks.map(x => `<li><button class="item week" data-act="week" data-id="${m}_${x.n}"${x.when === 'now' ? ' aria-current="true"' : ''}><b>Week ${x.n}${x.when === 'now' ? ' · now' : ''}</b><span class="amt">${h(money(x.limit))}</span><span class="soft">${h(weekDays(m, x))}${x.shared ? '' : ' · set by you'}</span><span class="soft amt">${x.when === 'ahead' && !x.spent ? '' : h(usage(x)[1])}</span>${meter(x)}${x.spent ? `<span class="soft">${h(money(x.spent))} spent</span>` : ''}${x.note ? `<span class="note">${h(x.note)}</span>` : ''}</button>${split(x)}</li>`).join('')}</ul><p class="soft">Tap a week to set its limit, split it or note what’s coming up.</p></div>
        <div class="stack"><h2>${m > now ? 'Your goals' : 'How it’s going'}</h2><ul class="bars">${goal('Income', real.income, p.income, 'blue')}${p.save ? goal('Kept', real.left, p.save, 'blue') : ''}${part({ ...p, cat: 'Spending' })}</ul>
        ${m === now && p.save ? '<p class="soft">Kept is income minus spending so far, so it falls as the month goes on.</p>' : ''}${p.cats.length ? `<h2 style="margin-top:36px">What it’s for, all weeks</h2><ul class="bars">${p.cats.map(part).join('')}</ul>` : ''}</div></section>`;
    },
    invest() {
      if (!data.inv.length) return `<section class="field"><div class="band stack"><h1>See if your investments are growing</h1><p style="max-width:60ch">You only need two numbers: what you put in, and what it’s worth now. About once a month, open the app where you hold it, read the total and enter it here. The gain or loss and the chart follow from that.</p><button class="main" data-act="inv">Add an investment</button></div></section>`;
      const ps = data.inv.map(v => ({ v, p: L.progress(v) }));
      const value = L.sum(ps, x => x.p.value), inv = L.sum(ps, x => x.p.invested), gain = L.round(value - inv), putIn = L.sum(ps, x => x.p.putIn);
      if (ui.inv && !data.inv.some(v => v.id === ui.inv)) ui.inv = '';
      const chosen = ui.inv ? data.inv.filter(v => v.id === ui.inv) : data.inv;
      const pts = L.history(chosen, L.localDay());
      if (pts.length > 1) charts.push(['plot', { pts: pts.map(p => ({ x: +toDate(p.date), label: date(p.date), value: p.value, invested: p.invested })), lines: [{ key: 'invested', name: 'put in', colour: 'soft', dash: true, step: true }, { key: 'value', name: 'worth', colour: 'pink', area: true }] }]);
      return `<section class="field"><div class="band hero"><div><h1 class="soft" style="font:500 17px/1.4 Inter,sans-serif">Investments are worth</h1><p class="big">${h(money(value))}</p></div>
        <div class="keys"><div><span class="soft">Your money in it</span><b>${h(money(inv))}</b></div><div><span class="soft">${gain < 0 ? 'Loss' : 'Gain'}</span><b>${h(signed(gain))}</b></div><div><span class="soft">Of all you put in</span><b>${putIn ? pct((gain / putIn) * 100) : '0%'}</b></div></div><div class="row"><button class="main" data-act="inv">Add an investment</button></div></div></section>
        <section class="band stack"><div class="row between"><h2>Worth compared with what you put in</h2>${data.inv.length > 1 ? `<select id="finv" aria-label="Show" style="width:auto;margin:0"><option value="">All investments</option>${data.inv.map(v => `<option value="${h(v.id)}" ${v.id === ui.inv ? 'selected' : ''}>${h(v.name)}</option>`).join('')}</select>` : ''}</div>
        ${pts.length > 1 ? `<div class="legend"><span>${dot('pink')}Worth</span><span><svg width="22" height="8" aria-hidden="true"><path d="M0 4H22" stroke="var(--soft)" stroke-width="1.5" stroke-dasharray="6 4"/></svg> Your money in it</span></div><div class="plot" id="plot" tabindex="0" role="img" aria-label="${h(`Worth ${money(pts.at(-1).value)}, with ${money(pts.at(-1).invested)} put in, as of ${date(pts.at(-1).date)}`)}"></div>` : '<p class="soft" id="plot">The chart starts once there are entries on two different days.</p>'}</section>
        <section class="band" style="padding-top:0">${ps.map(({ v, p }) => {
          const hist = [...v.moves.map(m => ({ ...m, k: 'moves', t: m.amount < 0 ? 'Took out' : 'Put in', n: Math.abs(m.amount) })), ...v.values.map(x => ({ ...x, k: 'values', t: 'Worth', n: x.value }))].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.at - a.at));
          return `<article class="record stack"><div class="row between"><div><h3>${h(v.name)}</h3><p class="soft">${h(v.kind)} · ${p.checked ? `valued ${daysAgo(p.checked) ? date(p.checked) : 'today'}` : 'not valued yet'}</p></div><button class="text" data-act="inv" data-id="${h(v.id)}">Edit</button></div>
          <div class="keys"><div><span class="soft">Worth</span><b>${h(money(p.value))}</b></div><div><span class="soft">Your money in it</span><b>${h(money(p.invested))}</b></div><div><span class="soft">${p.gain < 0 ? 'Loss' : 'Gain'}</span><b class="${tone(p.gain)}">${h(signed(p.gain))}</b><span class="soft">${pct(p.pct)}</span></div></div>
          <div class="row"><button class="main" data-act="value" data-id="${h(v.id)}">Update value</button><button data-act="put" data-id="${h(v.id)}">Put in more</button><button data-act="take" data-id="${h(v.id)}">Take out</button></div>
          <details data-key="i${h(v.id)}"><summary>History (${hist.length})</summary><ul class="list">${hist.map(x => `<li class="row between"><span>${x.t} <span class="soft">${date(x.date)}</span></span><span class="row"><span class="amt">${h(money(x.n))}</span><button class="icon text" data-drop="${x.k}" data-id="${h(v.id)}" data-sub="${h(x.id)}" aria-label="Delete this line">×</button></span></li>`).join('')}</ul></details></article>`;
        }).join('')}</section>`;
    },
    lent() {
      const open = data.loans.filter(l => L.owed(l)).sort((a, b) => ((a.due || '9999' + a.date) < (b.due || '9999' + b.date) ? -1 : 1));
      const done = data.loans.filter(l => !L.owed(l)).sort((a, b) => (a.date < b.date ? 1 : -1));
      const total = L.sum(open, L.owed), lent = L.sum(open, l => l.amount), people = new Set(open.map(l => l.name.trim().toLowerCase())).size;
      const card = l => {
        const back = L.repaid(l), late = daysLate(l) > 0;
        return `<article class="record"><div class="row between"><div><h3>${h(l.name)}</h3><p class="soft">Lent ${h(date(l.date))}${l.note ? ' · ' + h(l.note) : ''}</p></div><button class="text" data-act="loan" data-id="${h(l.id)}">Edit</button></div>
        <div class="track" role="img" aria-label="${Math.round((back / l.amount) * 100) || 0}% back"><i style="width:${Math.min(100, (back / l.amount) * 100 || 0)}%;background:var(--blue)"></i></div>
        <div class="row between"><p>${h(money(back))} back of ${h(money(l.amount))}</p><p><b>${l.forgiven ? `${h(money(L.remaining(l)))} written off` : L.owed(l) ? `${h(money(L.owed(l)))} to go` : 'All back'}</b>${dueText(l) ? ` <span class="${late ? 'bad' : 'soft'}">· ${h(dueText(l))}</span>` : ''}</p></div>
        <div class="row" style="margin-top:14px">${L.owed(l) ? `<button class="main" data-act="pay" data-id="${h(l.id)}">Got money back</button><button class="text" data-forgive="1" data-id="${h(l.id)}">Won’t get the rest</button>` : l.forgiven ? `<button data-forgive="" data-id="${h(l.id)}">Expect it back again</button>` : ''}</div>
        ${l.pays.length ? `<details data-key="l${h(l.id)}"><summary>Repayments (${l.pays.length})</summary><ul class="list">${[...l.pays].reverse().map(p => `<li class="row between"><span>${h(date(p.date))}</span><span class="row"><span class="amt">${h(money(p.amount))}</span><button class="icon text" data-drop="pays" data-id="${h(l.id)}" data-sub="${h(p.id)}" aria-label="Delete this repayment">×</button></span></li>`).join('')}</ul></details>` : ''}</article>`;
      };
      return `<section class="field"><div class="band hero"><div><h1 class="soft" style="font:500 17px/1.4 Inter,sans-serif">Still owed to you</h1><p class="big">${h(money(total))}</p></div>
        <p>${open.length ? h(`${people} ${people === 1 ? 'person' : 'people'}. ${money(L.round(lent - total))} of the ${money(lent)} you lent them has come back.`) : 'Nobody owes you anything right now.'}</p><div class="row"><button class="main" data-act="loan">Lend money</button></div></div></section>
        ${open.length ? `<section class="band">${open.map(card).join('')}</section>` : ''}
        ${done.length ? `<section class="band"><details data-key="done"><summary>Finished (${done.length})</summary>${done.map(card).join('')}</details></section>` : ''}`;
    },
    setup() {
      return `<section class="field"><div class="band stack"><h1>Setup</h1><p>${h(SAVED[store.where]())}</p></div></section>
        <section class="band cols">${DEVICES[store.where]?.() || ''}<div class="stack"><h2>Cash balance</h2><p>The tracker thinks you have <b>${h(money(L.cash(data)))}</b> in cash. If that’s drifted from reality, put in the true figure.</p><button data-act="cash">Correct my cash balance</button></div>
        <div class="stack"><h2>Currency</h2><div><label for="ccy">Show amounts in</label><select id="ccy">${Object.entries(L.CUR).map(([c, x]) => `<option value="${c}" ${c === code ? 'selected' : ''}>${x[2]} (${c})</option>`).join('')}</select><span class="hint">This changes the label only. Amounts aren’t converted.</span></div></div>
        <div class="stack"><h2>Appearance</h2><div><label for="theme">Light or dark</label><select id="theme">${[['', 'Same as this device'], ['light', 'Light'], ['dark', 'Dark']].map(([v, n]) => `<option value="${v}" ${v === theme() ? 'selected' : ''}>${n}</option>`).join('')}</select><span class="hint">Each device keeps its own choice.</span></div></div>
        <div class="stack"><h2>Your data</h2><div class="row"><button data-export="json">Download backup</button><button data-export="csv">Download for spreadsheet</button></div><div><label for="restore">Restore from a backup</label><input id="restore" type="file" accept=".json,application/json"><span class="hint">Adds what’s in the file. Records with the same identity are replaced, and nothing else is removed.</span></div></div></section>`;
    },
  };

  // pts: [{ x, label, one number or null for each line }]. fit: the scale follows the data instead of starting at 0.
  function lineChart(el, { pts, lines, fit, ends }) {
    const draw = () => {
      const W = el.clientWidth, H = el.clientHeight;
      if (!W) return;
      const all = pts.flatMap(p => lines.map(l => p[l.key])).filter(v => v !== null);
      const top = Math.max(...all, ...(fit ? [] : [0])), low = Math.min(...all, ...(fit ? [] : [0]));
      const rawStep = (top - low || Math.abs(top) / 5 || 1) / 4, mag = 10 ** Math.floor(Math.log10(rawStep));
      const step = [1, 2, 2.5, 5, 10].find(s => s * mag >= rawStep) * mag, lo = Math.floor(low / step) * step, hi = Math.max(Math.ceil(top / step) * step, lo + step);
      const ticks = []; for (let t = lo; t <= hi + step / 2; t += step) ticks.push(t);
      const tick = n => money(n, { notation: 'compact', maximumFractionDigits: fit ? 2 : 1 });
      const left = 12 + Math.max(...ticks.map(t => tick(t).length)) * 7.5, right = W - 10, base = H - 28;
      const x0 = pts[0].x, x1 = pts.at(-1).x;
      const x = p => left + ((p.x - x0) / (x1 - x0)) * (right - left), y = v => base - ((v - lo) / (hi - lo)) * (base - 12);
      const drawn = lines.map(l => {
        const on = pts.filter(p => p[l.key] !== null), end = on.at(-1);
        const d = on.map((p, i) => (i ? (l.step ? `H${x(p)}V${y(p[l.key])}` : `L${x(p)} ${y(p[l.key])}`) : `M${x(p)} ${y(p[l.key])}`)).join('');
        return `${l.area ? `<path d="${d}L${x(end)} ${y(0)}L${x(on[0])} ${y(0)}Z" fill="var(--${l.colour})" opacity=".1"/>` : ''}<path d="${d}" fill="none" stroke="var(--${l.colour})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" ${l.dash ? 'stroke-dasharray="6 4"' : ''}/>${l.dash ? '' : `<circle cx="${x(end)}" cy="${y(end[l.key])}" r="5" fill="var(--${l.colour})" stroke="var(--bg)" stroke-width="2"/>`}`;
      }).join('');
      el.innerHTML = `<svg aria-hidden="true">${ticks.map(t => `<path d="M${left} ${y(t)}H${right}" stroke="var(--line)"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end">${h(tick(t))}</text>`).join('')}${drawn}
        <text x="${left}" y="${H - 6}">${h(ends ? ends[0] : pts[0].label)}</text><text x="${right}" y="${H - 6}" text-anchor="end">${h(ends ? ends[1] : pts.at(-1).label)}</text>
        <g class="cross" visibility="hidden"><path stroke="var(--soft)"/>${lines.map(l => `<circle r="5" fill="var(--${l.colour})" stroke="var(--bg)" stroke-width="2"/>`).join('')}</g></svg><div class="tip" hidden></div>`;
      const cross = el.querySelector('.cross'), tip = el.querySelector('.tip');
      let at = pts.length - 1;
      const show = i => {
        at = i; const p = pts[i], X = x(p);
        cross.setAttribute('visibility', 'visible');
        cross.children[0].setAttribute('d', `M${X} 12V${base}`);
        lines.forEach((l, n) => {
          const c = cross.children[n + 1], v = p[l.key];
          c.setAttribute('visibility', v === null ? 'hidden' : 'inherit');
          if (v !== null) { c.setAttribute('cx', X); c.setAttribute('cy', y(v)); }
        });
        tip.innerHTML = `${h(p.label)}${[...lines].reverse().filter(l => p[l.key] !== null).map(l => `<br><b>${h(money(p[l.key]))}</b> ${h(l.name)}`).join('')}`;
        tip.hidden = false;
        tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, X > W / 2 ? X - tip.offsetWidth - 12 : X + 12)) + 'px';
      };
      const hide = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };
      el.onpointermove = el.onpointerdown = e => {
        const px = e.clientX - el.getBoundingClientRect().left;
        show(pts.reduce((b, p, i) => (Math.abs(x(p) - px) < Math.abs(x(pts[b]) - px) ? i : b), 0));
      };
      el.onpointerleave = hide; el.onblur = hide; el.onfocus = () => { if (el.matches(':focus-visible')) show(at); };
      el.onkeydown = e => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); show(Math.max(0, Math.min(pts.length - 1, at + d))); } };
    };
    drawings.set(el, draw); chartObserver.observe(el);
  }
  const drawings = new WeakMap();
  const chartObserver = new ResizeObserver(list => { for (const e of list) drawings.get(e.target)?.(); });

  // ---------- drawing the page ----------
  const view = () => (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home');
  let shown = '';
  function render() {
    if (!seen) return;
    // The first-run form holds typing, so leave it alone while it is on screen.
    if (!data.prefs) { if (ready && !$('start')) { main.innerHTML = V.welcome(); shown = ''; } document.querySelector('nav').hidden = true; return; }
    document.querySelector('nav').hidden = false;
    code = L.CUR[data.prefs.currency] ? data.prefs.currency : 'USD';
    const v = view(), act = document.activeElement, focus = main.contains(act) ? act.id : '', caret = focus && act.type === 'search' ? act.selectionStart : null;
    const had = [...main.querySelectorAll('details')], open = new Set(had.filter(d => d.open).map(d => d.dataset.key)), known = new Set(had.map(d => d.dataset.key));
    charts = [];
    main.innerHTML = (v === 'home' || v === 'setup' ? conflictCards() : '') + V[v]() + (v === 'home' || v === 'money' || v === 'plan' ? '<button class="main fab" data-act="tx">Add entry</button>' : '');
    for (const d of main.querySelectorAll('details')) d.open = open.has(d.dataset.key) || (!!d.dataset.first && !known.has(d.dataset.key));
    chartObserver.disconnect();
    for (const [id, spec] of charts) if ($(id)) lineChart($(id), spec);
    for (const a of document.querySelectorAll('nav a')) a.getAttribute('href') === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    if (focus && $(focus)) { $(focus).focus(); if (caret !== null) $(focus).setSelectionRange(caret, caret); }
    if (shown && shown !== v) scrollTo(0, 0);
    shown = v;
  }
  addEventListener('hashchange', render);

  main.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    const s = b.dataset;
    if (s.themeTo) setTheme(s.themeTo);
    else if (s.act) F[s.act](s.id);
    else if (s.go) location.hash = s.go;
    else if (s.month) { ui.month = s.month; ui.q = ui.type = ''; location.hash = 'money'; }
    else if (s.shift) { ui.month = L.shiftMonth(ui.month, Number(s.shift)); render(); }
    else if (s.plan) { ui.plan = L.shiftMonth(ui.plan, Number(s.plan)); render(); }
    else if (s.copy) save([['plan', s.copy, raw('plan', L.shiftMonth(s.copy, -1))]], 'Plan copied', () => save([['plan', s.copy, null]], 'Put back'));
    else if (s.forgive !== undefined) change('loans', s.id, { ...raw('loans', s.id), forgiven: !!s.forgive }, s.forgive ? 'Written off. It no longer counts as yours.' : 'Counted as owed to you again');
    else if (s.drop) { const d = s.drop === 'pays' ? 'loans' : 'inv', r = raw(d, s.id); r[s.drop] = r[s.drop].filter(x => x.id !== s.sub); change(d, s.id, r, 'Deleted'); }
    else if (s.export) exportData(s.export);
    else if (s.keep) settle(Number(s.i), s.keep);
    else if (s.phone !== undefined) setPhone(!!s.phone);
    else if (s.sync) store.sync().then(ok => toast(ok ? 'Merged with your computer' : 'Your computer can’t be reached right now'));
  });
  main.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'fq') { ui.q = t.value; render(); }
    if (t.id === 's-cash') t.value = L.typeAmount(t.value, $('s-cur').value);
  });
  main.addEventListener('change', async e => {
    const t = e.target;
    if (t.id === 'theme') setTheme(t.value);
    if (t.id === 'ftype') { ui.type = t.value; render(); }
    if (t.id === 'pmonth' || t.id === 'pyear') { ui.plan = `${$('pyear').value}-${$('pmonth').value}`; render(); }
    if (t.id === 'finv') { ui.inv = t.value; render(); }
    if (t.id === 's-cur') $('s-cash').value = L.typeAmount($('s-cash').value.replace(/\D/g, ''), t.value);
    if (t.id === 'ccy') change('prefs', 'main', { ...raw('prefs', 'main'), currency: t.value }, 'Currency changed');
    if (t.id === 'restore' && t.files[0]) {
      try {
        const file = JSON.parse(await t.files[0].text());
        const list = Object.entries(file.docs || {}).filter(([d]) => Merge.DOC.test(d))
          .flatMap(([d, x]) => Object.entries(x.items || {}).filter(([id, r]) => /^[\w-]+$/.test(id) && r && typeof r === 'object').map(([id, r]) => [d, id, r]));
        if (!list.length) throw new Error('empty');
        await save(list, `${list.length} records restored`);
      } catch { toast('That file isn’t a backup from this tracker.'); }
      t.value = '';
    }
  });
  main.addEventListener('submit', async e => {
    e.preventDefault();
    if (e.target.id !== 'start') return;
    const c = $('s-cur').value;
    await save([['prefs', 'main', { currency: c, cash: L.parseAmount($('s-cash').value, c), since: L.localDay(), sinceAt: Date.now() }]]);
  });

  async function exportData(kind) {
    const text = kind === 'csv' ? '\ufeff' + L.csv(data) : JSON.stringify({ app: 'finance-tracker', version: 1, docs }, null, 1);
    const filename = `money-${L.localDay()}.${kind}`;
    if (store.where === 'account') {
      try {
        const d = await claude.use('downloads');
        if (!d) return toast('Downloads aren’t available here.');
        await d.save({ filename, data: text });
      } catch { toast('The file wasn’t downloaded.'); }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: kind === 'csv' ? 'text/csv' : 'application/json' }));
    a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // ---------- start ----------
  const status = t => { $('status').textContent = t; $('status').hidden = !t; if (/lost/.test(t)) dead = true; };
  // A new version of the page reloads it: put back whatever was being typed.
  let draft = null;
  function keepDraft() {
    window.claude?.hot?.snapshot?.(() => {
      const el = form ? dlg : $('start');
      return { ui, form: form ? form.kind : null, values: el ? [...el.querySelectorAll('input,select')].map(e => [e.id, e.type === 'radio' || e.type === 'checkbox' ? e.checked : e.value, e.dataset.touched || '']) : [] };
    });
  }
  function putBack() {
    if (!draft || !ready) return;
    const d = draft; draft = null;
    if (d.form) {
      if (!data.prefs) return;
      const [k, id] = d.form;
      const exists = !id || k === 'plan' || (k === 'week' && data.plans[id.split('_')[0]]) || data.tx.concat(data.loans, data.inv).some(x => x.id === id);
      if (!F[k] || !exists) return;
      if (k === 'tx' && d.values.find(v => v[0] === 'f-type-1')?.[1]) F.tx(id, { type: 'in', switched: true }); else F[k](id || undefined);
    }
    for (const [id, v, touched] of d.values || []) {
      const e = $(id);
      if (!e) continue;
      if (typeof v === 'boolean') e.checked = v; else e.value = v;
      if (touched) e.dataset.touched = touched;
    }
    form?.sync?.();
  }
  const start = async d => {
    if (d?.ui) { Object.assign(ui, d.ui); draft = d; }
    keepDraft();
    store = await openStore((next, sure) => {
      docs = next; data = L.read(docs); ready ||= sure;
      seen = sure || seen || !!data.prefs;
      // The local store reports before openStore has returned.
      queueMicrotask(() => { if (store) { render(); putBack(); } });
    }, status);
    if (!store) { main.innerHTML = '<p class="band">Sign in to Claude to use this tracker. Your records need an account to be saved to.</p>'; return; }
    store.whenSynced?.(how => {
      if (store.where === 'computer') { if (dlg.open && dlg.querySelector('.qr')) { dlg.close(); toast('Phone connected and merged'); } return; }
      if (how === 'first') toast('Connected and merged with your computer');
      if (how === 'conflict') toast('Merged. Something changed on both devices: see Overview.');
      if ($('syncstate')) $('syncstate').textContent = syncText();
    });
    render(); putBack();
    // Keep a copy of the app itself, so it opens without a connection. The computer always has its own.
    if (navigator.serviceWorker && (store.where === 'phone' || (store.where === 'browser' && location.protocol === 'https:'))) {
      navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(r => r.active.postMessage('refresh')).catch(() => {});
    }
  };
  if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data);
}
