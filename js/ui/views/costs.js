// Costos de la clínica: quant costa el tractament, de qui i quan.
//
// Consolidació de TOTS els pacients (tot en cèntims enters, mai floats):
//   · total gastat = preus de plomes + despeses registrades
//   · aquest mes   = plomes donades d'alta aquest mes + despeses del mes
//   · per pacient  = el mateix, partint per pacient, amb dosis registrades
//   · compres      = llistat cronològic de tot allò que s'ha pagat
//
// Res d'aquí inventa preus: el que no té `priceCents` surt com «sense preu».

import { h, btn, emptyState, formatEur, formatNumber } from '../dom.js';
import { t } from '../../i18n/index.js';
import { navigate, patientPath } from '../router.js';
import { state } from '../state.js';
import { fmtShort, monthLabel, todayISO } from '../../core/dates.js';
import { getDrug } from '../../core/drugs.js';
import { visibleFreePens } from '../../data/clinic.js';
import {
  allAdministrations,
  treatmentCosts,
  treatmentDrug,
  visiblePens,
  visibleTreatments,
} from '../../core/calc.js';

const monthOf = (iso) => (iso ? String(iso).slice(0, 7) : null);

/** Tot el que es pot comptar, consolidat. */
export function costSummary(today = todayISO()) {
  const month = monthOf(today);
  const perPatient = [];
  const purchases = [];
  const byMonth = new Map(); // 'YYYY-MM' -> cèntims
  const byDrug = new Map();  // drugId -> { label, cents, doses }
  let totalCents = 0;
  let monthCents = 0;
  let purchaseCount = 0;
  let doses = 0;

  const addMonth = (iso, cents) => {
    const key = monthOf(iso);
    if (!key || !cents) return;
    byMonth.set(key, (byMonth.get(key) || 0) + cents);
  };
  const addDrug = (treatment, drug, cents, n) => {
    const key = treatment.drugId;
    const cur = byDrug.get(key) || { label: drug ? drug.label : key, cents: 0, doses: 0 };
    cur.cents += cents;
    cur.doses += n;
    byDrug.set(key, cur);
  };

  for (const patient of state.patients) {
    if (patient.archived) continue;
    for (const treatment of visibleTreatments(patient)) {
      const costs = treatmentCosts(treatment);
      const drug = treatmentDrug(treatment);
      const n = allAdministrations(treatment).length;
      const penRows = visiblePens(treatment);

      if (costs.totalCents || n) {
        perPatient.push({
          patient,
          treatment,
          drug,
          costs,
          doses: n,
          perDoseCents: n && costs.totalCents ? Math.round(costs.totalCents / n) : null,
        });
      }

      totalCents += costs.totalCents;
      doses += n;
      addDrug(treatment, drug, costs.totalCents, n);

      // Plomes amb preu → compra (amb la data d'alta de la ploma)
      for (const pen of penRows) {
        if (pen.priceCents == null) continue;
        const cents = Math.round(Number(pen.priceCents));
        purchaseCount += 1;
        if (monthOf(pen.startDate) === month) monthCents += cents;
        addMonth(pen.startDate, cents);
        purchases.push({
          date: pen.startDate || null,
          cents,
          label: `${drug ? drug.label : treatment.drugId} · #${pen.presentationMg ? `${formatNumber(pen.presentationMg)} mg` : '?'}`,
          patient,
          source: 'pen',
        });
      }

      // Despeses registrades
      for (const cost of treatment.costs || []) {
        if (cost.deletedAt) continue;
        const cents = cost.amountCents == null ? 0 : Math.round(Number(cost.amountCents));
        if (monthOf(cost.date) === month) monthCents += cents;
        addMonth(cost.date, cents);
        if (cost.kind === 'pen') purchaseCount += 1;
        purchases.push({
          date: cost.date || null,
          cents,
          label: cost.notes || t(`costs.kind${cost.kind === 'pen' ? 'Pen' : cost.kind === 'admin' ? 'Admin' : 'Other'}`),
          patient,
          source: cost.kind,
        });
      }
    }
  }

  // Estoc lliure: plomes comprades i sense pacient assignat (són compres)
  for (const free of visibleFreePens()) {
    if (free.priceCents == null) continue;
    const cents = Math.round(Number(free.priceCents));
    const drug = getDrug(free.drugId);
    purchaseCount += 1;
    totalCents += cents;
    if (monthOf(free.startDate) === month) monthCents += cents;
    addMonth(free.startDate, cents);
    addDrug({ drugId: free.drugId }, drug, cents, 0);
    purchases.push({
      date: free.startDate || null,
      cents,
      label: `${drug ? drug.label : free.drugId}${
        free.presentationMg ? ` · ${formatNumber(free.presentationMg)} mg` : ''}`,
      patient: null,
      source: 'pen',
    });
  }

  perPatient.sort((a, b) => b.costs.totalCents - a.costs.totalCents);
  purchases.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  // Mesos i fàrmacs, del més alt al més baix
  const months = [...byMonth.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([key, cents]) => ({ key, cents, label: monthLabel(`${key}-01`) }));
  const drugs = [...byDrug.values()].sort((a, b) => b.cents - a.cents);

  return {
    totalCents,
    monthCents,
    months,
    drugs,
    purchaseCount,
    purchases,
    perPatient,
    doses,
    perDoseCents: doses && totalCents ? Math.round(totalCents / doses) : null,
  };
}

function stat(value, label) {
  return h('div', { class: 'stat' },
    h('span', { class: 'stat__label' }, label),
    h('span', { class: 'stat__value' }, value));
}

function patientRow(row) {
  const { patient, drug, costs, doses, perDoseCents } = row;
  return h('button', {
    type: 'button',
    class: 'agenda__row agenda__row--cost',
    onClick: () => navigate(patientPath(patient.id)),
  },
  h('span', { class: 'agenda__who' },
    h('b', { class: 'agenda__name' }, patient.name ? `${patient.code} · ${patient.name}` : patient.code),
    h('span', { class: 'agenda__meta' },
      `${drug ? drug.label : '—'} · ${t('costs.doses')}: ${doses}`)),
  h('span', { class: 'agenda__when' },
    h('b', { class: 'agenda__delta' }, formatEur(costs.totalCents)),
    h('span', { class: 'agenda__dose' },
      perDoseCents ? `${formatEur(perDoseCents)}/${t('costs.perDose')}` : t('costs.noPrice'))));
}

/** Barra proporcional al més car (el mes o el fàrmac de referència). */
function bar(cents, max) {
  const pct = max > 0 ? Math.max(4, Math.round((cents / max) * 100)) : 0;
  return h('span', { class: 'costbar' },
    h('span', { class: 'costbar__fill', style: `width: ${pct}%` }));
}

function monthRow(m, max) {
  return h('li', { class: 'purchase' },
    h('span', { class: 'purchase__date' }, m.label),
    bar(m.cents, max),
    h('span', { class: 'purchase__cents' }, formatEur(m.cents)));
}

function drugRow(d, max) {
  return h('li', { class: 'purchase' },
    h('span', { class: 'purchase__date' }, d.label),
    bar(d.cents, max),
    h('span', { class: 'purchase__cents' }, formatEur(d.cents)),
    h('span', { class: 'purchase__who' },
      t(d.doses === 1 ? 'costs.doses1' : 'costs.dosesN', { n: d.doses })));
}

function purchaseRow(p) {
  return h('li', { class: 'purchase' },
    h('span', { class: 'purchase__date' }, p.date ? fmtShort(p.date) : '—'),
    h('span', { class: 'purchase__label' }, p.label),
    h('span', { class: 'purchase__who' },
      p.patient ? (p.patient.name || p.patient.code) : t('stock.freeStatus')),
    h('span', { class: 'purchase__cents' }, formatEur(p.cents)));
}

/** CSV senzill: pacient, fàrmac, dosis, plomes, altres, total. */
function exportCsv(rows) {
  const head = ['pacient', 'codi', 'fàrmac', 'dosis', 'plomes_eur', 'altres_eur', 'total_eur'];
  const lines = [head.join(';')];
  for (const r of rows) {
    lines.push([
      `"${(r.patient.name || '').replace(/"/g, '""')}"`,
      r.patient.code,
      `"${(r.drug ? r.drug.label : '').replace(/"/g, '""')}"`,
      r.doses,
      (r.costs.penCents / 100).toFixed(2).replace('.', ','),
      (r.costs.otherCents / 100).toFixed(2).replace('.', ','),
      (r.costs.totalCents / 100).toFixed(2).replace('.', ','),
    ].join(';'));
  }
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `costos-${todayISO()}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function renderCosts() {
  const summary = costSummary();

  if (!summary.totalCents && !summary.purchases.length) {
    return h('div', { class: 'view view--costs' },
      h('header', { class: 'topbar' },
        h('div', { class: 'topbar__titles' },
          h('h1', { class: 'topbar__title' }, t('nav.costs')),
          h('p', { class: 'topbar__sub' }, t('costs.sub')))),
      emptyState(t('costs.empty'), t('costs.emptyHint')));
  }

  return h('div', { class: 'view view--costs' },
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar__titles' },
        h('h1', { class: 'topbar__title' }, t('nav.costs')),
        h('p', { class: 'topbar__sub' }, t('costs.sub'))),
      h('div', { class: 'topbar__actions' },
        btn(t('costs.export'), {
          variant: 'ghost',
          icon: 'download',
          onClick: () => exportCsv(summary.perPatient),
        }))),

    h('div', { class: 'stats stats--secondary' },
      stat(formatEur(summary.totalCents), t('costs.statTotal')),
      stat(formatEur(summary.monthCents), t('costs.statMonth')),
      stat(String(summary.purchaseCount), t('costs.statPens')),
      summary.perDoseCents
        ? stat(`${formatEur(summary.perDoseCents)}`, t('costs.statPerDose'))
        : null),

    summary.perPatient.length
      ? h('section', { class: 'agenda__group' },
          h('h2', { class: 'agenda__grouphead' }, t('costs.perPatient')),
          h('ul', { class: 'agenda__list' }, summary.perPatient.map(patientRow)))
      : null,

    summary.months.length > 1
      ? h('section', { class: 'agenda__group' },
          h('h2', { class: 'agenda__grouphead' }, t('costs.byMonth')),
          h('ul', { class: 'purchases' },
            summary.months.map((m) => monthRow(m, summary.months[0].cents))))
      : null,

    summary.drugs.length
      ? h('section', { class: 'agenda__group' },
          h('h2', { class: 'agenda__grouphead' }, t('costs.byDrug')),
          h('ul', { class: 'purchases' },
            summary.drugs.map((d) => drugRow(d, summary.drugs[0].cents))))
      : null,

    summary.purchases.length
      ? h('section', { class: 'agenda__group' },
          h('h2', { class: 'agenda__grouphead' }, t('costs.purchases')),
          h('ul', { class: 'purchases' }, summary.purchases.slice(0, 40).map(purchaseRow)))
      : null);
}
