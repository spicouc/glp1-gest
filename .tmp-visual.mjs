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

// netejar qualsevol dada prèvia i crear un pacient de mostra
await p.evaluate(async () => {
  const t = localStorage.getItem('glp1.token');
  await fetch('/api/patients', { method:'DELETE', headers:{ Authorization:'Bearer '+t } });
});
await p.reload({ waitUntil:'networkidle' });
await p.waitForSelector('.view--patients');

await p.getByRole('button', { name: 'Nou pacient' }).first().click();
await p.locator('.dialog input[name="code"]').fill('P-200');
await p.locator('.dialog input[name="name"]').fill('Maria Puig');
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
await p.waitForTimeout(600);
await p.screenshot({ path:`${SHOTS}/70-fitxa.png`, fullPage:true });

// tornar a la portada (la fitxa no porta navegació inferior)
await p.evaluate(() => { window.location.hash = ''; });
await p.waitForSelector('.agenda', { timeout: 8000 });
await p.waitForTimeout(300);

for (const [label, sel, name] of [['Pacients','.view--patients','71-pacients'],['Plomes','.view--stock','72-plomes'],['Costos','.view--costs','73-costos'],['Més','.view--menu','74-menu']]) {
  await p.locator('.appnav__item', { hasText: label }).first().click();
  await p.waitForSelector(sel, { timeout: 8000 });
  await p.waitForTimeout(400);
  await p.screenshot({ path:`${SHOTS}/${name}.png`, fullPage:true });
  console.log('✓', label, '→', (await p.locator(sel).innerText()).replace(/\n/g,' | ').slice(0,220));
}
console.log('\nPROBLEMES:', problems.length ? problems.join('\n') : 'cap');
await b.close();
