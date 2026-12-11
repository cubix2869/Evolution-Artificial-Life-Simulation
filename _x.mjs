import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const logs=[]; page.on('pageerror', (e) => logs.push(e.message));
await page.goto('http://localhost:4173/'); await page.waitForTimeout(1200);
await page.keyboard.press('Escape'); await page.waitForTimeout(1500);
for (const s of ['Skip','Got it','Close']) { const b = page.getByRole('button',{name:s}); if (await b.count()) await b.first().click().catch(()=>{}); }
const lab = page.getByRole('button', { name: /laborator/i });
console.log('lab buttons', await lab.count());
if (await lab.count()) { await lab.first().click(); await page.waitForTimeout(800); }
await page.screenshot({ path: '/tmp/lab1.png' });
const cond = page.getByText('Conditions', { exact: false });
if (await cond.count()) { await cond.first().scrollIntoViewIfNeeded(); await page.waitForTimeout(300); }
await page.screenshot({ path: '/tmp/lab2.png' });
console.log(logs.join('\n')); await browser.close();
