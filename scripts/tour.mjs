// Visual tour: lab mode + every panel. Usage: node scripts/tour.mjs [url] [outPrefix]
import { chromium } from 'playwright-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? '/tmp/tour';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
page.on('console', (m) => { if (m.type() !== 'log') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.addInitScript(() => localStorage.setItem('evolution.onboarded', '1'));
await page.goto(url);
await page.waitForTimeout(800);
await page.keyboard.press('Escape');
await page.waitForTimeout(1500);
const tip = (t) => page.locator(`[data-tip^="${t}"]`).first();
const shot = async (n) => { await page.waitForTimeout(900); await page.screenshot({ path: `${out}-${n}.png` }); };
// ecosystem: let it run at 10x
await page.getByText('10×', { exact: true }).first().click().catch(() => {});
await page.waitForTimeout(6000);
for (const [n, t] of [['observe', 'Observation'], ['history', 'Evolutionary history'], ['lab', 'Laboratory'], ['specimens', 'Hall of specimens'], ['newexp', 'New experiment'], ['help', 'Controls']]) {
  await tip(t).click(); await shot(n); await tip(t).click().catch(() => {});
}
await tip('Environmental events').click(); await shot('events'); await page.keyboard.press('Escape');
await page.keyboard.press('5'); await shot('overlay-eco'); await page.keyboard.press('1');
// lab mode
await tip('New experiment').click(); await page.waitForTimeout(500);
const lw = page.getByText(/long walk/i).first();
if (await lw.count()) { await lw.click(); await page.waitForTimeout(400); const go = page.getByText(/^(Start|Begin|Create)/).first(); if (await go.count()) await go.click(); }
await page.waitForTimeout(12000); await shot('labmode');
await tip('Laboratory').click(); await shot('labpanel');
console.log(logs.slice(0, 40).join('\n') || 'no console errors');
await browser.close();
