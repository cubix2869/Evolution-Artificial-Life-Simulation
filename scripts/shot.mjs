import { chromium } from 'playwright-core';
const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? '/tmp/shot';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
await page.goto(url);
await page.waitForTimeout(1500); await page.screenshot({ path: `${out}-0.png` });
await page.waitForTimeout(5000); await page.screenshot({ path: `${out}-1.png` });
const btn = page.getByText('Begin experiment');
if (await btn.count()) await btn.first().click();
await page.waitForTimeout(2500); await page.screenshot({ path: `${out}-2.png` });
for (const step of ['Next', 'Next', 'Next']) { const b = page.getByText(step, { exact: true }); if (await b.count()) { await b.first().click(); await page.waitForTimeout(1200); await page.screenshot({ path: `${out}-3${step}${Math.random().toString(36).slice(2,4)}.png` }); } }
console.log(logs.slice(0, 40).join('\n'));
await browser.close();
