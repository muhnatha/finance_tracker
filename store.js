// Where records are kept. Same interface in every place:
//   on claude.ai            a private database that follows the person to every device
//   on the computer         a file, through server.js
//   on a connected phone    a copy on the phone, merged with the computer's whenever it can be reached
//   elsewhere               this browser's localStorage
(function () {
  'use strict';
  const KEY = 'finance-tracker-v1';
  const wait = ms => new Promise(r => setTimeout(r, ms));

  function local(onDocs) {
    let docs = {};
    const load = () => { try { docs = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { docs = {}; } };
    load();
    addEventListener('storage', e => { if (e.key === KEY) { load(); onDocs(docs); } });
    onDocs(docs);
    return {
      where: 'browser',
      async put(doc, items) {
        load();
        const next = { ...docs, [doc]: { items: { ...(docs[doc] || {}).items, ...items } } };
        localStorage.setItem(KEY, JSON.stringify(next));
        docs = next;
        onDocs(docs);
      },
    };
  }

  const post = async (url, value, headers) => {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(value), signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw Object.assign(new Error('refused'), { status: res.status });
    return res.json();
  };

  function computer(onDocs, onStatus, info) {
    let rev = 0, onSynced = () => {};
    const take = v => { if (v.rev > rev) { rev = v.rev; onDocs(v.docs, true); } };
    const live = new EventSource('api/events');
    live.addEventListener('records', e => { onStatus(''); take(JSON.parse(e.data)); });
    live.addEventListener('synced', () => onSynced());
    live.onerror = () => onStatus('The tracker isn’t running on this computer any more. Start it again to continue.');
    return {
      where: 'computer', file: info.file,
      async put(doc, items) {
        const got = await post('api/put', { docs: { [doc]: { items } } });
        // The page can be newer than the program that is still running, which drops kinds of record it doesn't know.
        if (!got.docs[doc]) throw Object.assign(new Error('outdated'), { code: 'outdated' });
        take(got);
      },
      phoneLinks: async () => (await (await fetch('api/phone')).json()).links,
      setPhone: async on => (await post('api/phone', { on })).links,
      whenSynced(f) { onSynced = f; },
    };
  }

  const PHONE = 'finance-tracker-phone-v1';
  // `base` is the copy both sides agreed on at the last merge. See merge.js.
  // `hosts` is set in the published app, which looks for the computer there. A page the computer served itself just asks it.
  function phone(onDocs, onStatus, key, hosts) {
    let state, running = null, again = false, onSync = () => {};
    const load = () => {
      try { state = JSON.parse(localStorage.getItem(PHONE)); } catch { state = null; }
      state = { docs: {}, base: {}, conflicts: [], key: '', hosts: [], synced: 0, ...state };
    };
    const keep = next => {
      try { localStorage.setItem(PHONE, JSON.stringify(next)); } catch (e) { throw Object.assign(e, { code: 'quota_exceeded' }); }
      state = next;
    };
    const show = () => onDocs(state.docs, state.synced > 0 || Object.keys(state.docs).length > 0);
    load();
    if (key) {
      // Records entered here before the phone was connected come along.
      let before = null;
      if (!localStorage.getItem(PHONE)) try { before = JSON.parse(localStorage.getItem(KEY)); } catch { /* nothing usable */ }
      keep({ ...state, key, hosts, docs: before ? Merge.clean(before) : state.docs });
    }
    // Ask the browser not to clear this copy when space runs low.
    navigator.storage?.persist?.().catch(() => {});
    addEventListener('storage', e => { if (e.key === PHONE) { load(); show(); onSync(); } });

    async function ask(value) {
      if (!state.hosts.length) return post('api/sync', value, { authorization: 'Bearer ' + state.key });
      // On someone else's network another machine may have the computer's address. It gets nothing readable.
      const { key } = state;
      // The first time, the browser asks the person, and the request waits for the answer.
      const patience = await permission() === 'prompt' ? 90000 : 8000;
      let failed;
      for (const host of state.hosts) {
        try {
          const id = crypto.randomUUID();
          const body = await Seal.seal(key, 'computer', { ...value, id, at: Date.now() });
          const res = await fetch(`http://${host}/api/sync`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body, signal: AbortSignal.timeout(patience) });
          if (!res.ok) throw Object.assign(new Error('refused'), { status: res.status });
          const got = await Seal.open(key, 'phone', await res.arrayBuffer());
          if (got.id !== id) throw new Error('not an answer to this');
          return { ...got, hosts: [host, ...got.hosts.filter(h => h !== host)] };
        } catch (e) { if (!failed || e.status) failed = e; }
      }
      throw failed;
    }
    // 'granted', 'denied' or 'prompt': whether this app may reach devices on the local network.
    async function permission() {
      for (const name of ['local-network', 'local-network-access']) {
        try { return (await navigator.permissions.query({ name })).state; } catch { /* not known by this name here */ }
      }
      return 'granted';
    }

    // True when it merged.
    async function once() {
      load();
      const sent = state.docs;
      try {
        const got = await ask({ base: state.base, docs: sent });
        // Anything entered while that was under way is merged on top.
        load();
        const mine = Merge.merge(sent, state.docs, got.docs);
        const fresh = [...got.conflicts, ...mine.conflicts], id = c => c.doc + '/' + c.id;
        const before = state.docs, first = !state.synced;
        keep({ ...state, hosts: state.hosts.length ? got.hosts : [], docs: mine.docs, base: got.docs, synced: Date.now(), conflicts: [...state.conflicts.filter(c => !fresh.some(f => id(f) === id(c))), ...fresh] });
        onStatus('');
        if (first || fresh.length || !Merge.same(before, state.docs)) show();
        onSync(first ? 'first' : fresh.length ? 'conflict' : 'ok');
        return true;
      } catch (e) {
        if (e.status === 401) onStatus('This phone isn’t connected to your computer. On the computer, open Setup, choose “Connect my phone” and scan the code.');
        else if (e.code === 'quota_exceeded') onStatus('This phone’s storage is full, so it couldn’t merge with your computer.');
        else if (e.status === 409) onStatus('This phone’s clock and your computer’s don’t match, so they can’t merge. Set both to the right time.');
        else if (state.hosts.length && await permission() === 'denied') onStatus('The browser isn’t allowed to reach your computer. In the site settings for this app, allow access to the local network.');
        else if (!state.synced) onStatus('Your computer can’t be reached yet. Check that both are on the same Wi-Fi, and allow access to your local network if asked. Still trying.');
        else onStatus('');
        onSync('away');
        return false;
      }
    }
    // One merge at a time. A request during one runs another after it.
    function sync() {
      if (running) { again = true; return running; }
      running = (async () => { let ok; do { again = false; ok = await once(); } while (again); return ok; })().finally(() => { running = null; });
      return running;
    }
    const wake = () => { if (document.visibilityState === 'visible') sync(); };
    document.addEventListener('visibilitychange', wake);
    addEventListener('online', wake);
    setInterval(wake, 15000);
    show();
    sync();
    return {
      where: 'phone', sync,
      async put(doc, items) {
        load();
        keep({ ...state, docs: { ...state.docs, [doc]: { items: { ...(state.docs[doc] || {}).items, ...items } } } });
        show();
        sync();
      },
      state: () => ({ synced: state.synced, waiting: Merge.differing(state.docs, state.base) }),
      conflicts: () => state.conflicts,
      settle(c) { load(); keep({ ...state, conflicts: state.conflicts.filter(x => !Merge.same(x, c)) }); },
      whenSynced(f) { onSync = f; },
    };
  }

  async function hosted(onDocs, onStatus) {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    const id = user && (await user.id());
    if (!db || !id) return null;
    const col = db.collection('data/users/' + id);
    let known = null, queue = Promise.resolve();
    const slow = setTimeout(() => onStatus('Your records can’t be reached yet. Still trying.'), 10000);
    col.onSnapshot(snap => {
      if (!snap.metadata.fromCache) { clearTimeout(slow); known = new Set(snap.docs.map(d => d.id)); onStatus(''); }
      onDocs(Object.fromEntries(snap.docs.map(d => [d.id, d.data()])), !snap.metadata.fromCache);
    }, () => { clearTimeout(slow); known = null; onStatus('The connection to your records was lost. Reload the page to continue.'); });

    // Merge the items in, so two devices adding things at once both keep theirs.
    async function write(doc, items) {
      const ref = col.doc(doc);
      if (known && known.has(doc)) return ref.update({ items });
      const now = await ref.get();
      return now.exists ? ref.update({ items }) : ref.set({ items });
    }
    return {
      where: 'account',
      put(doc, items) {
        const job = queue.then(async () => {
          if (!known) throw new Error('not ready');
          try { await write(doc, items); } catch (e) {
            if (e && e.code !== 'unavailable') throw e;
            await wait(500 + Math.random() * 700);
            await write(doc, items);
          }
        });
        queue = job.catch(() => {});
        return job;
      },
    };
  }

  window.openStore = async (onDocs, onStatus) => {
    if (window.claude && window.claude.use) return hosted(onDocs, onStatus);
    if (/^http/.test(location.protocol)) {
      const pair = location.hash.match(/^#pair=([\w-]+)(?:&at=([\w.,:-]+))?$/), key = pair && pair[1];
      // Scanning again while the app is open only changes the address.
      addEventListener('hashchange', () => { if (/^#pair=/.test(location.hash)) location.reload(); });
      // Out of the address bar, so the key isn't in a bookmark or a screenshot.
      if (key) history.replaceState(null, '', '#home');
      if (key || localStorage.getItem(PHONE)) return phone(onDocs, onStatus, key, pair && pair[2] ? pair[2].split(',') : []);
      const info = await fetch('api/info').then(r => (r.ok ? r.json() : null)).catch(() => null);
      if (info && info.role === 'computer') return computer(onDocs, onStatus, info);
      if (info && info.role === 'phone') return phone(onDocs, onStatus);
    }
    return local(d => onDocs(d, true));
  };
})();
