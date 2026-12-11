// Browser UI tests (node:test + playwright-core). Run with `npm run test:ui`:
// builds nothing itself; expects `dist/` to exist and starts `vite preview` on port 4179.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const PORT = 4179;
const URL = `http://localhost:${PORT}/`;
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
let server, browser, page;
const errors = [];

before(async () => {
  server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ executablePath: CHROME, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('evolution.onboarded', '1'));
  await page.goto(URL);
});
after(async () => { await browser?.close(); server?.kill(); });

const tip = (t) => page.locator(`[data-tip^="${t}"]`).first();
const live = () => page.locator('.topbar .live').innerText();

test('intro shows the title and Escape enters the laboratory view', async () => {
  await page.getByText('EVOLUTION', { exact: true }).first().waitFor();
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  await page.locator('.topbar .live').waitFor({ timeout: 10000 });
  await page.locator('.bottombar').waitFor();
});

test('the simulation clock advances with no panels open', async () => {
  const clock = page.locator('.topbar .mono').last();
  const a = await clock.innerText();
  await page.waitForTimeout(2200);
  assert.notEqual(await clock.innerText(), a);
});

test('Space pauses and resumes', async () => {
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  assert.match(await live(), /PAUSED/);
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  assert.doesNotMatch(await live(), /PAUSED/);
});

test('+ and - change the requested speed', async () => {
  const on = () => page.locator('.speeds .sbtn.on').innerText();
  assert.equal(await on(), '1×');
  await page.keyboard.press('+');
  await page.waitForTimeout(150);
  assert.equal(await on(), '2×');
  await page.keyboard.press('-');
  await page.waitForTimeout(150);
  assert.equal(await on(), '1×');
});

test('number keys switch overlays and the bottom bar reflects it', async () => {
  await page.keyboard.press('2');
  await page.waitForTimeout(150);
  assert.equal(await page.locator('.obtn.on').innerText(), 'Energy');
  await page.keyboard.press('1');
  await page.waitForTimeout(150);
  assert.equal(await page.locator('.obtn.on').innerText(), 'Natural');
});

test('toolbar opens a panel and Escape closes it', async () => {
  await tip('Observation').click();
  await page.getByText('Observation records').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  assert.equal(await page.getByText('Observation records').count(), 0);
});

test('typing in a text field does not trigger shortcuts', async () => {
  await tip('New experiment').click();
  const seed = page.locator('.drawer input[type="text"], .drawer input:not([type])').nth(1);
  await seed.click();
  await seed.fill('');
  await page.keyboard.type('a 2 h');
  assert.equal(await seed.inputValue(), 'a 2 h');
  assert.doesNotMatch(await live(), /PAUSED/);
  assert.equal(await page.locator('.obtn.on').innerText(), 'Natural');
  await page.keyboard.press('Escape'); // blur is not enough: Escape in an input is ignored by design
  await page.locator('.drawer .x, .drawer [aria-label="Close"], .drawer button:has(svg)').first().click().catch(() => {});
  await page.mouse.click(1300, 450);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
});

test('selecting an organism shows its real data in the inspector', async () => {
  await tip('Evolutionary history').click();
  const head = page.locator('.inspector .insp-head');
  // the notable-organism lookup can come back empty on a given tick; retry a few times
  for (let k = 0; k < 4 && !(await head.count()); k++) {
    await page.getByText('Trace a notable living lineage').click();
    await head.waitFor({ timeout: 2500 }).catch(() => {});
  }
  // the header can render a moment before the organism's data arrives
  await page.locator('.inspector .insp-head', { hasText: /ORG-\d{6}/ }).waitFor({ timeout: 5000 });
  // status is real data: alive, or dead if it died in the meantime
  await page.locator('.inspector .insp-head', { hasText: /Alive|Dead|died/i }).waitFor({ timeout: 5000 });
  await page.keyboard.press('Escape'); // close panel
  await page.keyboard.press('Escape'); // clear selection
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.inspector').count(), 0);
});

test('importing a corrupted experiment file shows an understandable error', async () => {
  const bad = '/tmp/evolution-bad-save.json';
  writeFileSync(bad, '{"format":"evolution-experiment","version":1,"settings":null}');
  await tip('Laboratory').click();
  await page.getByText('Save & export', { exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Import file').click();
  await (await chooser).setFiles(bad);
  const toast = page.locator('.toast.error');
  await toast.waitFor({ timeout: 5000 });
  assert.match(await toast.innerText(), /corrupt|incomplete|failed/i);
});

test('a counterfactual fork keeps branch A running and comparable live', async () => {
  await page.keyboard.press('Escape');
  await page.mouse.click(1300, 450);
  await page.keyboard.press('Escape');
  await tip('Laboratory').click();
  await page.getByText('Save & export', { exact: true }).click();
  await page.getByText('Fork (counterfactual)').click();
  const chip = page.locator('.bottombar').getByText('Branch A');
  await chip.waitFor({ timeout: 8000 });
  // pause branch B; branch A catches up to the same simulated time. With no
  // change made, determinism means both branches must be identical.
  await page.keyboard.press('Space');
  await page.waitForTimeout(3500);
  const txt = await page.locator('.bottombar').innerText();
  const main = +txt.match(/Population\s+(\d+)/)[1];
  const a = +txt.match(/Branch A\s+(\d+)/)[1];
  assert.match(txt, /in step/);
  assert.equal(a, main);
  await page.keyboard.press('Space');
  await tip('Observation').click();
  const opt = page.locator('option', { hasText: 'branch A · live' });
  await opt.waitFor({ state: 'attached', timeout: 5000 });
  await page.getByText('Branch A is the unchanged continuation').waitFor();
  assert.ok((await page.locator('.chart path[stroke-dasharray], svg [stroke-dasharray]').count()) > 0);
  await page.keyboard.press('Escape');
});

test('significant moments are captured and can be revisited', async () => {
  await page.getByText('10×', { exact: true }).first().click();
  await tip('Laboratory').click();
  await page.getByText('Timeline', { exact: true }).click();
  await page.getByText('Moments you can revisit').waitFor({ timeout: 40000 });
  // moments are also kept in IndexedDB so they survive a page reload
  let stored = 0;
  for (let i = 0; i < 20 && stored === 0; i++) {
    stored = await page.evaluate(() => new Promise((res) => {
      const r = indexedDB.open('evolution');
      r.onsuccess = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('moments')) return res(0);
        const q = db.transaction('moments').objectStore('moments').count();
        q.onsuccess = () => res(q.result); q.onerror = () => res(0);
      };
      r.onerror = () => res(0);
    }));
    if (!stored) await page.waitForTimeout(250);
  }
  assert.ok(stored > 0, 'a moment was stored in IndexedDB');
  await page.locator('.card', { hasText: 'Moments you can revisit' }).getByRole('button', { name: 'Revisit', exact: true }).first().click();
  const toast = page.locator('.toast', { hasText: 'Revisiting' });
  await toast.waitFor({ timeout: 8000 });
  await page.locator('.topbar .live').waitFor();
  await page.getByText('1×', { exact: true }).first().click();
});

test('every icon-only button has an accessible name', async () => {
  const unnamed = await page.$$eval('button.ibtn', (bs) => bs.filter((b) => !(b.getAttribute('aria-label') || b.textContent.trim())).length);
  assert.equal(unnamed, 0);
  assert.equal(await page.locator('.toasts[aria-live="polite"]').count(), 1);
});

test('ecosystem sound is off by default and toggles on and off', async () => {
  const btn = tip('Ecosystem sound');
  assert.doesNotMatch(await btn.getAttribute('class'), /\bon\b/);
  await btn.click();
  await page.waitForTimeout(1500); // a few HUD updates drive the soundscape
  assert.match(await btn.getAttribute('class'), /\bon\b/);
  await btn.click();
  await page.waitForTimeout(300);
  assert.doesNotMatch(await btn.getAttribute('class'), /\bon\b/);
});

test('a Laboratory experiment runs trial generations and switches to chemotaxis trials', async () => {
  await tip('New experiment').click();
  await page.getByText('THE LONG WALK', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Begin experiment', exact: true }).click();
  await page.locator('.topbar .live', { hasText: 'TRIAL' }).waitFor({ timeout: 15000 });
  const gen = page.locator('.topbar .stat', { hasText: 'Trial gen' }).locator('.mono');
  assert.equal(await gen.innerText(), '000');
  await tip('Laboratory').click();
  await page.getByRole('button', { name: 'Trial', exact: true }).click();
  await page.locator('select').filter({ has: page.locator('option[value="target"]') }).selectOption('target');
  await page.getByText('Chemotaxis assay', { exact: false }).waitFor();
  await page.getByText('MAX', { exact: true }).first().click();
  await page.waitForFunction(() => {
    const el = [...document.querySelectorAll('.topbar .stat')].find((e) => e.textContent.includes('Trial gen'));
    return el && Number(el.querySelector('.mono').textContent) >= 1;
  }, null, { timeout: 60000 });
  assert.notEqual(await page.locator('.topbar .stat', { hasText: 'Best' }).locator('.mono').innerText(), '—');
  await page.getByText('1×', { exact: true }).first().click();
  await page.keyboard.press('Escape');
});

test('a saved experiment loads back from the stored list after switching experiments', async () => {
  await page.locator('.topbar .live').waitFor();
  await tip('Laboratory').click();
  await page.getByRole('button', { name: 'Save & export', exact: true }).click();
  await page.getByPlaceholder('Save name').fill('ui save test');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.toast', { hasText: 'Experiment saved' }).waitFor({ timeout: 15000 });
  const savedGen = Number(await page.locator('.topbar .stat', { hasText: 'Trial gen' }).locator('.mono').innerText());
  assert.ok(savedGen >= 1);
  await page.keyboard.press('Escape');
  // switch to an ecosystem, then load the laboratory save back
  await tip('New experiment').click();
  await page.getByText('GENESIS', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Begin experiment', exact: true }).click();
  await page.locator('.topbar .live', { hasText: 'LIVE' }).waitFor({ timeout: 15000 });
  await tip('Laboratory').click();
  await page.getByRole('button', { name: 'Save & export', exact: true }).click();
  await page.locator('.item', { hasText: 'ui save test' }).getByRole('button', { name: 'Load', exact: true }).click();
  await page.locator('.toast', { hasText: 'Loaded ui save test' }).waitFor({ timeout: 15000 });
  await page.locator('.topbar .live', { hasText: 'TRIAL' }).waitFor({ timeout: 15000 });
  const gen = Number(await page.locator('.topbar .stat', { hasText: 'Trial gen' }).locator('.mono').innerText());
  assert.ok(gen >= savedGen);
  await page.keyboard.press('Escape');
});

test('the best laboratory organism can be released into a new ecosystem', async () => {
  await tip('Laboratory').click();
  await page.getByRole('button', { name: 'Trial', exact: true }).click();
  const release = page.getByRole('button', { name: 'Release into new ecosystem', exact: true });
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Release into new ecosystem' && !b.disabled), null, { timeout: 15000 });
  await release.click();
  await page.locator('.topbar .live', { hasText: 'LIVE' }).waitFor({ timeout: 15000 });
  await page.keyboard.press('Escape');
  // 80 founders plus 16 copies of the laboratory organism
  await page.waitForFunction(() => {
    const b = [...document.querySelectorAll('.bstat')].find((e) => e.textContent.startsWith('Population'));
    return b && Number(b.querySelector('b').textContent) >= 92;
  }, null, { timeout: 10000 });
});

test('an exported experiment file imports back, and history exports as CSV', async () => {
  await tip('Laboratory').click();
  await page.getByRole('button', { name: 'Save & export', exact: true }).click();
  const dl = page.waitForEvent('download');
  await page.getByText('Export experiment').click();
  const file = '/tmp/evolution-ui-export.json';
  await (await dl).saveAs(file);
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(saved.format, 'evolution-experiment');
  assert.ok(saved.organisms.length > 0);
  const chooser = page.waitForEvent('filechooser');
  await page.getByText('Import file').click();
  await (await chooser).setFiles(file);
  await page.locator('.toast', { hasText: 'Experiment imported' }).waitFor({ timeout: 15000 });
  await page.locator('.topbar .live', { hasText: 'LIVE' }).waitFor({ timeout: 15000 });
  await page.keyboard.press('Escape');
  await tip('Observation').click();
  const csvDl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV' }).first().click();
  const csvFile = '/tmp/evolution-ui-history.csv';
  await (await csvDl).saveAs(csvFile);
  const lines = readFileSync(csvFile, 'utf8').trim().split('\n');
  const head = lines[0].split(',');
  assert.equal(head[0], 'time');
  assert.ok(head.includes('population'));
  assert.ok(lines.length >= 2);
  for (const v of lines[lines.length - 1].split(',')) assert.ok(Number.isFinite(Number(v)), `CSV value ${v}`);
  await page.keyboard.press('Escape');
});

test('no uncaught page errors occurred', () => {
  assert.deepEqual(errors, []);
});
