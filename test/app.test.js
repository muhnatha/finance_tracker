// Drives the real page in Chromium. Skipped when Playwright isn't installed.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
let chromium;
try { ({ chromium } = require('playwright')); } catch { /* skipped below */ }
const URL_ = 'file://' + path.join(__dirname, '..', 'index.html');

// Stands in for claude.ai's database: update() refuses a missing document and merges deeply.
function fakeClaude() {
  const KEY = 'fake-db', load = () => JSON.parse(localStorage.getItem(KEY) || '{}');
  const merge = (a, b) => { for (const k in b) a[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] ? merge(a[k], b[k]) : b[k]; return a; };
  let tell;
  const snap = () => ({ metadata: { fromCache: false }, docs: Object.entries(load()).map(([id, d]) => ({ id, exists: true, data: () => d })) });
  const write = d => { localStorage.setItem(KEY, JSON.stringify(d)); tell(snap()); };
  const col = {
    onSnapshot(f) { tell = f; setTimeout(() => f(snap()), 30); },
    doc: id => ({
      get: async () => ({ exists: id in load(), metadata: { fromCache: false } }),
      set: async v => { const d = load(); d[id] = v; write(d); },
      update: async v => { const d = load(); if (!d[id]) throw { code: 'invalid_argument' }; merge(d[id], v); write(d); },
    }),
  };
  window.claude = { use: async n => ({ db: { collection: p => { if (p !== 'data/users/me') throw new TypeError(p); return col; } }, user: { id: async () => 'me' } })[n] || null };
}

for (const hosted of [false, true]) {
  test(`the whole flow, ${hosted ? 'saved to the account' : 'saved in the browser'}`, { skip: !chromium && 'needs playwright' }, async t => {
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    if (hosted) await page.addInitScript(fakeClaude);
    const type = (sel, v) => page.locator(sel).pressSequentially(v);
    const saved = async () => { await page.click('#formsave'); await page.waitForFunction(() => !document.getElementById('dlg').open); };
    const go = v => page.click(`nav a[href="#${v}"]`);
    const figures = async () => (await page.locator('.hero').innerText()).match(/[\d.]{3,}/g);

    await page.goto(URL_);
    await page.selectOption('#s-cur', 'IDR');
    await type('#s-cash', '5000000');
    await page.click('#start button');

    await page.click('.fab');
    await page.check('[name=type][value=in]');
    await type('#f-amount', '8000000');
    await page.check('[name=cat][value=Salary]');
    await saved();
    await page.click('.fab');
    await type('#f-amount', '45000');
    await page.check('[name=cat][value="+new"]');
    await page.fill('#f-newcat', '<b>Pets</b>');
    await saved();

    await go('lent');
    await page.click('[data-act=loan]');
    await type('#f-amount', '500000');
    await page.fill('#f-name', 'Friend');
    await saved();
    await page.click('[data-act=pay]');
    await type('#f-amount', '900000');
    await page.click('#formsave');
    assert.match(await page.textContent('#formerr'), /500\.000 is still out/);
    await page.click('text=Half');
    await saved();
    assert.deepEqual((await figures())[0], '250.000');

    await go('invest');
    await page.click('[data-act=inv]');
    await page.fill('#f-name', 'Fund');
    await type('#f-amount', '2000000');
    await type('#f-worth', '2150000');
    await page.uncheck('#f-cash');
    await saved();
    await page.click('[data-act=put]');
    await type('#f-amount', '100000');
    await saved();
    await page.click('[data-act=value]');
    await type('#f-amount', '2300000');
    await saved();
    assert.deepEqual((await figures()).slice(0, 3), ['2.300.000', '2.100.000', '200.000']);

    // A weekly plan with two dates behind it: undo setting it up, then set it up, confirm, undo, confirm.
    const setPlan = async () => {
      await page.click('.record [data-act=plan]');
      await type('#f-amount', '50000');
      await page.check('[name=every][value=week]');
      await page.fill('#f-next', await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - 7); return Logic.localDay(d); }));
      await saved();
      await page.waitForSelector('.due');
    };
    const noBox = () => page.waitForFunction(() => !document.querySelector('.due'));
    await setPlan();
    await page.click('#toast button');
    await noBox();
    await setPlan();
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/plan.png`, fullPage: true });
    assert.match(await page.innerText('.due'), /2 payments of Rp\s50\.000/);
    await page.click('[data-settle="1"]');
    await noBox();
    assert.equal((await figures())[1], '2.200.000');
    await page.click('#toast button');
    await page.waitForSelector('.due');
    assert.equal((await figures())[1], '2.100.000');
    await page.click('[data-settle=""]');
    await noBox();
    assert.equal((await figures())[1], '2.100.000');

    // 5.000.000 + 8.000.000 − 45.000 − 500.000 + 250.000 − 100.000, still there after a reload
    await go('home');
    await page.reload();
    await page.waitForSelector('.hero');
    assert.deepEqual(await figures(), ['15.155.000', '12.605.000', '2.300.000', '250.000']);

    // Move an entry to another month, delete it, undo.
    await go('money');
    await page.fill('#fq', 'pets');
    await page.click('.item');
    const last = await page.evaluate(() => Logic.shiftMonth(Logic.localDay().slice(0, 7), -1) + '-10');
    await page.fill('#f-date', last);
    await saved();
    await page.waitForFunction(() => !document.querySelector('.item'));
    await page.click('[data-shift="-1"]');
    await page.click('.item');
    await page.click('#formdel');
    await page.waitForFunction(() => !document.querySelector('.item'));
    await page.click('#toast button');
    await page.waitForSelector('.item');

    for (const width of [360, 720, 1200]) {
      await page.setViewportSize({ width, height: 800 });
      for (const v of ['home', 'money', 'invest', 'lent', 'setup']) {
        await go(v);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${v} overflows at ${width}`);
      }
    }
    assert.deepEqual(errors, []);
  });
}
