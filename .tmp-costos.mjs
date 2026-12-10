import { chromium } from 'playwright-core';
import fs from 'node:fs';
const EXE = '/home/vinegart/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const BASE = 'http://127.0.0.1:8098/';
const SHOTS = '/tmp/opencode/glp1-shots';
const pass = /^GLP1_ADMIN_PASSWORD=(.+)$/m.exec(fs.readFileSync('.env','utf8'))?.[1]?.trim() || 'x';
const b = await chromium.launch({ executablePath: EXE, headless: true, args:['--no-sandbox','--disable-dev-shm-usage'] });
const ctx = await b.newContext({ viewport:{width:390,height:844}, deviceScaleFactor:2, isMobile:true, hasTouch:true });
const p = await ctx.newPage();
const problems = [];
p.on('pageerror', e => problems.push('PAGEERROR: '+e.message));
p.on('console', m => { if (m.type()==='error') problems.push('CONSOLE: '+m.text()); });
await p.addInitScript(() => { try { localStorage.setItem('glp1.today','2026-11-27'); } catch {} });
await p.goto(BASE, { waitUntil:'networkidle' });
await p.fill('.view--login input[name="username"]','admin');
await p.fill('.view--login input[name="password"]', pass);
await p.click('.view--login button[type="submit"]');
await p.evaluate(() => { window.location.hash = '#/pacients'; });
await p.waitForSelector('.view--patients', { timeout: 20000 });
await p.evaluate(async () => { const t = localStorage.getItem('glp1.token'); await fetch('/api/patients', { method:'DELETE', headers:{ Authorization:'Bearer '+t } }); });
await p.reload({ waitUntil:'networkidle' });
await p.waitForSelector('.view--patients');

// pacient + tractament
await p.getByRole('button', { name:'Nou pacient' }).first().click();
await p.locator('.dialog input[name="code"]').fill('P-400');
await p.locator('.dialog input[name="name"]').fill('Costos Test');
await p.locator('.dialog').getByRole('button', { name:'Desa', exact:true }).click();
await p.waitForSelector('.list-card');
await p.getByRole('button', { name:'Entra a la fitxa' }).first().click();
await p.waitForSelector('.dialog select[name="drugId"]', { timeout: 8000 });
await p.locator('.dialog select[name="drugId"]').selectOption('mounjaro');
await p.locator('.dialog input[name="startDate"]').fill('2026-11-01');
await p.locator('.dialog .dosechip').filter({ hasText:/^2,5 mg/ }).first().click();
await p.locator('.dialog select[name="presentationMg"]').selectOption('5');
await p.locator('.dialog').getByRole('button', { name:'Desa', exact:true }).click();
await p.waitForSelector('.tabs', { timeout: 8000 });

// dues despeses en mesos diferents
await p.evaluate(() => { const id = location.hash.split('/')[2]; window.location.hash = '#/p/' + id + '/more/treatment'; });
await p.waitForSelector('.view--treatment', { timeout: 8000 });
for (const [date, amount] of [['2026-10-15','129'], ['2026-11-20','45.50']]) {
  await p.getByRole('button', { name:'Nova despesa' }).first().click();
  await p.waitForSelector('.dialog input[name="date"]', { timeout: 5000 });
  await p.locator('.dialog input[name="date"]').fill(date);
  await p.locator('.dialog input[name="amount"]').fill(amount);
  await p.locator('.dialog input[name="notes"]').fill(date.startsWith('10') ? 'Compra ploma' : 'Subministrament');
  await p.locator('.dialog').getByRole('button', { name:'Desa', exact:true }).click();
  await p.waitForTimeout(400);
}

await p.evaluate(() => { window.location.hash = '#/costos'; });
await p.waitForSelector('.view--costs', { timeout: 8000 });
await p.waitForTimeout(400);
await p.screenshot({ path:`${SHOTS}/90-costos.png`, fullPage:true });
console.log((await p.locator('.view--costs').innerText()).replace(/\n/g,' | ').slice(0, 700));
console.log('\nPROBLEMES:', problems.length ? problems.join('\n') : 'cap');
await b.close();
