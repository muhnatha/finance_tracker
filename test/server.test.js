const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* skipped below */ }

const SERVER = path.join(__dirname, '..', 'server.js');
let nextPort = 45110;
async function run(t, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-'))) {
  const port = nextPort; nextPort += 10;
  const child = spawn(process.execPath, [SERVER], { env: { ...process.env, TRACKER_PORT: port, TRACKER_DATA: dir, TRACKER_NO_OPEN: '1' } });
  let out = '';
  const exit = new Promise(r => child.on('exit', r));
  await new Promise(r => { const f = d => { out += d; if (/running at/.test(out)) r(); }; child.stdout.on('data', f); child.stderr.on('data', f); child.on('exit', r); });
  const stop = async () => { child.kill(); await exit; };
  t.after(stop);
  return { port, dir, stop, exit, out: () => out, base: `http://localhost:${port}`, file: path.join(dir, 'records.json') };
}
function ask(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((ok, no) => {
    const r = http.request(url, { method, headers }, res => { let s = ''; res.on('data', c => { s += c; }); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, text: s, json: () => JSON.parse(s) })); });
    r.on('error', no); r.end(body && JSON.stringify(body));
  });
}
const post = (base, url, body, extra = {}) => ask(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...extra }, body });
const loan = { name: 'A', amount: 5, date: '2026-12-01', pays: [] };

test('records go to a file, survive a restart, and merge', async t => {
  const a = await run(t);
  assert.equal((await post(a.base, '/api/records', { doc: 'loans', items: { one: loan } })).status, 200);
  assert.equal((await post(a.base, '/api/records', { doc: 'loans', items: { two: loan } })).status, 200);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(a.file)).docs.loans.items), ['one', 'two']);
  assert.equal(fs.readdirSync(path.join(a.dir, 'backups')).length, 1);
  await a.stop();
  const b = await run(t, a.dir);
  assert.deepEqual(Object.keys((await ask(b.base + '/api/records')).json().docs.loans.items), ['one', 'two']);
});

test('a damaged file stops the program and is left alone', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tracker-'));
  fs.writeFileSync(path.join(dir, 'records.json'), '{"docs": {"lo');
  const a = await run(t, dir);
  assert.equal(await a.exit, 1);
  assert.match(a.out(), /couldn't be read/);
  assert.equal(fs.readFileSync(a.file, 'utf8'), '{"docs": {"lo');
});

test('other websites and bad input are refused', async t => {
  const a = await run(t), good = { doc: 'loans', items: { one: loan } };
  assert.equal((await post(a.base, '/api/records', good, { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await post(a.base, '/api/records', good, { 'Content-Type': 'text/plain' })).status, 403);
  assert.equal((await ask(a.base + '/api/records', { headers: { Host: `evil.example:${a.port}` } })).status, 403);
  for (const bad of [null, { doc: '../x', items: { a: loan } }, { doc: 'loans', items: { __p: 4 } }, { doc: 'loans', items: JSON.parse('{"__proto__":{"a":1}}') }]) assert.equal((await post(a.base, '/api/records', bad)).status, 400);
  for (const p of ['/server.js', '/../package.json', '/%2e%2e/etc/passwd', '/data']) assert.equal((await ask(a.base + p)).status, 404);
  assert.equal(fs.existsSync(a.file), false);
});

test('phone access needs the code and ends when stopped', async t => {
  const a = await run(t);
  assert.deepEqual((await ask(a.base + '/api/phone')).json(), { on: false });
  const p = (await post(a.base, '/api/phone', { on: true })).json();
  if (!p.links.length) return t.skip('no network address here');
  const { url } = p.links[0], base = new URL(url).origin;
  assert.equal((await ask(base + '/')).status, 403);
  assert.equal((await ask(base + '/api/records')).status, 403);
  assert.equal((await ask(base + '/open/' + '0'.repeat(32))).status, 403);
  const Cookie = (await ask(url)).headers['set-cookie'][0].split(';')[0];
  assert.equal((await ask(base + '/api/records', { headers: { Cookie } })).json().where, 'phone');
  // The phone can't see where files are, or manage phone access.
  assert.equal((await ask(base + '/api/records', { headers: { Cookie } })).json().folder, '');
  assert.equal((await ask(base + '/api/phone', { headers: { Cookie } })).status, 404);
  await post(a.base, '/api/phone', { on: false });
  await assert.rejects(ask(base + '/', { headers: { Cookie } }));
  const again = (await post(a.base, '/api/phone', { on: true })).json();
  assert.equal((await ask(new URL(again.links[0].url).origin + '/', { headers: { Cookie } })).status, 403);
});

test('computer and phone share one set of records', { skip: !chromium && 'needs playwright' }, async t => {
  const a = await run(t), browser = await chromium.launch();
  t.after(() => browser.close());
  const errors = [], watch = p => { p.setDefaultTimeout(8000); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => /Content Security/.test(m.text()) && errors.push(m.text())); };
  const pc = await (await browser.newContext()).newPage(); watch(pc);
  await pc.goto(a.base);
  await pc.selectOption('#s-cur', 'IDR');
  await pc.locator('#s-cash').pressSequentially('5000000');
  await pc.click('#start button');
  await pc.click('nav a[href="#setup"]');
  await pc.click('[data-phone=on]');
  await pc.waitForSelector('#phonebox [data-phone=off]');
  if (!(await pc.locator('.qr').count())) return t.skip('no network address here');
  if (process.env.SHOTS) { await pc.screenshot({ path: process.env.SHOTS + '/setup.png', fullPage: true }); await pc.locator('.qr').screenshot({ path: process.env.SHOTS + '/qr.png' }); }
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage(); watch(phone);
  await phone.goto(await pc.innerText('.addr'));
  await phone.click('.fab');
  await phone.locator('#f-amount').pressSequentially('45000');
  await phone.check('[name=cat][value=Food]');
  await phone.click('#formsave');
  await pc.click('nav a[href="#home"]');
  await pc.waitForFunction(() => /4\.955\.000/.test(document.querySelector('.hero')?.innerText));
  await phone.click('nav a[href="#setup"]');
  assert.equal(await phone.locator('#phonebox').count(), 0);
  await pc.click('nav a[href="#setup"]');
  await pc.click('[data-phone=off]');
  await phone.waitForFunction(() => /can’t be reached/.test(document.getElementById('status').textContent));
  await a.stop();
  await pc.waitForFunction(() => /has stopped/.test(document.getElementById('status').textContent));
  assert.deepEqual(errors, []);
});

test('a backup can be brought in on the first screen', { skip: !chromium && 'needs playwright' }, async t => {
  const a = await run(t), browser = await chromium.launch();
  t.after(() => browser.close());
  const docs = { prefs: { items: { main: { currency: 'IDR', cash: 700000, since: '2026-12-01', sinceAt: 1 } } }, loans: { items: { one: { ...loan, amount: 200000, at: 2 }, gone: null } } };
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(a.base);
  await page.setInputFiles('#restore', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ docs })) });
  await page.waitForSelector('.hero');
  await page.waitForFunction(() => /500\.000/.test(document.querySelector('.hero').innerText));
  delete docs.loans.items.gone;
  assert.deepEqual(JSON.parse(fs.readFileSync(a.file)).docs, docs);
});
