// The installed app opens offline only if every file the page loads is on the service worker's list.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('the offline copy has every file the page loads', () => {
  const listed = [...read('sw.js').match(/FILES = \[(.*?)\]/s)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  const used = [...read('index.html').matchAll(/(?:src|href)="([^"#:]+)"/g)].map(m => m[1]);
  assert.ok(used.length > 5);
  for (const f of [...used, ...JSON.parse(read('manifest.webmanifest')).icons.map(i => i.src)]) assert.ok(listed.includes(f), f);
  for (const f of listed) assert.ok(fs.existsSync(path.join(__dirname, '..', f)), f);
});
