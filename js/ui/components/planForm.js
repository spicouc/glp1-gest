// Disseny del calendari segons les plomes i les seves dosis.
// Les entrades de pla són entitats independents de la pauta i dels registres:
// es generen, es mouen, s'editen i s'esborren sense tocar res del passat.

import { h, btn, icon, formatNumber, penColorClass, penNumber } from '../dom.js';
import { confirmDialog, toast, openDialog, formError, clearFormError } from '../modal.js';
import { t } from '../../i18n/index.js';
import { createAdministration } from '../../core/model.js';

import { visiblePens, planCoverage, plansForPen, pendingPlans, plannedEntries, suggestNextPenStart, registerAmount, penBalance, penById, recomputeBalances, treatmentDrug, applyRegisteredDose, propagatePlanChanges, tombstonePlan, phaseAt, postponePlan, omitPlan, cancelPlan, intervalAt } from '../../core/calc.js';
import { intervalDaysFor } from '../../core/drugs.js';
import { persist, update } from '../state.js';
import { fmtShort, diffDays, cmpDates, addDays, isValidISO } from '../../core/dates.js';

import { penFormDialog } from '../views/pens.js';

/* ------------------------------------------------------------------ */
/* Cobertura: què consumeix el pla a cada ploma i quan cal-ne una de nova */
/* ------------------------------------------------------------------ */
export function planCoverageList({ patient, treatment }) {
  const rows = planCoverage(treatment).filter((r) => r.entries.length || r.pen.status === 'active');
  const noPen = pendingPlans(treatment).filter((p) => !p.penId);
  if (!rows.length && !noPen.length) return null;

  const drug = treatmentDrug(treatment);

  return h('div', { class: 'coverage-block' },
    h('h4', { class: 'subhead' }, t('plan.coverage')),
    h('ul', { class: 'coverage' },
      rows.map((row) => {
        const pen = row.pen;
        const n = penNumber(treatment.pens, pen.id);
        const lastEntry = row.entries[row.entries.length - 1];
        const penInterval = row.entries.length >= 2
          ? Math.abs(diffDays(row.entries[row.entries.length - 2].date, lastEntry.date))
          : intervalDaysFor(drug);
        const nextStart = lastEntry ? suggestNextPenStart(treatment, pen.id, penInterval) : null;
        const exhausted = Boolean(row.entries.length) && row.afterPlan < Number(lastEntry.amount || 0);

        return h('li', {
          class: `coverage__row ${row.insufficient ? 'is-short' : ''} ${penColorClass(treatment.pens, pen.id)}`,
        },
          h('span', { class: 'coverage__swatch' }),
          h('div', { class: 'coverage__body' },
            h('p', { class: 'coverage__title' },
              h('strong', {}, `#${n}`),
              ' ', pen.presentationMg ? `${formatNumber(pen.presentationMg)} mg` : '—',
              row.entries.length
                ? h('span', { class: 'muted' }, ` · ${t('plan.coverageRow', {
                    n: row.doses,
                    from: fmtShort(row.from),
                    to: fmtShort(row.to),
                  })}`)
                : h('span', { class: 'muted' }, ` · ${t('pen.status.active')}`)),
            h('p', { class: 'coverage__line' },
              h('span', { class: 'pill pill--derived' }, t('k.derived')),
              t('plan.afterPlan', { n: `${formatNumber(Math.max(0, row.afterPlan))} ${unitShort(pen)}` })),
            row.insufficient
              ? h('p', { class: 'coverage__alert' }, icon('alert'), ' ',
                  t('plan.shortPen', {
                    pen: n,
                    n: `${formatNumber(row.shortfall)} ${unitShort(pen)}`,
                    date: fmtShort(row.firstBad ? row.firstBad.date : row.to),
                  }))
              : exhausted && nextStart
                ? h('div', { class: 'coverage__next' },
                    h('p', { class: 'muted small' }, t('plan.nextPenHint', { next: fmtShort(nextStart) })),
                    btn(t('plan.createNextPen'), {
                      variant: 'accent', icon: 'plus',
                      onClick: () => penFormDialog(patient, treatment, { isNew: true, startDate: nextStart }),
                    }))
                : null)
        );
      }),
      // Propostes prescrites en mg sense ploma assignada (issue #2)
      noPen.length
        ? h('li', { class: 'coverage__row coverage__row--nopen' },
          h('span', { class: 'coverage__swatch coverage__swatch--none' }),
          h('div', { class: 'coverage__body' },
            h('p', { class: 'coverage__title' },
              h('strong', {}, '—'), ' ', t('plan.noPenShort'),
              h('span', { class: 'muted' }, ` · ${t('plan.coverageNoPen', { n: noPen.length })}`)),
            h('p', { class: 'coverage__line' },
              h('span', { class: 'pill pill--projected' }, t('plan.noPenShort')),
              t('plan.noPenCap'))))
        : null
    ));
}

/* ------------------------------------------------------------------ */
/* Previsualització + confirmació de la generació                     */
/* ------------------------------------------------------------------ */
/**
 * Generar mai és automàtic: primer es mostren les dates que es crearien (i el
 * saldo que en quedaria) i l'usuari confirma.
 * @returns {Promise<boolean>}
 */
export function planPreviewDialog({ treatment, result, penId, replacing = 0 }) {
  const pen = penById(treatment, penId);
  const balance = pen ? penBalance(treatment, pen) : null;
  const total = result.dates.length * Number(result.amount || 0);
  const others = replacing
    ? 0
    : plansForPen(treatment, penId).reduce((s, p) => s + Number(p.amount || 0), 0);
  const after = balance == null ? null : balance - total - others;
  const unit = pen ? (pen.capacityUnit === 'clicks' ? t('admin.clicks') : 'dosis') : '';
  const shown = result.dates.slice(0, 14);
  const rest = result.dates.length - shown.length;

  const list = h('ul', { class: 'preview-list' },
    shown.map((date) => h('li', { class: 'preview-list__row' },
      h('span', { class: 'preview-list__date' }, fmtShort(date)),
      h('span', {}, result.mode === 'clicks'
        ? `${formatNumber(result.amount)} ${t('admin.clicks')}`
        : `${formatNumber(result.value)} mg`),
      result.mg != null ? h('span', { class: 'muted small' }, `≈ ${formatNumber(result.mg)} mg`) : null)));

  const body = h('div', { class: 'form' },
    h('p', { class: 'muted' }, t('plan.previewIntro', {
      n: result.dates.length,
      from: fmtShort(result.dates[0]),
      to: fmtShort(result.dates[result.dates.length - 1]),
    })),
    replacing
      ? h('p', { class: 'note note--projected' }, icon('info'), ' ',
          t('plan.replaceConfirm', { n: replacing }))
      : null,
    list,
    rest > 0 ? h('p', { class: 'muted small' }, t('plan.previewMore', { n: rest })) : null,
    after != null
      ? h('p', { class: 'muted small' }, t('plan.previewBalance', {
          saldo: `${formatNumber(Math.max(0, after))} ${unit}`,
        }))
      : null);

  return new Promise((resolve) => {
    const { close } = openDialog({
      title: t('plan.previewTitle'),
      body,
      actions: [
        // ORDRE IMPORTANT: resoldre PRIMER, tancar després — `close()` crida
        // `onClose` i aquest resoldria `false` abans que el clic arribés.
        btn(t('app.cancel'), { variant: 'ghost', onClick: () => { resolve(false); close(); } }),
        btn(t('plan.previewConfirm'), {
          variant: 'primary', icon: 'check',
          onClick: () => { resolve(true); close(); },
        }),
      ],
      onClose: () => resolve(false),
    });
  });
}

/* ------------------------------------------------------------------ */
/* Estats d'una proposta: ajornar / ometre / cancel·lar                */
/* ------------------------------------------------------------------ */
/**
 * Canvia l'estat d'una proposta sense tocar cap registre real.
 *  - ajornada: passa a una altra data (es conserva l'original) i, si es vol,
 *    tot el pla posterior es desplaça el mateix nombre de dies
 *  - omesa / cancel·lada: fora dels pendents, amb motiu i traça; es poden
 *    tornar al pla des de la mateixa fitxa
 */
export function planStatusDialog({ patient, treatment, entry, kind = 'postpone' }) {
  const drug = treatmentDrug(treatment);
  const isPostpone = kind === 'postpone';
  const interval = intervalAt(treatment, entry.date, drug) || 7;
  const defaultDate = addDays(entry.date, interval);
  const titleKey = { postpone: 'plan.postponeTitle', omit: 'plan.omitTitle', cancelPlan: 'plan.cancelTitle' }[kind] || 'plan.postponeTitle';
  const statusKey = { postpone: 'postponed', omit: 'omitted', cancelPlan: 'cancelled' }[kind] || 'postponed';

  const dateInput = h('input', { class: 'input', type: 'date', name: 'date', value: defaultDate });
  const reasonInput = h('input', {
    class: 'input', type: 'text', name: 'reason', maxlength: '140',
    placeholder: t('plan.reasonOptional'), value: entry.reason || '',
  });
  const later = pendingPlans(treatment).filter(
    (p) => p.id !== entry.id && p.penId === entry.penId && cmpDates(p.date, entry.date) > 0
  );
  const shiftInput = h('input', { type: 'checkbox', name: 'shift', checked: later.length > 0 });
  const occupied = plannedEntries(treatment).some((p) => p.id !== entry.id && p.date === defaultDate);
  const errorSlot = h('div', { class: 'form__errors' });

  const form = h('form', { class: 'form', novalidate: true },
    isPostpone
      ? h('div', { class: 'field' },
          h('span', { class: 'field__label' }, t('plan.postponeDate')),
          dateInput,
          h('span', { class: 'field__hint' }, t('plan.postponeDefault', { date: fmtShort(defaultDate) })),
          occupied ? h('span', { class: 'field__hint warn' }, t('plan.dateOccupied')) : null)
      : h('p', { class: 'muted small' }, t('plan.statusHint')),
    h('div', { class: 'field' },
      h('span', { class: 'field__label' }, t('plan.reason')), reasonInput),
    isPostpone && later.length
      ? h('label', { class: 'switch' },
          shiftInput,
          h('span', {}, t('plan.shiftRest', { n: later.length })),
          h('span', { class: 'field__hint' }, t('plan.shiftRestHint')))
      : null,
    errorSlot);

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFormError(form);
    const reason = reasonInput.value.trim();
    let delta = 0;
    if (isPostpone) {
      const date = dateInput.value;
      if (!isValidISO(date)) return errorSlot.replaceChildren(formError(t('form.date')));
      delta = diffDays(entry.date, date);
      postponePlan(treatment, entry.id, { date, reason });
    } else if (kind === 'omit') {
      omitPlan(treatment, entry.id, reason);
    } else {
      cancelPlan(treatment, entry.id, reason);
    }

    // Opció: desplaçar el pla posterior per mantenir l'interval
    let shifted = 0;
    if (isPostpone && shiftInput.checked && delta) {
      shifted = propagatePlanChanges(treatment, {
        penId: entry.penId,
        fromDate: entry.originalDate || entry.date,
        excludeId: entry.id,
        shiftDays: delta,
      });
    }

    persist(patient);
    update('plan-status');
    close();
    toast(shifted
      ? `${t('plan.statusChanged', { status: t(`plan.status.${statusKey}`), date: fmtShort(entry.date) })} · ${t('plan.futureUpdated', { n: shifted })}`
      : t('plan.statusChanged', { status: t(`plan.status.${statusKey}`), date: fmtShort(entry.date) }), { tone: 'ok' });
  });

  const { close } = openDialog({
    title: t(titleKey),
    body: form,
    actions: [
      btn(t('app.cancel'), { variant: 'ghost', onClick: () => close() }),
      btn(t('app.save'), { variant: 'primary', onClick: () => form.requestSubmit() }),
    ],
  });
}

/* ------------------------------------------------------------------ */
/* Editar / moure / registrar una data planificada                     */
/* ------------------------------------------------------------------ */
export function planEntryDialog({ patient, treatment, entry }) {
  const drug = treatmentDrug(treatment);
  const pens = visiblePens(treatment);
  let mode = entry.mode;
  let value = entry.mode === 'clicks' ? entry.amount : entry.value;

  const dateInput = h('input', { class: 'input', type: 'date', value: entry.date });
  const penSelect = h('select', { class: 'input' },
    pens.map((p, i) => h('option', { value: p.id, selected: p.id === entry.penId },
      `#${i + 1} · ${p.presentationMg ? `${formatNumber(p.presentationMg)} mg` : '—'}`)));
  const valueInput = h('input', {
    class: 'input', type: 'number', name: 'value', inputmode: 'decimal', step: '0.01', min: '0', value: value ?? '',
  });
  const errorSlot = h('div', { class: 'form__errors' });

  // Opció d'aplicar el canvi a les dosis futures (pendents de la mateixa ploma)
  const futureTargets = pendingPlans(treatment).filter(
    (p) => p.id !== entry.id && p.penId === entry.penId && cmpDates(p.date, entry.date) > 0
  );
  // Abast de FASE: només les propostes dins del tram de pauta que conté aquesta data
  const phase = phaseAt(treatment, entry.date);
  const phaseTargets = phase
    ? futureTargets.filter((p) => cmpDates(p.date, phase.to || '9999-12-31') <= 0)
    : [];
  // Per defecte: NOMÉS AQUESTA DATA (edició quirúrgica). Estendre el canvi a
  // les dates següents és una decisió explícita —i encara demana confirmació—
  // perquè les dates futures es deriven del règim, no d'una edició puntual.
  const scopeSelect = futureTargets.length
    ? h('select', { class: 'input', name: 'scope' },
        h('option', { value: 'only' }, t('plan.scopeOnly')),
        phaseTargets.length
          ? h('option', { value: 'phase' }, t('plan.phaseScope'))
          : null,
        h('option', { value: 'future' }, t('plan.scopeFuture', { n: futureTargets.length })))
    : null;

  const form = h('form', { class: 'form', novalidate: true },
    h('div', { class: 'grid2' },
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, t('app.date')), dateInput),
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, t('plan.pen')), penSelect)),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, t('plan.dose')),
      h('span', { class: 'field__hint' }, entry.mode === 'clicks' ? t('treatment.modeClicks') : t('treatment.modeStandard')),
      valueInput),
    scopeSelect
      ? h('div', { class: 'field' },
          h('span', { class: 'field__label' }, t('plan.scope')),
          scopeSelect,
          h('span', { class: 'field__hint' }, t('plan.scopeHint')))
      : null,
    errorSlot);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFormError(form);
    const date = dateInput.value;
    const penId = penSelect.value;
    const pen = penById(treatment, penId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return errorSlot.replaceChildren(formError(t('form.date')));
    const v = Number(valueInput.value);
    if (!Number.isFinite(v) || v <= 0) return errorSlot.replaceChildren(formError(t('form.number')));

    const computed = registerAmount({ mode, value: v, pen, drug });
    if (!computed.valid) return errorSlot.replaceChildren(formError(t('cal.quickInvalid')));

    const scope = scopeSelect ? scopeSelect.value : 'only';
    const oldDate = entry.date;
    const delta = diffDays(oldDate, date);
    const changedDose = entry.penId !== penId || Number(entry.amount) !== computed.amount;
    const changedDate = delta !== 0;
    const wantsFuture = scope !== 'only' && (changedDose || changedDate);
    const scopeCount = scope === 'phase' ? phaseTargets.length : futureTargets.length;

    // El diàleg evita aplicar per error el canvi a totes les futures:
    // "Cancel·la" no descarta l'edició, només la limita a aquesta data.
    let applyFuture = wantsFuture;
    if (wantsFuture) {
      applyFuture = await confirmDialog(t('plan.futureConfirm', { n: scopeCount }), {
        danger: false,
        okLabel: scope === 'phase'
          ? t('plan.phaseScope')
          : t('plan.scopeFuture', { n: scopeCount }),
      });
    }

    Object.assign(entry, {
      date,
      penId,
      value: mode === 'standard' ? v : Math.round(v),
      amount: computed.amount,
      unit: computed.unit,
      mg: computed.mg,
    });

    let affected = 0;
    if (applyFuture) {
      affected = propagatePlanChanges(treatment, {
        penId: entry.penId,
        fromDate: oldDate,
        // abast de fase: límit superior del tram de pauta
        toDate: scope === 'phase' && phase ? phase.to : null,
        excludeId: entry.id,
        value: entry.value,
        mode: entry.mode,
        amount: entry.amount,
        unit: entry.unit,
        mg: entry.mg,
        shiftDays: delta,
      });
    }

    persist(patient);
    update('plan-edited');
    close();
    toast(affected ? t('plan.futureUpdated', { n: affected }) : t('form.saved'), { tone: 'ok' });
  });

  const { close } = openDialog({
    title: t('plan.edit'),
    body: form,
    actions: [
      btn(t('plan.delete'), {
        variant: 'danger', icon: 'trash',
        onClick: async () => {
          const ok = await confirmDialog(t('plan.deleteConfirm'), { okLabel: t('plan.delete') });
          if (!ok) return;
          tombstonePlan(treatment, entry.id);
          persist(patient);
          update('plan-deleted');
          close();
          toast(t('form.deleted'), { tone: 'ok' });
        },
      }),
      btn(t('app.cancel'), { variant: 'ghost', onClick: () => close() }),
      btn(t('app.save'), { variant: 'primary', onClick: () => form.requestSubmit() }),
    ],
  });
}

/**
 * Converteix una data planificada en administració real, tanca l'entrada de
 * pla (queda a l'historial com a "feta") i, si la continuació automàtica està
 * activada, torna a posar AQUELLA dosi a les setmanes següents.
 */
export function registerPlanEntry({ patient, treatment, entry }) {
  const pen = penById(treatment, entry.penId);
  if (!pen) return null;

  const balanceBefore = penBalance(treatment, pen);
  const adm = createAdministration({
    date: entry.date,
    penId: pen.id,
    mode: entry.mode,
    value: entry.value,
    amount: entry.amount,
    unit: entry.unit,
    mg: entry.mg,
    balanceBefore,
    balanceAfter: balanceBefore - Number(entry.amount || 0),
  });
  treatment.administrations.push(adm);
  entry.registeredAdminId = adm.id;

  const cont = applyRegisteredDose(treatment, adm);

  recomputeBalances(treatment);
  persist(patient);
  return { admin: adm, extended: cont.created.length, relevelled: cont.relevelled };
}

/* ------------------------------------------------------------------ */

function unitShort(pen) {
  return pen && pen.capacityUnit === 'doses' ? 'doses' : t('admin.clicks');
}

function tStatusShort(status) {
  if (status === 'active') return t('pen.status.active');
  if (status === 'finished') return t('pen.status.finished');
  return t('pen.status.discarded');
}
