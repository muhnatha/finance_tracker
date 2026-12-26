// Runs the tracker on this computer and keeps the records in a file here. Start it with `npm start`.
//
// There are two doors:
//   localhost:4870  this computer only. Reads and saves records, and shows the QR code.
//   network:4871    phones. Closed until "Connect my phone" is used. It can only merge, and only with the QR code's key.
//
// The phone normally runs the copy of this app published at APP, which opens without a connection. That copy holds
// code only: records go straight between the phone and this computer, encrypted with the QR code's key.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const Merge = require('./merge.js');
const Seal = require('./seal.js');

const APP = process.env.FINANCE_TRACKER_APP || 'https://muhnatha.github.io/finance_tracker/';

const FILES = {
  '/': ['index.html', 'text/html'], '/index.html': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'],
  ...Object.fromEntries(['logic', 'merge', 'seal', 'qr', 'store', 'app', 'sw'].map(f => [`/${f}.js`, [f + '.js', 'text/javascript']])),
  ...Object.fromEntries(['icon-192.png', 'icon-512.png'].map(f => ['/' + f, [f, 'image/png']])), '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
};
const MAX_BODY = 30e6;
const MAX_AGE = 5 * 60e3; // how far apart the two clocks may be

function createTracker({ dir, port, phonePort }) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const recordsFile = path.join(dir, 'records.json'), phoneFile = path.join(dir, 'phone.json');

  // A file that exists but can't be read stops the start, so it is never overwritten with nothing.
  function load(file, empty) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return empty; throw e; }
    try { return JSON.parse(text); } catch { throw new Error(`${file} is damaged. Move it aside or repair it, then start again.`); }
  }
  // Written beside the old file and swapped in, so a crash leaves one or the other whole.
  function write(file, value) {
    const tmp = file + '.tmp', fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(value, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  }

  // Same shape as a downloaded backup.
  let docs = Merge.clean(load(recordsFile, {}).docs);
  let key = load(phoneFile, {}).key || null;
  let rev = Date.now();
  const listeners = new Set();
  const tell = (event, value) => { for (const res of listeners) res.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`); };
  function keep(next) {
    if (Merge.same(next, docs)) return;
    write(recordsFile, { app: 'finance-tracker', version: 1, docs: next });
    docs = next;
    rev = Math.max(rev + 1, Date.now());
    tell('records', { rev, docs });
  }

  const send = (res, code, value) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(value)); };
  const fail = (code, message) => Object.assign(new Error(message), { http: code });
  async function bytes(req) {
    const parts = []; let size = 0;
    for await (const p of req) { size += p.length; if (size > MAX_BODY) throw fail(413, 'Too large'); parts.push(p); }
    return Buffer.concat(parts);
  }
  async function body(req) {
    // Another website can't send this type without asking first, and only APP is ever told yes, for merging.
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw fail(415, 'Expected JSON');
    let v;
    try { v = JSON.parse((await bytes(req)).toString('utf8')); } catch { throw fail(400, 'Not JSON'); }
    if (!v || typeof v !== 'object') throw fail(400, 'Not an object');
    return v;
  }
  const page = (req, res) => {
    const f = req.method === 'GET' && FILES[req.url.split('?')[0]];
    if (!f) throw fail(404, 'Not found');
    res.writeHead(200, { 'content-type': f[1] + '; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY' });
    res.end(fs.readFileSync(path.join(__dirname, f[0])));
  };
  const serve = handle => http.createServer((req, res) => {
    handle(req, res).catch(e => {
      if (!e.http) console.error(e);
      if (res.headersSent) res.destroy(); else send(res, e.http || 500, { error: e.http ? e.message : 'Something went wrong on the computer' });
    });
  });

  // ---- This computer ----
  const own = serve(async (req, res) => {
    // A website whose name is pointed at this computer would arrive under its own name.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) throw fail(403, 'Open this as localhost');
    const at = `${req.method} ${req.url}`;
    if (at === 'GET /api/info') return send(res, 200, { app: 'finance-tracker', role: 'computer', file: recordsFile });
    if (at === 'GET /api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(`event: records\ndata: ${JSON.stringify({ rev, docs })}\n\n`);
      listeners.add(res);
      res.on('close', () => listeners.delete(res));
      return;
    }
    if (at === 'POST /api/put') {
      const change = Merge.clean((await body(req)).docs), next = { ...docs };
      for (const d in change) next[d] = { items: { ...next[d]?.items, ...change[d].items } };
      keep(next);
      return send(res, 200, { rev, docs });
    }
    if (at === 'GET /api/phone') return send(res, 200, { links: key ? links() : [] });
    if (at === 'POST /api/phone') {
      if ((await body(req)).on) {
        await openPhone();
        if (!key) { const k = crypto.randomBytes(16).toString('base64url'); write(phoneFile, { key: k }); key = k; }
      } else {
        fs.rmSync(phoneFile, { force: true }); key = null;
        await closePhone();
      }
      return send(res, 200, { links: key ? links() : [] });
    }
    return page(req, res);
  });

  // ---- Phones ----
  const allowed = req => {
    const given = Buffer.from(req.headers.authorization || ''), want = Buffer.from('Bearer ' + key);
    return !!key && given.length === want.length && crypto.timingSafeEqual(given, want);
  };
  const mergeIn = sent => {
    const merged = Merge.merge(Merge.clean(sent.base), Merge.clean(sent.docs), docs);
    keep(merged.docs);
    tell('synced', {});
    // Where to look next time, in case the network has handed out a new address.
    return { ...merged, hosts: hosts() };
  };
  const used = new Map(); // messages already taken, so a recorded one can't be sent again
  async function sealedSync(req, res) {
    const data = await bytes(req), k = key, now = Date.now();
    let sent;
    try { sent = await Seal.open(k, 'computer', data); } catch { throw fail(401, 'Scan the QR code again'); }
    if (k !== key) throw fail(401, 'Scan the QR code again');
    for (const [id, at] of used) if (now - at > 2 * MAX_AGE) used.delete(id);
    if (!(Math.abs(now - sent.at) < MAX_AGE)) throw fail(409, 'The clocks differ');
    if (typeof sent.id !== 'string' || used.has(sent.id)) throw fail(400, 'Already used');
    used.set(sent.id, now);
    const answer = await Seal.seal(k, 'phone', { ...mergeIn(sent), id: sent.id });
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(answer);
  }
  const phones = serve(async (req, res) => {
    const at = `${req.method} ${req.url}`;
    if (req.url === '/api/sync' && req.headers.origin === new URL(APP).origin) {
      res.setHeader('access-control-allow-origin', req.headers.origin);
      res.setHeader('vary', 'origin');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type', 'access-control-allow-private-network': 'true', 'access-control-max-age': '600' });
        return res.end();
      }
    }
    if (at === 'GET /api/info') return send(res, 200, { app: 'finance-tracker', role: 'phone' });
    if (at === 'POST /api/sync') {
      if (/^application\/octet-stream\b/.test(req.headers['content-type'] || '')) return sealedSync(req, res);
      if (!allowed(req)) throw fail(401, 'Scan the QR code again');
      const sent = await body(req);
      if (!allowed(req)) throw fail(401, 'Scan the QR code again');
      return send(res, 200, mergeIn(sent));
    }
    return page(req, res);
  });

  const listen = (server, ...where) => new Promise((ok, no) => {
    server.once('error', no);
    server.listen(...where, () => { server.off('error', no); ok(); });
  });
  async function openPhone() { if (!phones.listening) await listen(phones, phonePort); }
  async function closePhone() {
    if (!phones.listening) return;
    await new Promise(ok => { phones.close(ok); phones.closeAllConnections(); });
  }
  let name = os.hostname();
  if (process.platform === 'darwin') try { name = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8' }).trim() + '.local'; } catch { /* keep hostname */ }
  if (!name.includes('.')) name += '.local';
  // Addresses come first because looking up the name can take seconds. The name is there for when they change.
  function hosts() {
    const ips = Object.entries(os.networkInterfaces()).filter(([n]) => !/^(utun|bridge|docker|veth|vmnet|vbox|br-)/.test(n))
      .flatMap(([, list]) => list).filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address);
    return [...ips, name].map(host => `${host}:${phones.address().port}`);
  }
  // First the installable app, then this computer's own page for each address.
  function links() {
    const all = hosts();
    let n = all.length, app;
    do app = `${APP}#pair=${key}&at=${all.slice(0, n).join(',')}`; while (app.length > 134 && --n); // what a QR code here can hold
    return [app, ...all.reverse().map(host => `http://${host}/#pair=${key}`)];
  }

  return {
    recordsFile,
    async start() {
      await listen(own, port, '127.0.0.1');
      if (key) await openPhone();
      return { port: own.address().port, phonePort: phones.address()?.port };
    },
    async stop() {
      for (const res of listeners) res.end();
      await closePhone();
      await new Promise(ok => { own.close(ok); own.closeAllConnections(); });
    },
  };
}

module.exports = { createTracker };

if (require.main === module) {
  const port = Number(process.env.PORT) || 4870;
  (async () => {
    const t = createTracker({ dir: process.env.FINANCE_TRACKER_DIR || path.join(os.homedir(), '.finance-tracker'), port, phonePort: port + 1 });
    await t.start();
    const url = `http://localhost:${port}`;
    console.log(`Finance tracker is running at ${url}\nRecords are saved in ${t.recordsFile}\nPress Ctrl+C to stop.`);
    if (process.argv.includes('--open') && process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore' }).on('error', () => {});
  })().catch(e => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${e.port} is taken. The tracker may already be running: try http://localhost:${port}` : e.message);
    process.exit(1);
  });
}
