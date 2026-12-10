// Inventari GLOBAL de plomes: totes les plomes de tots els pacients + estoc
// lliure (comprades i encara sense assignar).
//
// Tres preguntes de clínica:
//   · quantes plomes hi ha i quantes dosis queden?
//   · quines estan buides o caducades?
//   · quant val l'inventari (preu de compra per ploma)?
//
// Tot es deriva de `core/calc` (cap càlcul propi): el que no té preu no
// s'inventa — es mostra «sense preu». L'estoc lliure viu al document de
// l'equip (`js/data/clinic.js`) i NO pertany a cap pacient.

import { h, btn, iconBtn, chip, emptyState, formatEur, formatNumber, penNumber } from '../dom.js';
import { openDialog, toast, confirmDialog, formError, clearFormError } from '../modal.js';
import { t } from '../../i18n/index.js';
import { navigate, morePath } from '../router.js';
import { state, findPatient, persist, update, selectedTreatmentOf } from '../state.js';
import { addDays, cmpDates, fmtShort, isValidISO, todayISO } from '../../core/dates.js';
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
import { createPen, nextPenSeq, resolvePenCapacity } from '../../core/model.js';
import { drugList, getDrug } from '../../core/drugs.js';
import { unitLabel } from '../components/summary.js';
import {
  addFreePen,
  freePenOptions,
  patchFreePen,
  tombstoneFreePen,
  visibleFreePens,
} from '../../data/clinic.js';

/** Totes les plomes assignades, amb el seu pacient i tractament. */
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
        : null));
}

/* ------------------------------------------------------------------ */
/* Estoc lliure: plomes comprades sense pacient assignat               */
/* ------------------------------------------------------------------ */

const capacityText = (free) => {
  const unit = free.capacityUnit === 'doses' ? t('stock.unitDoses') : t('admin.clicks');
  return `${formatNumber(free.initialCapacity)} ${unit}`;
};

function freeRow(free) {
  const drug = getDrug(free.drugId);
  const details = [
    capacityText(free),
    free.priceCents != null ? formatEur(free.priceCents) : t('costs.noPrice'),
    free.expiryDate ? `${t('stock.expiry')} ${fmtShort(free.expiryDate)}` : null,
  ].filter(Boolean).join(' · ');

  const remove = async () => {
    const ok = await confirmDialog(t('stock.freeDeleteConfirm'), { okLabel: t('stock.freeDelete') });
    if (!ok) return;
    tombstoneFreePen(free.id);
    update('free-pen-deleted');
    toast(t('stock.freeDeleted'), {
      tone: 'ok',
      actionLabel: t('cal.undo'),
      onAction: () => { patchFreePen(free.id, { deletedAt: null }); update('free-pen-restored'); },
    });
  };

  return h('li', { class: 'agenda__row agenda__row--free' },
    h('span', { class: 'agenda__who' },
      h('b', { class: 'agenda__name' },
        `${drug ? drug.label : free.drugId}${free.presentationMg ? ` · ${formatNumber(free.presentationMg)} mg` : ''}`),
      h('span', { class: 'agenda__meta' }, details)),
    h('span', { class: 'agenda__when' },
      h('b', { class: 'agenda__delta' }, free.startDate ? fmtShort(free.startDate) : '—'),
      h('span', { class: 'agenda__dose' }, t('stock.freeStatus'))),
    h('span', { class: 'agenda__actions' },
      btn(t('stock.assign'), {
        variant: 'secondary', icon: 'user', cls: 'agenda__cta',
        onClick: () => assignDialog(free),
      }),
      iconBtn('pencil', t('app.edit'), () => freePenDialog(free)),
      iconBtn('trash', t('stock.freeDelete'), remove, { variant: 'ghost', cls: 'is-danger' })));
}

/** Formulari d'una ploma de l'estoc (alta o edició). */
function freePenDialog(existing = null) {
  const isNew = !existing;
  const drugs = drugList();
  const drugId = existing ? existing.drugId : (drugs[0] && drugs[0].id);
  const drug = getDrug(drugId);

  const drugSel = h('select', { class: 'input', name: 'drugId' },
    drugs.map((d) => h('option', { value: d.id, selected: d.id === drugId }, d.label)));
  const presInput = h('input', {
    class: 'input', name: 'presentationMg', type: 'number', inputmode: 'decimal',
    step: '0.01', min: '0', value: existing && existing.presentationMg != null ? existing.presentationMg : '',
  });
  const capInput = h('input', {
    class: 'input', name: 'initialCapacity', type: 'number', inputmode: 'numeric',
    min: '1', step: '1',
    value: existing ? existing.initialCapacity ?? '' : (drug ? drug.defaultInitialCapacity : ''),
  });
  const unitSel = h('select', { class: 'input', name: 'capacityUnit' },
    ['clicks', 'doses'].map((u) => h('option', {
      value: u,
      selected: (existing ? existing.capacityUnit : (drug && drug.capacityUnit)) === u,
    }, u === 'clicks' ? t('admin.clicks') : t('stock.unitDoses'))));
  const cpcInput = h('input', {
    class: 'input', name: 'clicksPerDose', type: 'number', inputmode: 'numeric',
    min: '1', step: '1', value: existing && existing.clicksPerDose != null ? existing.clicksPerDose : '',
  });
  const priceInput = h('input', {
    class: 'input', name: 'priceEur', type: 'number', inputmode: 'decimal',
    min: '0', step: '0.01', placeholder: '0,00',
    value: existing && existing.priceCents != null ? (Number(existing.priceCents) / 100).toFixed(2) : '',
  });
  const startInput = h('input', {
    class: 'input', name: 'startDate', type: 'date',
    value: (existing && existing.startDate) || todayISO(),
  });
  const expiryInput = h('input', {
    class: 'input', name: 'expiryDate', type: 'date',
    value: (existing && existing.expiryDate) || '',
  });
  const openedInput = h('input', {
    class: 'input', name: 'openedAt', type: 'date',
    value: (existing && existing.openedAt) || '',
  });
  const notesInput = h('textarea', { class: 'input input--area', name: 'notes', rows: '2' },
    (existing && existing.notes) || '');
  const errorSlot = h('div', { class: 'form__errors' });

  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'field' },
      h('span', { class: 'field__label' }, t('treatment.drug')), drugSel),
    h('div', { class: 'grid2' },
      h('div', { class: 'field' },
        h('span', { class: 'field__label' }, t('stock.presentation')), presInput),
      h('div', { class: 'field' },
        h('span', { class: 'field__label' }, t('stock.capacity')), capInput)),
    h('div', { class: 'grid2' },
      h('div', { class: 'field' },
        h('span', { class: 'field__label' }, t('stock.unit')), unitSel),
      h('div', { class: 'field' },
        h('span', { class: 'field__label' }, t('stock.clicksPerDose')), cpcInput)),
    h('div', { class: 'grid2' },
      h('div', { class: 'field' },
        h('span', { class: 'field__label' }, t('stock.price')), priceInput),
      h('div', { class: 'field' },
        h('span', { class: 'field__label' }, t('stock.start')), startInput)),
    h('div', { class: 'grid2' },
      h('div', { class: 'field' },
        h('span', { class: 'field__label' }, t('stock.expiry')), expiryInput),
      h('div', { class: 'field' },
        h('span', { class: 'field__label' }, t('stock.opened')), openedInput)),
    h('div', { class: 'field' },
      h('span', { class: 'field__label' }, t('app.notes')), notesInput),
    errorSlot);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFormError(form);

    const capacity = Number(capInput.value);
    if (!Number.isFinite(capacity) || capacity < 1) {
      return errorSlot.replaceChildren(formError(t('form.number')));
    }
    for (const input of [startInput, expiryInput, openedInput]) {
      if (input.value && !isValidISO(input.value)) {
        return errorSlot.replaceChildren(formError(t('form.date')));
      }
    }
    if (openedInput.value && expiryInput.value && cmpDates(openedInput.value, expiryInput.value) > 0) {
      return errorSlot.replaceChildren(formError(t('pen.openedAfterExpiry')));
    }

    const priceRaw = priceInput.value.trim();
    const priceCents = priceRaw === '' ? null : Math.round(Number(priceRaw) * 100);
    if (priceCents != null && (!Number.isFinite(priceCents) || priceCents < 0)) {
      return errorSlot.replaceChildren(formError(t('form.number')));
    }

    const chosen = getDrug(drugSel.value);
    const pres = Number(presInput.value);
    const plan = resolvePenCapacity({
      drug: chosen,
      presentationMg: Number.isFinite(pres) && pres > 0 ? pres : null,
      capacity,
      unit: unitSel.value,
      clicksPerDose: cpcInput.value || null,
      dosesPerPen: null,
    });

    const payload = {
      drugId: drugSel.value,
      presentationMg: Number.isFinite(pres) && pres > 0 ? pres : null,
      initialCapacity: plan.capacity,
      capacityUnit: plan.unit,
      clicksPerDose: plan.clicksPerDose,
      dosesPerPen: plan.dosesPerPen,
      priceCents,
      startDate: startInput.value || todayISO(),
      expiryDate: expiryInput.value || null,
      openedAt: openedInput.value || null,
      notes: notesInput.value.trim(),
    };

    if (isNew) addFreePen(payload);
    else patchFreePen(existing.id, payload);
    close();
    update('free-pen-saved');
    toast(isNew ? t('stock.freeCreated') : t('form.saved'), { tone: 'ok' });
  });

  const { close } = openDialog({
    title: isNew ? t('stock.freeAdd') : t('stock.freeEdit'),
    body: form,
    actions: [
      btn(t('app.cancel'), { variant: 'ghost', onClick: () => close() }),
      btn(t('app.save'), { variant: 'primary', onClick: () => form.requestSubmit() }),
    ],
  });
}

/** Assigna una ploma de l'estoc a un pacient (i la treu de l'estoc). */
function assignDialog(free) {
  const candidates = state.patients.filter((p) => !p.archived && visibleTreatments(p).length);
  if (!candidates.length) {
    toast(t('stock.assignNoPatient'), { tone: 'warn' });
    return;
  }
  const n = free.presentationMg ? `${formatNumber(free.presentationMg)} mg` : capacityText(free);

  const patientSel = h('select', { class: 'input', name: 'patientId' },
    candidates.map((p) => h('option', { value: p.id }, `${p.code}${p.name ? ` · ${p.name}` : ''}`)));
  const treatmentSlot = h('div', { class: 'field' });
  const errorSlot = h('div', { class: 'form__errors' });

  const fillTreatments = () => {
    const patient = findPatient(patientSel.value);
    const list = patient ? visibleTreatments(patient) : [];
    const current = selectedTreatmentOf(patient) || activeTreatment(patient) || list[0] || null;
    treatmentSlot.replaceChildren(
      h('span', { class: 'field__label' }, t('stock.assignTreatment')),
      h('select', { class: 'input', name: 'treatmentId' },
        list.map((tr) => {
          const drug = treatmentDrug(tr);
          return h('option', { value: tr.id, selected: current && tr.id === current.id },
            `${drug ? drug.label : tr.drugId} · ${fmtShort(tr.startDate)}`);
        })));
  };
  fillTreatments();
  patientSel.addEventListener('change', fillTreatments);

  const form = h('form', { class: 'form', novalidate: true },
    h('p', { class: 'muted small' }, t('stock.assignHint', { n })),
    h('div', { class: 'field' },
      h('span', { class: 'field__label' }, t('stock.assignPatient')), patientSel),
    treatmentSlot,
    errorSlot);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFormError(form);
    const patient = findPatient(patientSel.value);
    if (!patient) return errorSlot.replaceChildren(formError(t('form.required')));
    const trtId = form.querySelector('[name="treatmentId"]').value;
    const treatment = visibleTreatments(patient).find((tr) => tr.id === trtId);
    if (!treatment) return errorSlot.replaceChildren(formError(t('form.required')));

    const startDate = free.startDate || todayISO();
    const pen = createPen({ ...freePenOptions(free), startDate, seq: nextPenSeq(treatment) });

    // Mateixa regla que a l'alta normal: l'anterior ploma activa queda a
    // l'històric amb data de fi (mai es reassignen administracions).
    for (const p of treatment.pens) {
      if (p.status === 'active') {
        p.status = 'finished';
        p.endDate = cmpDates(startDate, p.endDate || startDate) <= 0
          ? addDays(startDate, -1)
          : p.endDate;
      }
    }
    treatment.pens.push(pen);
    tombstoneFreePen(free.id);
    persist(patient);
    close();
    update('free-pen-assigned');
    toast(t('stock.assigned', {
      n: free.presentationMg ? `${formatNumber(free.presentationMg)} mg` : capacityText(free),
      patient: patient.name || patient.code,
      pen: `#${penNumber(treatment.pens, pen.id)}`,
    }), { tone: 'ok' });
  });

  const { close } = openDialog({
    title: t('stock.assignTitle', { n }),
    body: form,
    actions: [
      btn(t('app.cancel'), { variant: 'ghost', onClick: () => close() }),
      btn(t('stock.assign'), { variant: 'primary', icon: 'user', onClick: () => form.requestSubmit() }),
    ],
  });
}

function freeSection() {
  const pens = visibleFreePens();
  return h('section', { class: 'agenda__group stock-free' },
    h('h2', { class: 'agenda__grouphead' }, t('stock.free')),
    h('p', { class: 'muted small' }, t('stock.freeHint')),
    pens.length
      ? h('ul', { class: 'agenda__list' }, pens.map(freeRow))
      : h('p', { class: 'muted small' }, t('stock.freeEmpty')),
    h('div', { class: 'row row--start' },
      btn(t('stock.freeAdd'), {
        variant: 'primary', icon: 'plus',
        onClick: () => freePenDialog(null),
      })));
}

export function renderStock() {
  const today = todayISO();
  const rows = stockRows(today);
  const free = visibleFreePens();

  const alive = rows.filter((r) => (r.remaining == null || r.remaining > 0) && !(r.expiry && r.expiry.expired));
  const dead = rows.filter((r) => !alive.includes(r));
  const dosesLeft = alive.reduce((n, r) => n + (r.remaining || 0), 0);
  const value = rows.reduce((n, r) => n + (r.cost ? r.cost.cents : 0), 0)
    + free.reduce((n, p) => n + (p.priceCents || 0), 0);

  const stat = (value, label) => h('div', { class: 'stat' },
    h('span', { class: 'stat__label' }, label),
    h('span', { class: 'stat__value' }, value));

  const group = (titleKey, items) => (items.length
    ? h('section', { class: 'agenda__group' },
        h('h2', { class: 'agenda__grouphead' }, t(titleKey)),
        h('div', { class: 'stack' }, items.map(penCard)))
    : null);

  const stats = rows.length || free.length
    ? h('div', { class: 'stats' },
        stat(String(rows.length + free.length), t('stock.statPens')),
        stat(String(dosesLeft), t('stock.statDoses')),
        stat(value ? formatEur(value) : '—', t('stock.statValue')))
    : null;

  return h('div', { class: 'view view--stock' },
    h('header', { class: 'topbar' },
      h('div', { class: 'topbar__titles' },
        h('h1', { class: 'topbar__title' }, t('nav.stock')),
        h('p', { class: 'topbar__sub' }, t('stock.sub')))),
    stats,
    freeSection(),
    rows.length
      ? group('stock.groupLeft', alive)
      : (free.length ? null : emptyState(t('stock.empty'), t('stock.emptyHint'))),
    group('stock.groupEmpty', dead));
}
