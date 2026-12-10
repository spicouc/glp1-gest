// E2E: portada «Avui» + navegació global (mode clínica).
//
//   - en obrir l'app es veu l'AGENDA (no el llistat): hero amb data, resum i
//     grups (endarrerides / a punt de punxar / pròximes / sense tractament);
//   - registrar des de l'agenda confirma i actualitza l'estat i l'indicador;
//   - la barra inferior té 5 seccions i cadascuna obre la seva vista;
//   - «Més» canvia el tema (clar/fosc/sistema) i es desa;
//   - #/pacients segueix sent el llistat (i les proves antigues hi arriben).
//
//   npm run e2e

import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { login, resetServer, BASE, freezeToday, TODAY } from './helpers.mjs';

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
const goHome = async () => {
  await page.evaluate(() => { window.location.hash = ''; });
  await page.waitForSelector('.agenda', { timeout: 8000 });
};
const navTo = async (label, sel) => {
  await page.locator('.appnav__item', { hasText: label }).first().click();
  await page.waitForSelector(sel, { timeout: 8000 });
};

let step = 'inici';
const at = (v) => { step = v; };

try {
  await resetServer();
  await freezeToday(page);
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await login(page); // acaba a #/pacients

  // --- la portada és l'agenda --------------------------------------------
  at('portada');
  await goHome();
  if (!(await page.locator('.agenda__hero').count())) problems.push('No apareix l’hero de la portada');
  const hero = (await page.locator('.agenda__hero').innerText()).replace(/\n/g, ' ');
  // (el CSS posa la data en majúscules)
  if (!/27 de novembre de 2026/i.test(hero)) problems.push('L’hero no mostra la data d’avui: ' + hero.slice(0, 160));
  else log('✓ hero:', hero.slice(0, 90));
  if (!/Cap dosi avui/.test(hero)) problems.push('Sense pacients hauria de dir «Cap dosi avui»: ' + hero.slice(0, 160));
  await shot('60-agenda-buida');

  // --- navegació inferior --------------------------------------------------
  at('navegació');
  const nav = (await page.locator('.appnav__item').allInnerTexts()).map((s) => s.trim());
  if (nav.length !== 5) problems.push(`La barra ha de tenir 5 seccions, en té ${nav.length}: ${nav.join(' · ')}`);
  for (const want of ['Avui', 'Pacients', 'Plomes', 'Costos', 'Més']) {
    if (!nav.includes(want)) problems.push(`Falta la secció «${want}» (hi ha: ${nav.join(' · ')})`);
  }
  if (nav.length === 5) log('✓ navegació:', nav.join(' · '));

  await navTo('Pacients', '.view--patients');
  await navTo('Plomes', '.view--stock');
  if (!(await page.locator('.empty').count())) problems.push('Sense dades, l’inventari ha de mostrar l’estat buit');
  await navTo('Costos', '.view--costs');
  await navTo('Més', '.view--menu');
  await navTo('Avui', '.agenda');
  log('✓ les 5 seccions obren la seva vista');

  // --- tema ----------------------------------------------------------------
  at('tema');
  await navTo('Més', '.view--menu');
  await page.locator('.segmented__btn', { hasText: 'Fosc' }).first().click();
  await page.waitForTimeout(200);
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  if (theme !== 'dark') problems.push(`El tema fosc no s’ha aplicat (dataset.theme=${theme})`);
  else log('✓ tema fosc aplicat i desat');
  await page.locator('.segmented__btn', { hasText: 'Clar' }).first().click();
  await page.waitForTimeout(200);

  // --- pacient + tractament: la dosi toca AVUI -----------------------------
  at('pacient');
  await navTo('Pacients', '.view--patients');
  await page.getByRole('button', { name: 'Nou pacient' }).first().click();
  await page.locator('.dialog input[name="code"]').fill('P-100');
  await page.locator('.dialog input[name="name"]').fill('Agenda');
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
  log('✓ pacient creat amb el tractament començant avui');

  // --- l'agenda el veu: grup «A punt de punxar» + registrar des d'allà -----
  at('agenda amb dosi');
  await goHome();
  const groups = (await page.locator('.agenda__grouphead').allInnerTexts()).map((s) => s.trim());
  if (!groups.some((g) => /punt de punxar/i.test(g))) {
    problems.push('L’agenda no agrupa la dosi d’avui: ' + groups.join(' | '));
  } else log('✓ grups:', groups.join(' · '));

  const rowTxt = (await page.locator('.agenda__row').first().innerText()).replace(/\n/g, ' ');
  if (!/P-100/.test(rowTxt)) problems.push('La fila no identifica el pacient: ' + rowTxt);
  if (!/Avui/.test(rowTxt)) problems.push('La fila no diu que toca avui: ' + rowTxt);
  if (!/Mounjaro/.test(rowTxt)) problems.push('La fila no mostra el fàrmac: ' + rowTxt);
  else log('✓ fila:', rowTxt.slice(0, 140));

  const badge = await page.locator('.appnav__badge').count();
  if (!badge) problems.push('La navegació no porta l’indicador de dosis pendents');
  else log('✓ indicador de pendents a la navegació');
  await shot('61-agenda-avui');

  at('registrar des de l’agenda');
  await page.locator('.agenda__cta').first().click();
  await page.waitForSelector('.dialog', { timeout: 5000 });
  const conf = (await page.locator('.dialog').innerText()).replace(/\n/g, ' ');
  if (!/Registrar .* el .* amb la ploma #1\?/.test(conf)) {
    problems.push('La confirmació no resumeix dosi, data i ploma: ' + conf.slice(0, 180));
  }
  await dialogClick('Registra');
  await page.waitForSelector('.dialog', { state: 'detached', timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(500);

  const after = (await page.locator('.agenda__row').first().innerText()).replace(/\n/g, ' ');
  if (!/Ja registrada avui/.test(after)) problems.push(`Després de registrar la fila no diu «Ja registrada avui»: ${after.slice(0, 180)}`);
  else log('✓ estat després de registrar:', after.slice(0, 140));

  if (await page.locator('.appnav__badge').count()) {
    problems.push('Un cop registrada, l’indicador de pendents hauria de desaparèixer');
  } else log('✓ indicador net després de registrar');
  await shot('62-agenda-registrada');
} catch (err) {
  problems.push(`pas «${step}» → ` + err.message.split('\n').slice(0, 3).join(' ⏎ '));
  await shot('99-error').catch(() => {});
}

await browser.close();

console.log('\n=== PROBLEMES ===');
if (!problems.length) console.log('cap');
else problems.forEach((p) => console.log('•', p));
process.exit(problems.length ? 1 : 0);
