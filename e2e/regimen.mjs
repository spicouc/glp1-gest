// E2E: règim del tractament (fases → dates futures).
//
//   - Més → Tractament mostra la targeta «Règim i properes dosis» amb les
//     fases i les dates pendents;
//   - «Actualitza les dates futures» recalcula amb PREVISUALITZACIÓ i
//     confirmació (mai es genera a cegues);
//   - registrar des de la fila crea l'administració i tanca la proposta;
//   - el calendari ja NO té mode Pla ni eines de pintar/esborrar;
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
const rows = () => page.locator('.upcome').count();

let step = 'inici';
const at = (v) => { step = v; };

try {
  await resetServer();
  await freezeToday(page);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await login(page);

  // --- base: pacient + tractament (avui, 2,5 mg, ploma de 5 mg/240 clics) --
  at('base');
  await page.getByRole('button', { name: 'Nou pacient' }).first().click();
  await page.locator('.dialog input[name="code"]').fill('P-300');
  await page.locator('.dialog input[name="name"]').fill('Règim');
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

  // --- la targeta de règim -------------------------------------------------
  at('règim');
  await openTab(page, 'Tractament');
  await page.waitForSelector('.regimen', { timeout: 8000 });
  const card = (await page.locator('.regimen').innerText()).replace(/\n/g, ' ');
  if (!/Règim i properes dosis/.test(card)) problems.push('Falta el títol de la targeta: ' + card.slice(0, 160));
  else log('✓ targeta de règim present');

  const phases = await page.locator('.schedules__row').count();
  if (!phases) problems.push('No es veuen les fases del règim');
  else log(`✓ ${phases} fase/s al règim`);
  if (!/Fase actual · 2,5 mg/.test(card)) problems.push('La xip no diu la fase vigent: ' + card.slice(0, 200));

  // font oficial del fàrmac visible (issue #5)
  const srcTxt = (await page.locator('.drug-source').first().innerText().catch(() => '')).replace(/\n/g, ' ');
  const srcHref = await page.locator('.drug-source a').first().getAttribute('href').catch(() => null);
  if (!/Font oficial/.test(srcTxt)) problems.push('No es veu la font oficial del fàrmac: ' + srcTxt.slice(0, 120));
  else if (!/^https:\/\//.test(srcHref || '')) problems.push('La font no és un enllaç https: ' + srcHref);
  else log('✓ font oficial:', srcTxt.slice(0, 110));

  // fora l'antic planificador i les eines de pintar
  if (await page.locator('.plantools').count()) problems.push('Encara hi ha eines de pintar/esborrar');
  if (await page.locator('.segmented--calendar').count()) problems.push('Encara hi ha l’alternança Registre|Pla');
  log('✓ sense planificador manual ni eines de pintar');

  // --- actualitzar les dates (previsualització + confirmació) --------------
  at('actualitzar dates');
  await page.getByRole('button', { name: 'Actualitza les dates futures' }).click();
  await page.waitForSelector('.dialog', { timeout: 5000 });
  const preview = (await page.locator('.dialog').innerText()).replace(/\n/g, ' ');
  if (!/Previsualització del pla/.test(preview)) problems.push('No apareix la previsualització: ' + preview.slice(0, 160));
  if (!/\d{2}\/\d{2}\/\d{4}/.test(preview)) problems.push('La previsualització no llista dates: ' + preview.slice(0, 200));
  else log('✓ previsualització:', preview.slice(0, 130));
  await shot('80-règim-previsualitzacio');
  await dialogClick('Genera el pla');
  await page.waitForSelector('.dialog', { state: 'detached', timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(400);

  const n = await rows();
  if (n < 1) problems.push('No s’ha creat cap data pendent');
  else log(`✓ ${n} dates pendents creades`);

  const first = (await page.locator('.upcome').first().innerText()).replace(/\n/g, ' ');
  // el pla comença a l'inici de la fase (avui) i continua cada 7 dies
  if (!/27\/11\/2026/.test(first)) problems.push('La primera data no és l’inici de la fase (27/11/2026): ' + first);
  if (!/30 clics/.test(first)) problems.push('La dosi no és la de la fase (30 clics): ' + first);
  if (!/#1/.test(first)) problems.push('La fila no diu la ploma: ' + first);
  else log('✓ fila:', first.slice(0, 120));
  const all = (await page.locator('.regimen').innerText()).replace(/\n/g, ' ');
  if (!/04\/12\/2026/.test(all)) problems.push('No es veu la data següent (04/12/2026): ' + all.slice(0, 300));
  else log('✓ setmana següent present (04/12/2026)');
  await shot('81-règim-dates');

  // --- registrar des de la fila -------------------------------------------
  at('registrar des del règim');
  await page.locator('.upcome__register').first().click();
  await page.waitForTimeout(600);
  const after = await rows();
  if (after !== n - 1) problems.push(`Registrar no ha tancat la proposta (${n} → ${after})`);
  else log(`✓ proposta registrada i tancada (${n} → ${after})`);

  // la fitxa del dia (accions de la data) s'obre des de la fila
  await page.locator('.upcome .btn--icon').first().click();
  await page.waitForSelector('.dialog', { timeout: 5000 });
  const sheet = (await page.locator('.dialog').innerText()).replace(/\n/g, ' ');
  if (!/Ajorna|Omet|Cancel·la/.test(sheet)) {
    problems.push('La fitxa de la data no té les accions d’estat: ' + sheet.slice(0, 200));
  } else log('✓ fitxa del dia amb ajorna/ometre/cancel·lar');
  await dialogClick('Tanca').catch(async () => {
    await page.locator('.dialog__header button').click();
  });
  await page.waitForSelector('.dialog', { state: 'detached', timeout: 5000 }).catch(() => {});

  // --- consentiment de continuació automàtica (per defecte desactivat) -----
  at('consentiment');
  const autoSwitch = page.locator('.regimen__auto input');
  if (!(await autoSwitch.count())) {
    problems.push('Falta l’interruptor de continuació automàtica al règim');
  } else {
    if (await autoSwitch.isChecked()) problems.push('La continuació ha de venir DESACTIVADA per defecte');
    await autoSwitch.check();
    await page.waitForTimeout(400);
    if (!(await page.locator('.regimen__auto input').isChecked())) problems.push('No s’ha activat la continuació');
    else log('✓ continuació automàtica: es pot activar des del règim');
  }

  // --- el calendari només registra ----------------------------------------
  at('calendari');
  await openTab(page, 'Calendari');
  await page.waitForSelector('.calgrid', { timeout: 8000 });
  if (await page.locator('.segmented--calendar').count()) problems.push('El calendari encara té l’alternança de mode');
  if (await page.locator('.plantools').count()) problems.push('El calendari encara té eines de disseny');
  const calTxt = (await page.locator('.view--calendar').innerText()).replace(/\n/g, ' ');
  if (!/Registra|registre/i.test(calTxt)) problems.push('El calendari no ofereix registre ràpid: ' + calTxt.slice(0, 160));
  else log('✓ calendari de registre sense eines de disseny');
  await shot('82-calendari');

  // --- persistència --------------------------------------------------------
  at('persistència');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.view--patient', { timeout: 8000 });
  await openTab(page, 'Tractament');
  await page.waitForSelector('.regimen', { timeout: 8000 });
  const persisted = await rows();
  if (persisted !== after) problems.push(`Les dates no persisteixen (${after} abans, ${persisted} després)`);
  else log(`✓ ${persisted} dates després de recarregar`);

  const autoPersisted = await page.locator('.regimen__auto input').isChecked().catch(() => null);
  if (autoPersisted !== true) problems.push('El consentiment de continuació no ha persistit');
  else log('✓ consentiment desat');
} catch (err) {
  problems.push(`pas «${step}» → ` + err.message.split('\n').slice(0, 3).join(' ⏎ '));
  await shot('99-error').catch(() => {});
}

await browser.close();

console.log('\n=== PROBLEMES ===');
if (!problems.length) console.log('cap');
else problems.forEach((p) => console.log('•', p));
process.exit(problems.length ? 1 : 0);
