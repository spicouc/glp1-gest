// Presets de dosi i avís de dosi partida (dosePresets / splitDoseNote).
//
// Abans això es provava des del planificador del calendari (ara retirat): la
// lògica continua viva al formulari d'administració, on s'edita una dosi.

import test from 'node:test';
import assert from 'node:assert/strict';

import { getDrug } from '../js/core/drugs.js';
import { dosePresets, splitDoseNote } from '../js/ui/components/presets.js';

const mounjaro = getDrug('mounjaro');

/** Ploma de 10 mg: 240 clics i 60 clics per dosi completa. */
const pen10 = {
  id: 'pen10',
  presentationMg: 10,
  capacityUnit: 'clicks',
  initialCapacity: 240,
  clicksPerDose: 60,
  startUsed: 0,
  status: 'active',
  startDate: '2026-11-01',
};

test('dosePresets: dosis intermèdies de Mounjaro per a una ploma de 10 mg', () => {
  const items = dosePresets({ pen: pen10, drug: mounjaro });
  const labels = items.map((i) => i.label);
  assert.ok(labels.includes('3,75 mg'), `falta 3,75 mg: ${labels.join(' · ')}`);
  assert.ok(labels.includes('6,25 mg'), `falta 6,25 mg: ${labels.join(' · ')}`);
  // les dosis ESTÀNDARD no es repeteixen: ja tenen el seu xip
  assert.ok(!labels.includes('5 mg'), `5 mg és estàndard i no ha de repetir-se: ${labels.join(' · ')}`);
  assert.ok(!labels.includes('10 mg'), `10 mg és estàndard: ${labels.join(' · ')}`);
});

test('dosePresets: la dosi triada queda marcada com a seleccionada', () => {
  const items = dosePresets({ pen: pen10, drug: mounjaro });
  const picked = items.find((i) => i.value === 6.25);
  assert.ok(picked, 'hi ha un preset de 6,25 mg');
  assert.equal(picked.label, '6,25 mg');
});

test('dosePresets: sense fàrmac no hi ha presets', () => {
  assert.deepEqual(dosePresets({ pen: pen10, drug: null }), []);
});

test('splitDoseNote: 90 clics en una ploma de 60 clics/dosi es parteix en 2', () => {
  const note = splitDoseNote({ pen: pen10, drug: mounjaro, mode: 'clicks', value: 90 });
  assert.match(note, /2 injeccions/);
  assert.match(note, /90 clics/);
});

test('splitDoseNote: una dosi dins la capacitat de la ploma no avisa', () => {
  assert.equal(splitDoseNote({ pen: pen10, drug: mounjaro, mode: 'clicks', value: 60 }), null);
  assert.equal(splitDoseNote({ pen: pen10, drug: mounjaro, mode: 'standard', value: 2.5 }), null);
});

test('splitDoseNote: sense valor no diu res', () => {
  assert.equal(splitDoseNote({ pen: pen10, drug: mounjaro, mode: 'clicks', value: null }), null);
  assert.equal(splitDoseNote({ pen: pen10, drug: mounjaro, mode: 'clicks', value: '' }), null);
});
