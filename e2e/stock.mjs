// E2E: inventari global i ESTOC LLIURE (document de l'equip).
//
//   - la vista Plomes mostra les plomes de TOTS els pacients i una secció
//     «Estoc lliure» amb les comprades i sense assignar;
//   - afegir-ne una la desa al document de l'equip (i al servidor);
//   - assignar-la la mou al tractament d'un pacient conservant presentació,
//     capacitat i PREU, i la treu de l'estoc (tomba, no esborrat físic);
//   - el cost de l'estoc lliure compta als «Costos»;
//   - tot persisteix després de recarregar.
//
//   npm run e2e

import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { login, resetServer, BASE, freezeToday, TODAY, openTab } from './helpers.mjs';

const EXE = process.env.CHROME_PATH || '/home/vinegart/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome';
const SHOTS = process.env.SHOTS_DIR || '/tmp/opencode/glp1-shots';
fs.mkdirSync(SHOTS, { recursive: true });

const problems = [];
const log = (...a) => console.log(...a);

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();

page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  const txt = m.text();
  if (m.type() === 'error') problems.push(`console.error: ${txt}`);
  if (m.type() === 'warning' && txt.includes('[i18n]')) problems.push(`i18n: ${txt}`);
});

const shot = async (name) => page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
const dialogClick = async (text) => {
  const l = page.locator('.dialog').getByRole('button', { name: text, exact: true }).first();
  await l.waitFor({ state: 'visible', timeout: 5000 });
  await l.click();
};
const freeSection = () => page.locator('.stock-free');
const freeRows = () => page.locator('.agenda__row--free');

let step = 'inici';
const at = (v) => { step = v; };

try {
  await resetServer();
  await freezeToday(page);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await login(page);

  // --- base: pacient + tractament (per poder-hi assignar després) ---------
  at('base');
  await page.getByRole('button', { name: 'Nou pacient' }).first().click();
  await page.locator('.dialog input[name="code"]').fill('P-600');
  await page.locator('.dialog input[name="name"]').fill('Estoc');
  await page.locator('.dialog').getByRole('button', { name: 'Desa', exact: true }).click();
  await page.waitForSelector('.list-card');
  await page.getByRole('button', { name: 'Entra a la fitxa' }).first().click();
  await page.waitForSelector('.tabs');
  await page.waitForSelector('.dialog select[name="drugId"]', { timeout: 8000 });
  await page.locator('.dialog select[name="drugId"]').selectOption('mounjaro');
  await page.locator('.dialog input[name="startDate"]').fill(TODAY);
  await page.locator('.dialog .dosechip').filter({ hasText: /^2,5 mg/ }).first().click();
  await page.locator('.dialog select[name="presentationMg"]').selectOption('5');
  await page.locator('.dialog').getByRole('button', { name: 'Desa', exact: true }).click();
  await page.waitForSelector('.tabs');
  log('✓ base creada');

  // --- estoc lliure buit ---------------------------------------------------
  // (sortim de la fitxa: allà no hi ha navegació inferior)
  at('estoc buit');
  await page.evaluate(() => { window.location.hash = '#/plomes'; });
  await page.waitForSelector('.view--stock', { timeout: 8000 });
  if (!(await freeSection().count())) problems.push('Falta la secció d’estoc lliure');
  const emptyTxt = (await freeSection().innerText()).replace(/\n/g, ' ');
  if (!/No hi ha cap ploma sense assignar/.test(emptyTxt)) {
    problems.push('Sense estoc no es veu el missatge buit: ' + emptyTxt.slice(0, 160));
  } else log('✓ estoc lliure present (buit)');

  // --- afegir una ploma a l'estoc -----------------------------------------
  at('alta a l’estoc');
  await page.getByRole('button', { name: 'Afegeix ploma a l’estoc' }).click();
  await page.waitForSelector('.dialog input[name="presentationMg"]', { timeout: 5000 });
  await page.locator('.dialog input[name="presentationMg"]').fill('5');
  await page.locator('.dialog input[name="priceEur"]').fill('129');
  await page.locator('.dialog input[name="startDate"]').fill(TODAY);
  await page.locator('.dialog input[name="expiryDate"]').fill('2027-06-30');
  await dialogClick('Desa');
  await page.waitForSelector('.dialog', { state: 'detached', timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(300);

  const rowTxt = (await freeRows().first().innerText().catch(() => '')).replace(/\n/g, ' ');
  if (!/Mounjaro · 5 mg/.test(rowTxt)) problems.push('La fila no identifica la ploma: ' + rowTxt);
  if (!/129,00\s*€/.test(rowTxt)) problems.push('La fila no mostra el preu: ' + rowTxt);
  if (!/240 clics/.test(rowTxt)) problems.push('La fila no mostra la capacitat: ' + rowTxt);
  if (!/sense assignar/.test(rowTxt)) problems.push('La fila no diu que és lliure: ' + rowTxt);
  else log('✓ ploma a l’estoc:', rowTxt.slice(0, 140));
  await shot('95-estoc-lliure');

  // --- el cost compta als Costos ------------------------------------------
  at('costos');
  await page.locator('.appnav__item', { hasText: 'Costos' }).first().click();
  await page.waitForSelector('.view--costs', { timeout: 8000 });
  const costsTxt = (await page.locator('.view--costs').innerText()).replace(/\n/g, ' ');
  if (!/129,00\s*€/.test(costsTxt)) problems.push('L’estoc lliure no compta als costos: ' + costsTxt.slice(0, 200));
  else log('✓ el cost de l’estoc lliure surt als Costos');

  // --- assignar-la a un pacient -------------------------------------------
  at('assignar');
  await page.locator('.appnav__item', { hasText: 'Plomes' }).first().click();
  await page.waitForSelector('.view--stock', { timeout: 8000 });
  await freeRows().first().getByRole('button', { name: 'Assigna', exact: true }).click();
  await page.waitForSelector('.dialog select[name="patientId"]', { timeout: 5000 });
  const assignTxt = (await page.locator('.dialog').innerText()).replace(/\n/g, ' ');
  if (!/NO es reassignen administracions/.test(assignTxt)) {
    problems.push('El diàleg no avisa que no es reassignen administracions: ' + assignTxt.slice(0, 200));
  } else log('✓ avís de reassignació visible al diàleg');
  const patientOptions = await page.locator('.dialog select[name="patientId"] option').allInnerTexts();
  const idx = patientOptions.findIndex((o) => /P-600/.test(o));
  if (idx < 0) problems.push('El pacient de la prova no és al selector: ' + patientOptions.join(' | '));
  else await page.locator('.dialog select[name="patientId"]').selectOption({ index: idx });
  await dialogClick('Assigna');
  await page.waitForSelector('.dialog', { state: 'detached', timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);

  const afterAssign = (await freeSection().innerText()).replace(/\n/g, ' ');
  if (/Mounjaro · 5 mg/.test(afterAssign)) problems.push('La ploma continua a l’estoc després d’assignar-la');
  else if (!/No hi ha cap ploma sense assignar/.test(afterAssign)) {
    problems.push('L’estoc no torna a estar buit: ' + afterAssign.slice(0, 160));
  } else log('✓ assignada → l’estoc torna a estar buit');

  // --- la ploma arriba al pacient amb el preu ------------------------------
  at('ploma al pacient');
  await page.locator('.appnav__item', { hasText: 'Pacients' }).first().click();
  await page.waitForSelector('.view--patients', { timeout: 8000 });
  await page.getByRole('button', { name: 'Entra a la fitxa' }).first().click();
  await page.waitForSelector('.tabs');
  await openTab(page, 'Plomes'); // Més → Plomes
  await page.waitForSelector('.view--pens', { timeout: 8000 });
  const penTxt = (await page.locator('.view--pens').innerText()).replace(/\n/g, ' ');
  if (!/129,00\s*€/.test(penTxt)) problems.push('La ploma assignada ha perdut el preu: ' + penTxt.slice(0, 240));
  else log('✓ la ploma assignada conserva el preu (129,00 €)');
  if (!/5 mg/.test(penTxt)) problems.push('La ploma assignada no mostra la presentació: ' + penTxt.slice(0, 240));
  await shot('96-ploma-assignada');

  // --- persistència --------------------------------------------------------
  at('persistència');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.view--patient', { timeout: 8000 });
  await openTab(page, 'Plomes'); // Més → Plomes
  await page.waitForSelector('.view--pens', { timeout: 8000 });
  const afterReload = (await page.locator('.view--pens').innerText()).replace(/\n/g, ' ');
  if (!/129,00\s*€/.test(afterReload)) problems.push('La ploma no persisteix després de recarregar');
  else log('✓ la ploma assignada persisteix després de recarregar');

  // la fitxa no porta navegació: es va a l'estoc per ruta directa
  await page.evaluate(() => { window.location.hash = '#/plomes'; });
  await page.waitForSelector('.view--stock', { timeout: 8000 });
  const freeAfterReload = (await freeSection().innerText()).replace(/\n/g, ' ');
  if (/Mounjaro · 5 mg/.test(freeAfterReload)) problems.push('L’estoc lliure ha ressuscitat la ploma assignada');
  else log('✓ l’estoc lliure no ressuscita la ploma assignada');
} catch (err) {
  problems.push(`pas «${step}» → ` + err.message.split('\n').slice(0, 3).join(' ⏎ '));
  await shot('99-error').catch(() => {});
}

await browser.close();

console.log('\n=== PROBLEMES ===');
if (!problems.length) console.log('cap');
else problems.forEach((p) => console.log('•', p));
process.exit(problems.length ? 1 : 0);
