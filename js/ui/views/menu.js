// «Més» global: ajustaments de l'app, dades i administració.
//
// Res de clínic aquí (pacients, plomes i costos tenen la seva pestanya):
// és el calaix de tot el que és de l'APLICACIÓ, no dels pacients.

import { h, btn, sectionCard } from '../dom.js';
import { t } from '../../i18n/index.js';
import { syncChip, adminButton, logoutButton } from '../components/account.js';
import { openBackupDialog } from '../components/backup.js';
import { toast } from '../modal.js';

const THEME_KEY = 'glp1.theme';
const THEMES = [
  ['light', 'menu.themeLight'],
  ['dark', 'menu.themeDark'],
  ['system', 'menu.themeSystem'],
];

/** 'light' | 'dark' | 'system' (per defecte: el del sistema). */
export function themeSetting() {
  try { return localStorage.getItem(THEME_KEY) || 'system'; } catch { return 'system'; }
}

/** Aplica el tema al document i el desa. */
export function applyTheme(value) {
  try {
    if (value === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = value;
    localStorage.setItem(THEME_KEY, value);
  } catch { /* mode privat */ }
}

function themeCard() {
  const current = themeSetting();
  return sectionCard(
    t('menu.appearance'),
    h('div', { class: 'segmented', role: 'group', 'aria-label': t('menu.appearance') },
      THEMES.map(([key, label]) => h('button', {
        type: 'button',
        class: `segmented__btn ${current === key ? 'is-selected' : ''}`,
        'aria-pressed': current === key ? 'true' : 'false',
        onClick: () => {
          applyTheme(key);
          toast(t('menu.themeSaved'), { tone: 'ok' });
        },
      }, t(label)))));
}

function dataCard() {
  return sectionCard(
    t('menu.data'),
    h('div', { class: 'stack' },
      h('p', { class: 'muted small' }, t('menu.dataHint')),
      h('div', { class: 'row row--start' },
        btn(t('export.title'), { variant: 'primary', icon: 'download', onClick: () => openBackupDialog() }),
        adminButton()),
      h('div', { class: 'row row--start' }, syncChip()),
      h('div', { class: 'row row--start' }, logoutButton())));
}

function aboutCard() {
  return sectionCard(
    t('menu.about'),
    h('div', { class: 'stack stack--tight' },
      h('p', { class: 'muted small' }, t('app.title')),
      h('p', { class: 'muted small' }, t('menu.aboutText'))));
}

export function renderMenu() {
  return h('div', { class: 'view view--menu' },
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar__titles' },
        h('h1', { class: 'topbar__title' }, t('nav.more')),
        h('p', { class: 'topbar__sub' }, t('menu.sub')))),
    themeCard(),
    dataCard(),
    aboutCard());
}
