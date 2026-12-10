// Encaminador hash. Rutes globals (mode clínica) + fitxa del pacient:
//   #/               → «Avui» (agenda de TOTS els pacients)      ← portada
//   #/pacients       → llistat (només identitat)
//   #/plomes         → inventari global de plomes
//   #/costos         → costos i compres
//   #/mes            → ajustaments, còpies, administració
//   #/p/:id[/:tab[/secció]] → fitxa del pacient (Ara · Registre · Calendari · Més)
// Cada canvi de ruta provoca un re-render complet (l'app és petita i local).
//
// La fitxa del pacient té 4 pestanyes i una sola pantalla d'entrada:
//   Ara · Registre · Calendari · Més
// Tot el que no és «Ara» (detalls tècnics, inventari, pes, historial) viu dins
// Més, com a seccions amb ruta pròpia: #/p/<id>/more/<secció>.
//
// Compatibilitat: les rutes antigues #/p/<id>/treatment|pens|health|history es
// llegeixen com a «Més → secció», així cap enllaç antic ni marcador es trenca.

import { state, update } from './state.js';

export const TABS = ['now', 'direct', 'calendar', 'more'];
export const MORE_SECTIONS = ['treatment', 'pens', 'health', 'history'];
export const DEFAULT_SECTION = 'treatment';

/** Rutes antigues de pestanya → secció dins de «Més». */
const LEGACY_SECTIONS = new Set(MORE_SECTIONS);

function parsePatient(parts) {
  const id = decodeURIComponent(parts[1]);
  let tab = parts[2] && TABS.includes(parts[2]) ? parts[2] : null;
  let section = null;

  // #/p/<id>/treatment  →  #/p/<id>/more/treatment
  if (!tab && parts[2] && LEGACY_SECTIONS.has(parts[2])) {
    tab = 'more';
    section = parts[2];
  }

  if (tab === 'more') {
    section = parts[3] && MORE_SECTIONS.includes(parts[3])
      ? parts[3]
      : (section || DEFAULT_SECTION);
  }

  return { name: 'patient', params: { id, tab: tab || 'now', section } };
}

/** Rutes que porten la navegació inferior global. */
export const NAV_ROUTES = ['agenda', 'patients', 'stock', 'costs', 'menu'];

export function parseHash(hash = window.location.hash) {
  const raw = (hash || '').replace(/^#/, '');
  const parts = raw.split('/').filter(Boolean);
  if (parts[0] === 'p' && parts[1]) return parsePatient(parts);
  if (parts[0] === 'admin') return { name: 'admin', params: {} };
  if (parts[0] === 'backup') return { name: 'backup', params: {} };
  if (parts[0] === 'pacients') return { name: 'patients', params: {} };
  if (parts[0] === 'plomes') return { name: 'stock', params: {} };
  if (parts[0] === 'costos') return { name: 'costs', params: {} };
  if (parts[0] === 'mes') return { name: 'menu', params: {} };
  // '' i 'avui' → portada de la clínica
  return { name: 'agenda', params: {} };
}

export function agendaPath() {
  return '#/';
}

export function patientsPath() {
  return '#/pacients';
}

export function stockPath() {
  return '#/plomes';
}

export function costsPath() {
  return '#/costos';
}

export function menuPath() {
  return '#/mes';
}

export function patientPath(id, tab = 'now') {
  return `#/p/${encodeURIComponent(id)}/${tab}`;
}

/** #/p/<id>/more/<secció> (Tractament, Plomes, Pes/EA, Historial). */
export function morePath(id, section = DEFAULT_SECTION) {
  const safe = MORE_SECTIONS.includes(section) ? section : DEFAULT_SECTION;
  return `#/p/${encodeURIComponent(id)}/more/${safe}`;
}

export function navigate(path, { replace = false } = {}) {
  if (replace) window.history.replaceState(null, '', path);
  else window.location.hash = path;
  if (replace) {
    state.route = parseHash();
    update('route');
  }
}

let started = false;

export function startRouter() {
  if (started) {
    state.route = parseHash();
    return state.route;
  }
  started = true;
  const handle = () => {
    state.route = parseHash();
    update('route');
  };
  window.addEventListener('hashchange', handle);
  state.route = parseHash();
  return state.route;
}
