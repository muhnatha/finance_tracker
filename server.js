// Runs the tracker on this computer and keeps the records in a file here.
// Needs only Node.js. Start it with one of the start- files, or `npm start`.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const qrcode = require('./vendor/qrcode.js');

const PORT = Number(process.env.TRACKER_PORT || 4280);
// Outside the program's folder, so replacing the program never touches the records.
const DIR = process.env.TRACKER_DATA || path.join(os.homedir(), 'finance-tracker-data');
const FILE = path.join(DIR, 'records.json');
const BACKUPS = path.join(DIR, 'backups');
const KEEP_BACKUPS = 30;
const PHONE_MS = 2 * 60 * 60 * 1000;
const MAX_BODY = 20 * 1024 * 1024;
const PAGES = { '/': 'index.html', '/index.html': 'index.html' };
for (const f of ['style.css', 'logic.js', 'store.js', 'app.js', 'fonts/inter-400.woff2', 'fonts/inter-500.woff2', 'fonts/inter-600.woff2', 'fonts/space-grotesk-700.woff2']) PAGES['/' + f] = f;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2' };

// ---------- records ----------
let docs = {};
function loadRecords() {
  fs.mkdirSync(BACKUPS, { recursive: true, mode: 0o700 });
  let text;
  try { text = fs.readFileSync(FILE, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  const file = JSON.parse(text);
  if (!file || typeof file.docs !== 'object' || !file.docs) throw new Error('it has no records in it');
  docs = file.docs;
}
function writeRecords(next) {
  // The first change of a day keeps a copy of how things stood before it.
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const copy = path.join(BACKUPS, `records-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`);
  if (fs.existsSync(FILE) && !fs.existsSync(copy)) {
    fs.copyFileSync(FILE, copy);
    const old = fs.readdirSync(BACKUPS).filter(f => /^records-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(0, -KEEP_BACKUPS);
    for (const f of old) fs.unlinkSync(path.join(BACKUPS, f));
  }
  // Write beside the file, then swap, so a power cut never leaves half a file.
  const tmp = FILE + '.tmp', fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify({ app: 'finance-tracker', version: 1, docs: next }, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, FILE);
  docs = next;
}
const isRecord = v => v && typeof v === 'object' && !Array.isArray(v);
function put(doc, items) {
  if (!/^(tx-\d{4}-\d{2}|loans|inv|prefs)$/.test(doc) || !isRecord(items)) return false;
  const list = Object.entries(items);
  if (!list.length || !list.every(([id, v]) => /^[\w-]{1,64}$/.test(id) && id !== '__proto__' && (v === null || isRecord(v)))) return false;
  writeRecords({ ...docs, [doc]: { items: { ...(docs[doc] || {}).items, ...items } } });
  return true;
}

// ---------- answering requests ----------
const watchers = new Set();
const tellAll = () => { for (const w of watchers) w.write('data: changed\n\n'); };

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readJson(req) {
  return new Promise((ok, no) => {
    const parts = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { no(new Error('too big')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch (e) { no(e); } });
    req.on('error', no);
  });
}

async function answer(req, res, onPhone) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  const url = new URL(req.url, 'http://x').pathname;
  if (req.method === 'POST') {
    // Another website open in the browser must not be able to change records.
    if (req.headers.origin !== `http://${req.headers.host}` || !/^application\/json\b/.test(req.headers['content-type'] || '')) return send(res, 403, { error: 'refused' });
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'unreadable' }); }
    if (url === '/api/records') {
      if (!isRecord(body) || !put(body.doc, body.items)) return send(res, 400, { error: 'not a record' });
      send(res, 200, { docs });
      return tellAll();
    }
    if (url === '/api/phone' && !onPhone) {
      if (body && body.on) await openPhone(); else closePhone();
      return send(res, 200, phoneState());
    }
  } else if (req.method === 'GET') {
    if (PAGES[url]) return send(res, 200, fs.readFileSync(path.join(__dirname, PAGES[url])), TYPES[path.extname(PAGES[url])]);
    if (url === '/api/records') return send(res, 200, { app: 'finance-tracker', where: onPhone ? 'phone' : 'computer', folder: onPhone ? '' : DIR, docs });
    if (url === '/api/phone' && !onPhone) return send(res, 200, phoneState());
    if (url === '/api/changes') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write('retry: 3000\ndata: hello\n\n');
      watchers.add(res);
      res.on('close', () => watchers.delete(res));
      return;
    }
  }
  send(res, 404, { error: 'not found' });
}
const guard = f => (req, res) => Promise.resolve().then(() => f(req, res)).catch(e => {
  console.error('Problem:', e.message);
  if (!res.headersSent) send(res, 500, { error: 'failed' }); else res.end();
});

// This computer only. Checking Host stops a website from posing as this address.
const main = http.createServer(guard((req, res) => {
  if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) return send(res, 403, { error: 'refused' });
  return answer(req, res, false);
}));

// ---------- phone access: a second door, shut unless asked for ----------
let phone = null;
function addresses() {
  const list = [];
  for (const [name, nets] of Object.entries(os.networkInterfaces())) {
    for (const n of nets || []) if ((n.family === 'IPv4' || n.family === 4) && !n.internal && !n.address.startsWith('169.254.')) list.push({ name, ip: n.address });
  }
  const score = a => (/vethernet|virtual|vmware|vbox|docker|wsl|^br-|^veth|tailscale|utun|tun|tap/i.test(a.name) ? 10 : 0) + (a.ip.startsWith('192.168.') ? 0 : a.ip.startsWith('10.') ? 1 : 2);
  return list.sort((a, b) => score(a) - score(b)).map(a => a.ip);
}
function qr(text) {
  const q = qrcode(0, 'M');
  q.addData(text); q.make();
  const n = q.getModuleCount(); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return { size: n + 8, path: d };
}
function phoneState() {
  if (!phone) return { on: false };
  return { on: true, until: phone.until, links: addresses().map(ip => { const url = `http://${ip}:${phone.port}/open/${phone.key}`; return { url, qr: qr(url) }; }) };
}
function closePhone() {
  if (!phone) return;
  clearTimeout(phone.timer);
  phone.server.close();
  for (const s of phone.sockets) s.destroy();
  phone = null;
}
async function openPhone() {
  closePhone();
  const key = crypto.randomBytes(16).toString('hex'), sockets = new Set();
  const server = http.createServer(guard((req, res) => {
    if (!phone || !addresses().some(ip => req.headers.host === `${ip}:${phone.port}`)) return send(res, 403, { error: 'refused' });
    if (req.method === 'GET' && req.url === `/open/${key}`) {
      res.writeHead(302, { 'Set-Cookie': `tracker=${key}; HttpOnly; SameSite=Lax; Path=/`, Location: '/', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      return res.end();
    }
    if (!(req.headers.cookie || '').split(/;\s*/).includes(`tracker=${key}`)) return send(res, 403, 'Scan the code on your computer again to open the tracker.', 'text/plain; charset=utf-8');
    return answer(req, res, true);
  }));
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  // A steady port lets a firewall permission given once keep working.
  const listen = port => new Promise((ok, no) => { server.once('error', no); server.listen(port, '0.0.0.0', () => { server.removeListener('error', no); ok(); }); });
  await listen(PORT + 1).catch(() => listen(0));
  phone = { key, server, sockets, port: server.address().port, until: Date.now() + PHONE_MS, timer: setTimeout(closePhone, PHONE_MS) };
  phone.timer.unref();
}

// ---------- start ----------
const here = `http://localhost:${PORT}/`;
function openBrowser() {
  if (process.env.TRACKER_NO_OPEN) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', here]] : process.platform === 'darwin' ? ['open', [here]] : ['xdg-open', [here]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
try { loadRecords(); } catch (e) {
  console.error(`\nYour records file couldn't be read: ${e.message}\n  ${FILE}\n\nNothing was changed. Earlier copies are in:\n  ${BACKUPS}\nTo go back to one, copy it over records.json and start again.\n`);
  process.exit(1);
}
main.on('error', e => {
  if (e.code !== 'EADDRINUSE') { console.error(e.message); process.exit(1); }
  http.get(here + 'api/records', r => {
    let t = ''; r.on('data', c => { t += c; }); r.on('end', () => {
      if (t.includes('"app":"finance-tracker"')) { console.log('The tracker is already running. Opening it.'); openBrowser(); setTimeout(() => process.exit(0), 500); }
      else { console.error(`Another program is using port ${PORT}. Set TRACKER_PORT to a different number and try again.`); process.exit(1); }
    });
  }).on('error', () => { console.error(`Port ${PORT} is in use.`); process.exit(1); });
});
main.listen(PORT, '127.0.0.1', () => {
  console.log(`\nMy money tracker is running at ${here}\nYour records are in ${FILE}\n\nKeep this window open while you use it. Close it to stop.\n`);
  openBrowser();
});
