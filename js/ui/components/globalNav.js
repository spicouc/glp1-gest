// Navegació inferior global: les 5 seccions de la clínica.
//
//   Avui · Pacients · Plomes · Costos · Més
//
// És una barra FIXA (position: fixed) que `app.js` afegeix a les vistes
// globals; la fitxa del pacient NO la porta, perquè allà ja hi ha les seves
// 4 pestanyes i la pantalla d'entrada ha de seguir sent mínima.

import { h, icon } from '../dom.js';
import { t } from '../../i18n/index.js';
import { agendaPath, patientsPath, stockPath, costsPath, menuPath } from '../router.js';

const ITEMS = [
  { key: 'agenda', label: 'nav.agenda', icon: 'clock', path: agendaPath },
  { key: 'patients', label: 'nav.patients', icon: 'users', path: patientsPath },
  { key: 'stock', label: 'nav.stock', icon: 'syringe', path: stockPath },
  { key: 'costs', label: 'nav.costs', icon: 'euro', path: costsPath },
  { key: 'menu', label: 'nav.more', icon: 'dots', path: menuPath },
];

/**
 * @param {string} active  clau de la ruta activa ('agenda' | 'patients' | …)
 * @param {{badge?: number}} [opts]  nombre a mostrar a la pestanya «Avui»
 */
export function globalNav(active, opts = {}) {
  return h(
    'nav',
    { class: 'appnav', 'aria-label': t('nav.main') },
    ITEMS.map((item) =>
      h(
        'button',
        {
          type: 'button',
          class: `appnav__item ${active === item.key ? 'is-active' : ''}`,
          'aria-current': active === item.key ? 'page' : undefined,
          onClick: () => {
            // Re-renderitzem encara que sigui la mateixa ruta: l'agenda es
            // refresca quan es torna a ella després de registrar una dosi.
            window.location.hash = item.path();
          },
        },
        icon(item.icon),
        h('span', {}, t(item.label)),
        item.key === 'agenda' && opts.badge
          ? h('span', { class: 'appnav__badge' }, String(opts.badge))
          : null
      )
    )
  );
}
