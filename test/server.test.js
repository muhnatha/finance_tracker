const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const Seal = require('../seal.js');
const { createTracker } = require('../server.js');

const json = { 'content-type': 'application/json' };
const entry = id => ({ 'tx-2026-12': { items: { [id]: { type: 'out', amount: 1, date: '2026-12-01', at: 1 } } } });

test('saves to a file, merges with a paired phone and refuses everyone else', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let tracker = createTracker({ dir, port: 0, phonePort: 0 });
  t.after(() => tracker.stop());
  const { port } = await tracker.start();
  const own = `http://127.0.0.1:${port}`;
  const post = (url, value, headers) => fetch(url, { method: 'POST', headers: { ...json, ...headers }, body: JSON.stringify(value) });

  assert.equal((await post(own + '/api/put', { docs: entry('pc') })).status, 200);
  assert.equal((await fetch(own + '/api/put', { method: 'POST', body: '{}' })).status, 415);
  for (const p of ['/server.js', '/package.json', '/../package.json']) assert.equal((await fetch(own + p)).status, 404);
  const renamed = await new Promise(ok => http.get({ port, host: '127.0.0.1', path: '/api/phone', headers: { host: 'evil.example' } }, r => { r.resume(); ok(r.statusCode); }));
  assert.equal(renamed, 403);

  const { links } = await (await post(own + '/api/phone', { on: true })).json();
  const link = new URL(links[1]), phone = `http://127.0.0.1:${link.port}`;
  const auth = { authorization: 'Bearer ' + link.hash.slice('#pair='.length) };
  assert.equal((await fetch(phone + '/')).status, 200);
  assert.equal((await post(phone + '/api/sync', {})).status, 401);
  assert.equal((await post(phone + '/api/sync', {}, { authorization: 'Bearer nope' })).status, 401);
  for (const p of ['/api/phone', '/api/events']) assert.equal((await fetch(phone + p)).status, 404);
  assert.equal((await post(phone + '/api/put', { docs: {} }, auth)).status, 404);

  const got = await (await post(phone + '/api/sync', { base: {}, docs: entry('ph') }, auth)).json();
  assert.deepEqual(Object.keys(got.docs['tx-2026-12'].items).sort(), ['pc', 'ph']);

  // The published app: sealed both ways, from its own address only, and each message once.
  const key = link.hash.slice('#pair='.length), app = 'https://muhnatha.github.io';
  assert.ok(links[0].startsWith(`${app}/finance_tracker/#pair=${key}&at=`) && links[0].length <= 134);
  const sealed = (data, origin = app) => fetch(phone + '/api/sync', { method: 'POST', headers: { 'content-type': 'application/octet-stream', origin }, body: data });
  const message = o => Seal.seal(key, 'computer', { base: {}, docs: entry('app'), id: 'one', at: Date.now(), ...o });
  const first = await message(), res = await sealed(first);
  assert.equal(res.headers.get('access-control-allow-origin'), app);
  const raw = await res.arrayBuffer();
  assert.ok(!Buffer.from(raw).includes('tx-2026-12') && !Buffer.from(first).includes('tx-2026-12'));
  const opened = await Seal.open(key, 'phone', raw);
  assert.deepEqual([opened.id, Object.keys(opened.docs['tx-2026-12'].items).sort()], ['one', ['app', 'pc', 'ph']]);
  await assert.rejects(Seal.open(key, 'computer', raw));
  assert.equal((await sealed(first)).status, 400);
  assert.equal((await sealed(await message({ id: 'two', at: Date.now() - 36e5 }))).status, 409);
  assert.equal((await sealed(await Seal.seal('A'.repeat(22), 'computer', { id: 'x', at: Date.now() }))).status, 401);
  const ask = origin => fetch(phone + '/api/sync', { method: 'OPTIONS', headers: { origin } });
  assert.equal((await ask(app)).status, 204);
  assert.equal((await ask('https://evil.example')).headers.get('access-control-allow-origin'), null);
  got.docs = opened.docs;

  // Still there, and still paired, after a restart.
  await tracker.stop();
  tracker = createTracker({ dir, port: 0, phonePort: 0 });
  const next = await tracker.start();
  const again = await (await post(`http://127.0.0.1:${next.phonePort}/api/sync`, { base: {}, docs: {} }, auth)).json();
  assert.deepEqual(again.docs, got.docs);
  await post(`http://127.0.0.1:${next.port}/api/phone`, { on: false });
  await assert.rejects(fetch(`http://127.0.0.1:${next.phonePort}/`));
});

test('a damaged file is never overwritten', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'records.json'), '{"docs":');
  assert.throws(() => createTracker({ dir, port: 0, phonePort: 0 }), /damaged/);
  assert.equal(fs.readFileSync(path.join(dir, 'records.json'), 'utf8'), '{"docs":');
});
