import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
const server = spawn('npx', ['vite', 'preview', '--port', '4181', '--strictPort', '--bypass-lock'], { stdio: 'ignore' });
const URL = 'http://localhost:4181/';
for (let i = 0; i < 60; i++) { try { if ((await fetch(URL)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); }
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(e.message));
await page.addInitScript(() => localStorage.setItem('evolution.onboarded', '1'));
await page.goto(URL);
await page.waitForTimeout(800); await page.keyboard.press('Escape');
await page.locator('.topbar .live').waitFor();
await page.getByText('10×', { exact: true }).first().click();
await page.locator('[data-tip^="Laboratory"]').first().click();
await page.getByText('Timeline', { exact: true }).click();
await page.getByText('Moments you can revisit').waitFor({ timeout: 60000 });
const before = await page.locator('.card', { hasText: 'Moments you can revisit' }).getByRole('button', { name: 'Revisit', exact: true }).count();
// save manually so Continue loads this run
await page.waitForTimeout(1500);
await page.evaluate(async () => {});
await page.locator('.card', { hasText: 'Moments you can revisit' }).getByRole('button', { name: 'Revisit', exact: true }).first().click();
await page.locator('.toast', { hasText: 'Revisiting' }).waitFor({ timeout: 8000 });
await page.waitForTimeout(1500);
await page.reload();
await page.getByText('Continue observation').waitFor();
await page.waitForTimeout(800);
await page.getByText('Continue observation').click();
await page.locator('.topbar .live').waitFor();
await page.locator('[data-tip^="Laboratory"]').first().click();
await page.getByText('Timeline', { exact: true }).click();
let after = 0;
for (let i = 0; i < 20 && !after; i++) { await page.waitForTimeout(500); after = await page.locator('.card', { hasText: 'Moments you can revisit' }).getByRole('button', { name: 'Revisit', exact: true }).count(); }
console.log('before', before, 'after reload', after, 'errors', errs);
await browser.close(); server.kill();
