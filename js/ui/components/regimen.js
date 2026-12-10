// Règim del tractament: les FASES són la font de veritat i d'elles es
// deriven les dates futures.
//
// Aquesta targeta substitueix l'antic planificador manual («Genera el pla»,
// «Afegeix un tram», «Aplica a les propostes», «Buida el pla») i les eines de
// pintar/esborrar del calendari. La idea és senzilla:
//
//   fases (dosi + interval + data d'inici)  →  dates futures  →  registre real
//
//   · **Properes dosis**: el que falta per fer, amb data, dosi i estat, i les
//     dues accions possibles: registrar o obrir la data (ajornar/ometre/
//     cancel·lar/tornar al pla).
//   · **Cobertura**: si les plomes arriben per a totes les dates dissenyades.
//   · **Actualitza les dates futures**: UNA acció explícita que recalcula les
//     pendents a partir de la fase actual, amb previsualització i confirmació.
//
// Cap d'aquestes accions toca mai un registre real (tombes, no esborrats).

import { h, btn, iconBtn, chip, icon, formatNumber, penNumber } from '../dom.js';
import { t } from '../../i18n/index.js';
import { toast } from '../modal.js';
import { persist, update } from '../state.js';
import { addDays, cmpDates, fmtShort, todayISO } from '../../core/dates.js';
import {
  PLAN_INACTIVE,
  activePen,
  generatePlan,
  maxDosesFor,
  penById,
  plannedEntries,
  plansForPen,
  plansOnDate,
  registerAmount,
  scheduleAt,
  sortedSchedules,
  treatmentDrug,
  visiblePens,
} from '../../core/calc.js';
import { createPlanEntry } from '../../core/model.js';
import { amountLabel } from './summary.js';
import { planCoverageList, planPreviewDialog, registerPlanEntry } from './planForm.js';
import { openDaySheet } from './daySheet.js';

const UPCOMING = 8;

const STATUS_TONE = { postponed: 'warn', omitted: 'muted', cancelled: 'muted' };

/** Dosa d'una entrada de pla en el seu format (clics o mg). */
function entryDose(entry) {
  return amountLabel(entry.amount, entry.unit);
}

/**
 * Data d'inici del recàlcul:
 *   · si ja hi ha dates pendents → la PRIMERA d'elles (el pla es recalcula
 *     sencer, no s'allarga cap enrere ni es perd cobertura);
 *   · sinó → l'inici de la fase vigent (encara que sigui al passat: les dates
 *     sense registrar surten com a endarrerides, que és el que són).
 */
function nextStart(treatment) {
  const pending = plannedEntries(treatment)
    .filter((p) => !PLAN_INACTIVE.includes(p.status || 'planned'));
  if (pending.length) return pending[0].date;
  const phase = scheduleAt(treatment, todayISO()) || sortedSchedules(treatment).slice(-1)[0];
  return (phase && phase.startDate) || todayISO();
}

function entryRow({ patient, treatment, entry }) {
  const status = entry.status || 'planned';
  const inactive = PLAN_INACTIVE.includes(status);
  const pen = penById(treatment, entry.penId);

  const registerBtn = inactive
    ? null
    : btn(t('plan.registerShort'), {
        variant: 'primary',
        icon: 'check',
        cls: 'upcome__register',
        onClick: () => {
          const res = registerPlanEntry({ patient, treatment, entry });
          if (!res) { toast(t('regimen.noPen'), { tone: 'warn' }); return; }
          update('plan-registered');
          toast(res.extended
            ? `${t('plan.registered')} ${t('plan.extended', { n: res.extended })}`
            : t('plan.registered'), { tone: 'ok' });
        },
      });

  return h('li', { class: `upcome ${inactive ? 'upcome--inactive' : ''} ${entry.movedTo ? 'upcome--moved' : ''}` },
    h('span', { class: 'upcome__date' }, fmtShort(entry.date)),
    h('span', { class: 'upcome__dose' }, entryDose(entry)),
    h('span', { class: 'upcome__pen muted' },
      pen ? `#${penNumber(treatment.pens, pen.id)}` : t('plan.noPenShort')),
    status !== 'planned'
      ? chip(t(`plan.status.${status}`), { tone: STATUS_TONE[status] || 'muted' })
      : null,
    h('span', { class: 'upcome__actions' },
      registerBtn,
      // La fitxa del dia té TOTES les accions d'aquesta data: ajorna, omet,
      // cancel·la, torna al pla, edita la proposta o registra una altra dosi.
      iconBtn('dots', t('regimen.open'), () => openDaySheet({
        patient,
        treatment,
        date: entry.date,
        plans: plansOnDate(treatment, entry.date),
      }))));
}

/** Acció única: recalcula les dates pendents a partir de la fase actual. */
async function updateDates({ patient, treatment }) {
  const drug = treatmentDrug(treatment);
  const today = todayISO();
  const phase = scheduleAt(treatment, today) || sortedSchedules(treatment).slice(-1)[0];
  const pen = activePen(treatment) || visiblePens(treatment)[0] || null;

  if (!phase) { toast(t('regimen.noPhase'), { tone: 'warn' }); return; }

  // Amb ploma: la quantitat es calcula en la seva unitat (clics o mg) i el
  // nombre de dates el limita el saldo. Sense ploma: pla prescrit en mg
  // (issue #2) — la ploma s'assigna després, en registrar o editant la data.
  const value = Number(phase.value);
  const interval = Math.max(1, Number(phase.intervalDays) || 7);
  const mode = pen && phase.mode === 'clicks' ? 'clicks' : 'standard';
  const computed = pen ? registerAmount({ mode, value, pen, drug }) : null;

  if (pen && (!computed.valid || !computed.amount)) { toast(t('plan.invalid'), { tone: 'warn' }); return; }
  if (!pen && !(value > 0)) { toast(t('plan.invalid'), { tone: 'warn' }); return; }

  const targetPenId = pen ? pen.id : null;

  // PROTEGIDES (issue #3): les propostes omeses i cancel·lades no es
  // substitueixen: les dates noves es salten les seves dates.
  const lockedDates = new Set();
  for (const p of treatment.plans || []) {
    if (p.deletedAt || p.registeredAdminId) continue;
    if ((p.penId || null) !== targetPenId) continue;
    if (PLAN_INACTIVE.includes(p.status || 'planned')) lockedDates.add(p.date);
  }

  let count;
  let replacing = 0;
  if (pen) {
    // Les pendents d'aquesta ploma es substitueixen: comptant-les, la
    // previsualització mostra tantes dates com capiguin després de fer-ho.
    const pendents = plansForPen(treatment, pen.id)
      .filter((p) => !PLAN_INACTIVE.includes(p.status || 'planned'));
    const pendingAmount = pendents.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    replacing = pendents.length;
    const extra = computed.amount ? Math.ceil(pendingAmount / computed.amount) : 0;
    count = maxDosesFor(treatment, pen, { mode, value }) + extra;
    if (count < 1) { toast(t('plan.noFit'), { tone: 'warn' }); return; }
  } else {
    count = 4;
  }

  const startDate = nextStart(treatment);
  const result = generatePlan(treatment, {
    penId: targetPenId, mode, value, startDate, intervalDays: interval, count,
  });
  if (!result.ok) { toast(t('plan.invalid'), { tone: 'warn' }); return; }

  const dates = result.dates.filter((date) => !lockedDates.has(date));
  if (!dates.length) { toast(t('regimen.allLocked'), { tone: 'warn' }); return; }

  const ok = await planPreviewDialog({
    treatment, result: { ...result, dates }, penId: targetPenId, replacing,
  });
  if (!ok) return;

  const stamp = new Date().toISOString();
  for (const p of treatment.plans || []) {
    if (p.deletedAt || p.registeredAdminId) continue;
    if ((p.penId || null) !== targetPenId) continue;
    if (PLAN_INACTIVE.includes(p.status || 'planned')) continue; // protegides
    p.deletedAt = stamp;
  }

  const fresh = dates.map((date) => createPlanEntry({
    date,
    penId: targetPenId,
    mode,
    value: mode === 'standard' ? value : Math.round(value),
    amount: result.amount,
    unit: result.unit,
    mg: result.mg,
  }));
  treatment.plans = [...(treatment.plans || []), ...fresh];
  persist(patient);
  update('regimen-updated');
  toast(t('regimen.updated', {
    n: fresh.length,
    from: fmtShort(fresh[0].date),
    to: fmtShort(fresh[fresh.length - 1].date),
  }), { tone: 'ok' });
}

/** Targeta «Règim i properes dosis» (Més → Tractament). */
export function regimenCard({ patient, treatment }) {
  const entries = plannedEntries(treatment);
  const visible = entries.slice(0, UPCOMING);
  const hidden = entries.length - visible.length;
  const coverage = planCoverageList({ patient, treatment });

  const list = visible.length
    ? h('ul', { class: 'upcome-list' }, visible.map((entry) => entryRow({ patient, treatment, entry })))
    : h('p', { class: 'muted small' }, t('regimen.upcomingEmpty'));

  const notes = [];
  for (const e of visible) {
    if (e.status === 'postponed') {
      notes.push(t('regimen.postponedNote', { date: fmtShort(e.date) }));
      break;
    }
  }

  return h('section', { class: 'card regimen' },
    h('div', { class: 'regimen__head' },
      h('h3', { class: 'card__title' }, t('regimen.title')),
      chip(t('regimen.phaseChip', { dose: phaseDose(treatment) || '—' }), { tone: 'muted' })),
    h('p', { class: 'muted small' }, t('regimen.hint')),
    h('h4', { class: 'subhead' }, t('regimen.upcoming')),
    list,
    hidden > 0 ? h('p', { class: 'muted small' }, t('regimen.more', { n: hidden })) : null,
    ...notes.map((n) => h('p', { class: 'muted small' }, icon('info'), ' ', n)),
    coverage,
    // Consentiment explícit (issue #1): per defecte FORA. Activar-lo des d'aquí
    // (abans vivia al planificador que s'ha retirat).
    h('label', { class: 'switch regimen__auto' },
      h('input', {
        type: 'checkbox',
        checked: treatment.autoPlanConsent === true,
        onChange: (e) => {
          const on = e.target.checked === true;
          treatment.autoPlanConsent = on;
          treatment.autoPlan = on; // el client treballa amb autoPlan
          persist(patient);
          update('auto-plan-consent');
          toast(on ? t('plan.autoOn') : t('plan.autoOff'), { tone: 'ok' });
        },
      }),
      h('span', {}, t('plan.auto'))),
    h('p', { class: 'muted small' }, t('plan.autoHint')),
    h('div', { class: 'regimen__actions' },
      btn(t('regimen.update'), {
        variant: 'primary',
        icon: 'calendar',
        block: true,
        onClick: () => updateDates({ patient, treatment }),
      }),
      h('p', { class: 'muted small' }, t('regimen.updateHint'))));
}

/** Text curt de la fase vigent (per a la xip del capdamunt). */
function phaseDose(treatment) {
  const phase = scheduleAt(treatment, todayISO()) || sortedSchedules(treatment).slice(-1)[0];
  if (!phase) return '';
  return phase.mode === 'clicks'
    ? `${formatNumber(phase.value)} ${t('admin.clicks')}`
    : `${formatNumber(phase.value)} mg`;
}
