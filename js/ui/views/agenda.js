// Portada «Avui»: la clínica d'un cop d'ull.
//
// És la primera pantalla en obrir l'app (`#/`) i respon a tres preguntes:
//   1. qui toca punxar AVUI?
//   2. qui va ENDARRERIT?
//   3. què queda per fer (pròxims 7 dies) i qui encara no té tractament?
//
// Tot es deriva de `core/calc` (mateixa font que la fitxa): aquí NO es calcula
// res d'una altra manera. Registrar des d'aquí fa EXACTAMENT el mateix camí que
// des de la fitxa (`registerFlow` → `createQuickAdmin` → confirma + Desfés).

import { h, btn, chip, emptyState, penNumber } from '../dom.js';
import { t } from '../../i18n/index.js';
import { navigate, patientPath, morePath } from '../router.js';
import { state } from '../state.js';
import { diffDays, fmtLong, fmtShort, todayISO, weekdayMon, WEEKDAYS_CA } from '../../core/dates.js';
import {
  activeTreatment,
  buildAlerts,
  nextDueDate,
  lastAdministration,
  treatmentDrug,
  visibleTreatments,
} from '../../core/calc.js';
import { doseToRegister, registerDose, resolvePen } from '../components/registerFlow.js';

const GROUPS = [
  { key: 'late', title: 'agenda.late' },
  { key: 'today', title: 'agenda.today' },
  { key: 'next', title: 'agenda.next' },
  { key: 'none', title: 'agenda.noTreatment' },
];

/** Delta relatiu a la data prevista: <0 endarrerida · 0 avui · >0 futur. */
function deltaLabel(delta) {
  if (delta === 0) return t('now.dueToday');
  if (delta < 0) return delta === -1 ? t('now.dueAgo1') : t('now.dueAgo', { n: -delta });
  return delta === 1 ? t('now.dueIn1') : t('now.dueIn', { n: delta });
}

/**
 * Files de l'agenda (tots els pacients actius, agrupades).
 * Exposada també per a l'indicador de la navegació inferior.
 */
export function agendaRows(today = todayISO()) {
  return state.patients
    .filter((p) => !p.archived)
    .map((patient) => {
      const treatment = activeTreatment(patient);
      if (!treatment) {
        return {
          patient,
          treatment: null,
          kind: 'none',
          meta: visibleTreatments(patient).length
            ? t('agenda.pausedTreatment')
            : t('agenda.noTreatment'),
        };
      }

      const due = nextDueDate(treatment) || today;
      const delta = diffDays(today, due);
      const last = lastAdministration(treatment);
      const doneToday = Boolean(last && last.date === today);
      const pen = resolvePen(patient, treatment);
      const drug = treatmentDrug(treatment);
      const next = doseToRegister(treatment, pen, due);

      const kind = delta < 0 ? 'late' : delta === 0 ? 'today' : 'next';
      const penLabel = pen
        ? `${t('agenda.penShort')} #${penNumber(treatment.pens, pen.id)}`
        : t('agenda.noPen');

      return {
        patient,
        treatment,
        kind,
        due,
        delta,
        doneToday,
        pen,
        dose: next.valid ? next.label : '—',
        meta: [drug ? drug.label : treatment.drugId, penLabel].join(' · '),
        alerts: buildAlerts(patient, today).filter((a) => a.severity === 'danger').length,
      };
    });
}

function rowNode(row) {
  const { patient } = row;

  if (row.kind === 'none') {
    return h('li', { class: 'agenda__row' },
      h('button', {
        type: 'button',
        class: 'agenda__open',
        onClick: () => navigate(patientPath(patient.id)),
      },
      h('span', { class: 'agenda__who' },
        h('b', { class: 'agenda__name' }, patient.name ? `${patient.code} · ${patient.name}` : patient.code),
        h('span', { class: 'agenda__meta' }, row.meta)),
      h('span', { class: 'agenda__when' },
        h('b', { class: 'agenda__delta' }, '—'),
        h('span', { class: 'agenda__dose' }, '—'))),
      btn(t('agenda.setup'), {
        variant: 'secondary',
        icon: 'pill',
        cls: 'agenda__cta',
        onClick: () => navigate(morePath(patient.id, 'treatment')),
      }));
  }

  const tone = row.kind === 'late'
    ? 'late'
    : row.kind === 'today'
      ? 'due'
      : (row.doneToday ? 'ok' : '');

  const when = row.doneToday
    ? t('now.registered')
    : deltaLabel(row.delta);

  const doseLine = row.doneToday
    ? t('now.nextIs', { date: fmtShort(row.due) })
    : row.dose;

  const registerBtn = (row.kind === 'late' || row.kind === 'today') && row.treatment
    ? btn(t('agenda.register'), {
        variant: 'accent',
        icon: 'syringe',
        cls: 'agenda__cta',
        onClick: () => registerDose({
          patient,
          treatment: row.treatment,
          date: row.due,
          pen: row.pen,
        }),
      })
    : null;

  return h('li', { class: `agenda__row agenda__row--${row.kind}` },
    h('button', {
      type: 'button',
      class: 'agenda__open',
      'aria-label': t('agenda.open', { name: patient.name || patient.code }),
      onClick: () => navigate(patientPath(patient.id)),
    },
    h('span', { class: 'agenda__who' },
      h('b', { class: 'agenda__name' }, patient.name ? `${patient.code} · ${patient.name}` : patient.code),
      h('span', { class: 'agenda__meta' },
        row.meta,
        row.alerts
          ? chip(t(row.alerts === 1 ? 'agenda.alerts1' : 'agenda.alertsN', { n: row.alerts }), { tone: 'danger' })
          : null)),
    h('span', { class: 'agenda__when' },
      h('b', { class: `agenda__delta ${tone ? `agenda__delta--${tone}` : ''}` }, when),
      h('span', { class: 'agenda__dose' }, doseLine))),
    registerBtn);
}

function hero(rows, today) {
  const late = rows.filter((r) => r.kind === 'late').length;
  const due = rows.filter((r) => r.kind === 'today').length;
  const next7 = rows.filter((r) => r.kind === 'next' && r.delta <= 7).length;
  const alerts = rows.reduce((n, r) => n + (r.alerts || 0), 0);

  const stat = (value, label) => h('span', { class: 'agenda__stat' },
    h('b', {}, String(value)),
    h('span', {}, label));

  const title = due === 0
    ? (late === 0 ? t('agenda.heroNone') : t('agenda.heroOnlyLate', { n: late }))
    : (due === 1 ? t('agenda.hero1') : t('agenda.heroN', { n: due }));

  return h('div', { class: 'agenda__hero' },
    h('span', { class: 'agenda__date' },
      `${WEEKDAYS_CA[weekdayMon(today)].toUpperCase()} · ${fmtLong(today)}`),
    h('h1', { class: 'agenda__title' }, title),
    h('div', { class: 'agenda__stats' },
      stat(due, t('agenda.statToday')),
      stat(late, t('agenda.statLate')),
      stat(next7, t('agenda.statNext')),
      alerts ? stat(alerts, t('agenda.statAlerts')) : null));
}

export function renderAgenda() {
  const today = todayISO();
  const rows = agendaRows(today);

  const body = rows.length
    ? GROUPS.map((g) => {
        const items = rows.filter((r) => r.kind === g.key);
        if (!items.length) return null;
        return h('section', { class: 'agenda__group' },
          h('h2', { class: 'agenda__grouphead' }, t(g.title)),
          h('ul', { class: 'agenda__list' }, items.map(rowNode)));
      })
    : emptyState(
        t('agenda.empty'),
        t('agenda.emptyHint'),
        btn(t('patients.new'), { variant: 'primary', icon: 'plus', onClick: () => navigate('#/pacients') })
      );

  const view = h('div', { class: 'view view--agenda agenda' },
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar__titles' },
        h('h1', { class: 'topbar__title' }, t('nav.agenda')),
        h('p', { class: 'topbar__sub' }, t('agenda.sub'))),
      h('div', { class: 'topbar__actions' },
        btn(t('patients.new'), { variant: 'ghost', icon: 'plus', onClick: () => navigate('#/pacients') }))),
    hero(rows, today),
    body);

  return view;
}
