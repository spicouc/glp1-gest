// Inventari GLOBAL de plomes: totes les plomes de tots els pacients.
//
// Fins ara les plomes només es veien dins de cada tractament; aquí es
// consoliden per respondre a tres preguntes de clínica:
//   · quantes plomes hi ha i quantes dosis queden?
//   · quines estan buides o caducades?
//   · quant val l'inventari (preu de compra per ploma)?
//
// Tot es deriva de `core/calc` (cap càlcul propi): el que no té preu no
// s'inventa — es mostra «sense preu».

import { h, chip, emptyState, formatEur, formatNumber, penNumber } from '../dom.js';
import { t } from '../../i18n/index.js';
import { navigate, morePath } from '../router.js';
import { state } from '../state.js';
import { diffDays, fmtShort, todayISO } from '../../core/dates.js';
import {
  activeTreatment,
  penBalance,
  penCost,
  penDoseSummary,
  penExpiry,
  treatmentDrug,
  visiblePens,
  visibleTreatments,
} from '../../core/calc.js';
import { unitLabel } from '../components/summary.js';

/** Totes les plomes visibles, amb el seu pacient i tractament. */
export function stockRows(today = todayISO()) {
  const rows = [];
  for (const patient of state.patients) {
    if (patient.archived) continue;
    for (const treatment of visibleTreatments(patient)) {
      for (const pen of visiblePens(treatment)) {
        const summary = penDoseSummary(treatment, pen);
        const expiry = penExpiry(treatment, pen, today);
        rows.push({
          patient,
          treatment,
          pen,
          summary,
          expiry,
          cost: penCost(pen),
          isActive: pen.status === 'active' && activeTreatment(patient)?.id === treatment.id,
          drug: treatmentDrug(treatment),
          remaining: summary ? summary.full : null,
        });
      }
    }
  }
  return rows;
}

function penCard(row) {
  const { patient, treatment, pen, summary, expiry, cost, drug } = row;
  const n = penNumber(treatment.pens, pen.id);
  const presentation = pen.presentationMg ? `${formatNumber(pen.presentationMg)} mg` : '—';

  const balance = summary
    ? t('stock.balanceLine', { clicks: formatNumber(summary.balanceClicks), n: summary.full })
    : `${formatNumber(penBalance(treatment, pen))} ${unitLabel(pen.capacityUnit)}`;

  const expiryLine = expiry.effective
    ? `${t('stock.expiry')} ${fmtShort(expiry.effective)}${
        expiry.daysLeft != null
          ? ` (${expiry.daysLeft < 0 ? t('stock.expired') : t('stock.daysLeft', { n: expiry.daysLeft })})`
          : ''
      }`
    : t('stock.noExpiry');

  return h('article', { class: 'pen-card' },
    h('div', { class: 'pen-card__head' },
      h('h3', { class: 'pen-card__title' },
        `#${n} · ${presentation}`,
        row.isActive ? chip(t('stock.inUse'), { tone: 'ok' }) : null),
      cost
        ? h('span', { class: 'pen-card__cost' }, formatEur(cost.cents))
        : h('span', { class: 'pen-card__cost muted' }, t('costs.noPrice'))),
    h('div', { class: 'pen-card__meta' },
      h('button', {
        type: 'button',
        class: 'linklike',
        onClick: () => navigate(morePath(patient.id, 'pens')),
      }, `${patient.code}${patient.name ? ` · ${patient.name}` : ''} · ${drug ? drug.label : treatment.drugId}`),
      h('span', {}, `${t('stock.start')} ${fmtShort(pen.startDate)}${
        pen.openedAt ? ` · ${t('stock.opened')} ${fmtShort(pen.openedAt)}` : ''}`),
      h('span', {}, `${t('stock.balance')}: ${balance}`),
      h('span', { class: expiry.expired ? 'danger-text' : (expiry.expiringSoon ? 'warn' : 'muted') }, expiryLine),
      cost && cost.perDoseCents
        ? h('span', {}, `${t('stock.perDose')}: ${formatEur(cost.perDoseCents)}`)
        : null),    );
}

export function renderStock() {
  const today = todayISO();
  const rows = stockRows(today);

  const alive = rows.filter((r) => (r.remaining == null || r.remaining > 0) && !(r.expiry && r.expiry.expired));
  const dead = rows.filter((r) => !alive.includes(r));
  const dosesLeft = alive.reduce((n, r) => n + (r.remaining || 0), 0);
  const value = rows.reduce((n, r) => n + (r.cost ? r.cost.cents : 0), 0);

  const stat = (value, label) => h('div', { class: 'stat' },
    h('span', { class: 'stat__label' }, label),
    h('span', { class: 'stat__value' }, value));

  const group = (titleKey, items) => (items.length
    ? h('section', { class: 'agenda__group' },
        h('h2', { class: 'agenda__grouphead' }, t(titleKey)),
        h('div', { class: 'stack' }, items.map(penCard)))
    : null);

  return h('div', { class: 'view view--stock' },
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar__titles' },
        h('h1', { class: 'topbar__title' }, t('nav.stock')),
        h('p', { class: 'topbar__sub' }, t('stock.sub')))),
    rows.length
      ? h('div', { class: 'stats' },
          stat(String(rows.length), t('stock.statPens')),
          stat(String(dosesLeft), t('stock.statDoses')),
          stat(value ? formatEur(value) : '—', t('stock.statValue')))
      : null,
    rows.length
      ? group('stock.groupLeft', alive)
      : emptyState(t('stock.empty'), t('stock.emptyHint')),
    group('stock.groupEmpty', dead));
}
