// Estoc lliure: plomes comprades i encara sense pacient assignat.
//
// És l'únic document que NO pertany a cap pacient (per això viu en un document
// propi de l'equip, `id: 'clinic'`) i es sincronitza pel seu compte amb
// `GET/PUT /api/clinic`.
//
// Mateixa regla de fusió que els pacients: per id de ploma, guanya l'`updatedAt`
// més recent; les tombes es conserven (han d'arribar a la resta de
// dispositius) i la UI les filtra. Res d'aquí toca un pacient (issue #5).

const KEY = 'glp1.clinic.v1';

export function emptyClinic() {
  return { id: 'clinic', schemaVersion: 1, freePens: [], updatedAt: '' };
}

const nowISO = () => new Date().toISOString();
const stamp = (x) => String((x && x.updatedAt) || '');

/**
 * Marca ESTRICTAMENT creixent: dues operacions dins el mateix mil·lisegon
 * (una alta i una edició seguides) han de tenir `updatedAt` diferent, o la
 * segona no es consideraria «nova» i no es pujaria al servidor.
 */
function nextStamp(current) {
  const now = nowISO();
  const prev = String(current || '');
  return prev >= now ? new Date(Date.parse(prev) + 1).toISOString() : now;
}

/** Llegeix el document local (còpia de recerca offline). */
export function loadClinic() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyClinic();
    const doc = JSON.parse(raw);
    if (!doc || typeof doc !== 'object') return emptyClinic();
    return {
      ...emptyClinic(),
      ...doc,
      id: 'clinic',
      freePens: Array.isArray(doc.freePens) ? doc.freePens : [],
    };
  } catch {
    return emptyClinic();
  }
}

/** Escriptura crua (sense tocar `updatedAt`): pull i resposta del servidor. */
export function writeClinic(doc) {
  const clean = { ...emptyClinic(), ...(doc || {}), id: 'clinic' };
  try {
    localStorage.setItem(KEY, JSON.stringify(clean));
  } catch { /* mode privat: es queda en memòria */ }
  return clean;
}

/**
 * Fusiona dues versions del document.
 *  - per ploma: guanya l'`updatedAt` més recent (en empat, la local, que és el
 *    que l'usuari està editant);
 *  - els escalars: els del document més recent.
 */
export function mergeClinic(local, remote) {
  const l = local && Array.isArray(local.freePens) ? local.freePens : [];
  const r = remote && Array.isArray(remote.freePens) ? remote.freePens : [];
  const byId = new Map();
  for (const pen of [...r, ...l]) {
    if (!pen || !pen.id) continue;
    const current = byId.get(pen.id);
    if (!current || stamp(pen) >= stamp(current)) byId.set(pen.id, pen);
  }
  const base = stamp(local) >= stamp(remote) ? { ...(local || {}) } : { ...(remote || {}) };
  return {
    ...emptyClinic(),
    ...base,
    id: 'clinic',
    freePens: [...byId.values()].sort((a, b) =>
      String(a.startDate || '').localeCompare(String(b.startDate || '')) ||
      String(a.id).localeCompare(String(b.id))),
  };
}

/* ------------------------------------------------------------------ */
/* Estat de pujada: només es puja si algo ha canviat des de l'últim     */
/* confirmat. Sense això, cada sincronització faria un PUT (i una fila   */
/* d'auditoria al servidor).                                            */
/* ------------------------------------------------------------------ */

let syncedAt = null;

export function markClinicSynced(doc) {
  syncedAt = stamp(doc);
}

export function clinicDirty(doc = loadClinic()) {
  return Boolean(doc.updatedAt) && stamp(doc) !== syncedAt;
}

/* ------------------------------------------------------------------ */
/* Operacions d'estoc                                                   */
/* ------------------------------------------------------------------ */

const genId = () => `fp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

/** Afegeix (o actualitza) una ploma a l'estoc lliure. */
export function addFreePen(pen) {
  const doc = loadClinic();
  const now = nextStamp(doc.updatedAt);
  const entry = {
    ...pen,
    id: pen.id || genId(),
    status: pen.status || 'stock',
    updatedAt: now,
    deletedAt: pen.deletedAt || null,
  };
  doc.freePens = [...doc.freePens.filter((p) => p.id !== entry.id), entry];
  doc.updatedAt = now;
  writeClinic(doc);
  return doc;
}

/** Edit una ploma de l'estoc (sense tocar la resta). */
export function patchFreePen(id, patch) {
  const doc = loadClinic();
  const now = nextStamp(doc.updatedAt);
  doc.freePens = doc.freePens.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: now } : p));
  doc.updatedAt = now;
  writeClinic(doc);
  return doc;
}

/** Tomba (mai esborrat físic): es sincronitza i es pot restaurar. */
export function tombstoneFreePen(id) {
  const doc = loadClinic();
  return patchFreePen(id, { deletedAt: nextStamp(doc.updatedAt) });
}

export function visibleFreePens(doc = loadClinic()) {
  return doc.freePens
    .filter((p) => !p.deletedAt)
    .sort((a, b) => String(a.startDate || '').localeCompare(String(b.startDate || '')) ||
      String(a.presentationMg || 0) - String(b.presentationMg || 0));
}

/**
 * Opcions per a `createPen` a partir d'una ploma de l'estoc: assignar-la a un
 * pacient conserva presentació, capacitat, caducitat i preu.
 */
export function freePenOptions(free) {
  return {
    presentationMg: free.presentationMg ?? null,
    startDate: free.startDate || null,
    initialCapacity: free.initialCapacity ?? null,
    capacityUnit: free.capacityUnit || 'clicks',
    clicksPerDose: free.clicksPerDose ?? null,
    dosesPerPen: free.dosesPerPen ?? null,
    priceCents: free.priceCents ?? null,
    expiryDate: free.expiryDate || null,
    openedAt: free.openedAt || null,
    notes: free.notes || '',
  };
}
