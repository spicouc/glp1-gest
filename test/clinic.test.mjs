// Estoc lliure (document de l'equip): fusió, operacions i pujada selectiva.

import test from 'node:test';
import assert from 'node:assert/strict';

// localStorage en memòria per a les proves de node
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: (k) => { mem.delete(k); },
};

const {
  addFreePen,
  clinicDirty,
  emptyClinic,
  freePenOptions,
  loadClinic,
  markClinicSynced,
  mergeClinic,
  patchFreePen,
  tombstoneFreePen,
  visibleFreePens,
} = await import('../js/data/clinic.js');

const pen = (id, updatedAt, extra = {}) => ({
  id, drugId: 'mounjaro', presentationMg: 5, initialCapacity: 240,
  capacityUnit: 'clicks', startDate: '2026-12-01', updatedAt,
  deletedAt: null, ...extra,
});

test('mergeClinic: per ploma guanya l’updatedAt més recent', () => {
  const local = { ...emptyClinic(), updatedAt: '2026-12-02', freePens: [pen('a', '2026-12-02'), pen('b', '2026-11-01')] };
  const remote = { ...emptyClinic(), updatedAt: '2026-12-01', freePens: [pen('a', '2026-12-01'), pen('c', '2026-11-15')] };

  const merged = mergeClinic(local, remote);
  const byId = Object.fromEntries(merged.freePens.map((p) => [p.id, p]));

  assert.equal(merged.freePens.length, 3, 'cap ploma es perd');
  assert.equal(byId.a.updatedAt, '2026-12-02', 'guanya la més recent');
  assert.equal(byId.b.updatedAt, '2026-11-01', 'la local es conserva');
  assert.equal(byId.c.updatedAt, '2026-11-15', 'la remota s’hi afegeix');
  assert.equal(merged.updatedAt, '2026-12-02', 'els escalars els pren el document més recent');
  assert.equal(merged.id, 'clinic');
});

test('mergeClinic: les tombes arriben i no es ressusciten', () => {
  const local = { ...emptyClinic(), updatedAt: '2026-12-05', freePens: [pen('a', '2026-12-05', { deletedAt: '2026-12-05T10:00:00.000Z' })] };
  const remote = { ...emptyClinic(), updatedAt: '2026-12-01', freePens: [pen('a', '2026-12-01')] };

  const merged = mergeClinic(local, remote);
  assert.ok(merged.freePens[0].deletedAt, 'la tomba ha de guanyar');

  // una pujada vella amb la ploma viva no la ressuscita
  const older = mergeClinic({ ...emptyClinic(), updatedAt: '2026-11-01', freePens: [pen('a', '2026-11-01')] },
    { ...emptyClinic(), updatedAt: '2026-12-01', freePens: [pen('a', '2026-12-01', { deletedAt: '2026-12-01T00:00:00.000Z' })] });
  assert.ok(older.freePens[0].deletedAt, 'una versió vella no pot ressuscitar una ploma esborrada');
});

test('operacions locals: alta, edició, tomba i llista visible', () => {
  mem.clear();
  addFreePen({ drugId: 'mounjaro', presentationMg: 5, initialCapacity: 240, capacityUnit: 'clicks', priceCents: 12900, startDate: '2026-12-01' });
  addFreePen({ drugId: 'ozempic', presentationMg: 1, initialCapacity: 4, capacityUnit: 'doses', startDate: '2026-12-05' });

  let visible = visibleFreePens();
  assert.equal(visible.length, 2, 'dues plomes a l’estoc');
  assert.equal(visible[0].presentationMg, 5, 'ordenades per data d’alta');

  const first = visible[0];
  patchFreePen(first.id, { priceCents: 9900 });
  assert.equal(loadClinic().freePens.find((p) => p.id === first.id).priceCents, 9900, 'l’edició es desa');

  tombstoneFreePen(first.id);
  visible = visibleFreePens();
  assert.equal(visible.length, 1, 'la tomba no es mostra');
  assert.ok(loadClinic().freePens.find((p) => p.id === first.id).deletedAt, 'la tomba es conserva (es sincronitza)');
  assert.ok(loadClinic().freePens.length === 2, 'no s’esborra físicament');

  // restaurar
  patchFreePen(first.id, { deletedAt: null });
  assert.equal(visibleFreePens().length, 2, 'es pot restaurar');
});

test('pujada selectiva: només es puja si algo ha canviat', () => {
  mem.clear();
  assert.equal(clinicDirty(), false, 'sense res desat, no es puja');

  addFreePen({ drugId: 'mounjaro', presentationMg: 5, initialCapacity: 240, startDate: '2026-12-01' });
  assert.equal(clinicDirty(), true, 'una alta local queda pendent de pujar');

  markClinicSynced(loadClinic());
  assert.equal(clinicDirty(), false, 'un cop confirmat, ja no es torna a pujar');

  patchFreePen(visibleFreePens()[0].id, { notes: 'editada' });
  assert.equal(clinicDirty(), true, 'una edició torna a marcar-la com a pendent');
});

test('freePenOptions: assignar conserva presentació, capacitat, caducitat i preu', () => {
  const free = pen('x', '2026-12-01', { priceCents: 12900, expiryDate: '2027-06-01', openedAt: '2026-12-02', notes: 'compra web' });
  const opts = freePenOptions(free);
  assert.equal(opts.presentationMg, 5);
  assert.equal(opts.initialCapacity, 240);
  assert.equal(opts.capacityUnit, 'clicks');
  assert.equal(opts.priceCents, 12900);
  assert.equal(opts.expiryDate, '2027-06-01');
  assert.equal(opts.openedAt, '2026-12-02');
  assert.equal(opts.notes, 'compra web');
});
