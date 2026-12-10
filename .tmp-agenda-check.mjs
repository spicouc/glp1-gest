import { chromium } from 'playwright-core';
import fs from 'node:fs';
const EXE = '/home/vinegart/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const BASE = 'http://127.0.0.1:8098/';
const SHOTS = '/tmp/opencode/glp1-shots';
fs.mkdirSync(SHOTS, { recursive: true });

const raw = fs.readFileSync('.env', 'utf8');
const pass = /^GLP1_ADMIN_PASSWORD=(.+)$/m.exec(raw)?.[1]?.trim() || 'admin1234-change-me';

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('PAGEERROR: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') problems.push('CONSOLE: ' + m.text()); });

await page.addInitScript(() => { try { localStorage.setItem('glp1.today', '2026-11-27'); } catch {} });
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForSelector('.view--login', { timeout: 20000 });
await page.fill('.view--login input[name="username"]', 'admin');
await page.fill('.view--login input[name="password"]', pass);
await page.click('.view--login button[type="submit"]');

try {
  await page.waitForSelector('.agenda', { timeout: 15000 });
  console.log('✓ portada = agenda');
} catch { problems.push('no apareix .agenda; cos: ' + (await page.locator('#app-root').innerText().catch(()=>'?')).slice(0,200)); }

await page.screenshot({ path: `${SHOTS}/50-agenda.png`, fullPage: true });
console.log('--- agenda ---\n' + (await page.locator('.agenda').innerText().catch(()=>'(cap)')).slice(0, 900));

const nav = await page.locator('.appnav__item').allInnerTexts();
console.log('nav:', nav.map(s=>s.trim()).join(' · '));
if (nav.length !== 5) problems.push('nav inferior amb ' + nav.length + ' elements');

for (const [label, sel] of [['Pacients','.view--patients'], ['Plomes','.view--stock'], ['Costos','.view--costs'], ['Més','.view--menu'], ['Avui','.agenda']]) {
  await page.locator('.appnav__item', { hasText: label }).first().click();
  try { await page.waitForSelector(sel, { timeout: 5000 }); console.log('✓ nav →', label); }
  catch { problems.push('nav → ' + label + ' no obre ' + sel); }
}
await page.screenshot({ path: `${SHOTS}/51-menu.png`, fullPage: true });

// fosc
await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
await page.locator('.appnav__item', { hasText: 'Avui' }).first().click();
await page.waitForTimeout(300);
await page.screenshot({ path: `${SHOTS}/52-agenda-fosc.png`, fullPage: true });
await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });

console.log('\n=== PROBLEMES ===');
console.log(problems.length ? problems.join('\n') : 'cap');
await browser.close();
process.exit(problems.length ? 1 : 0);
