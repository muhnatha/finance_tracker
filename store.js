// Where records are kept. Same interface in both places:
//   on claude.ai  a private database that follows the person to every device
//   elsewhere     this browser's localStorage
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

  window.openStore = async (onDocs, onStatus) =>
    window.claude && window.claude.use ? hosted(onDocs, onStatus) : local(d => onDocs(d, true));
})();
