// api/_audit.mjs
//
// The complication audit: what a saved appointment may contain. Shared by the server on
// AWS, which keeps the cases (aws/audit.mjs, aws/_cases.mjs), and by the old store, which
// only gives back what it was given (audit.mjs, _oldstore.mjs).
//
// WHAT IS KEPT: one entry per appointment, exactly the fields the audit page
// writes (date, IV sedation and its events, teeth or sites, procedures,
// complications, nerve outcomes, review date). No patient identifier of any
// kind. validateVisit below is a whitelist: a field it does not know is
// dropped, so nothing else (a name, a note) can reach the store even if a
// request is crafted by hand.
//
// A deleted appointment stays as { id, deleted: true, updated }, so that other
// devices learn of the deletion instead of putting it back. Every write keeps
// whichever copy has the later `updated` time.
//
// The lists below must match audit/index.html; tests/audit-api.mjs reads both
// and fails if they drift.

export const PROC_COMPS = {
  ltm: ['ian', 'lingual', 'dry_socket', 'infection', 'bleed', 'adjacent', 'root_left', 'jaw_fracture', 'other'],
  coronectomy: ['roots_loose', 'second_op', 'ian', 'lingual', 'dry_socket', 'infection', 'bleed', 'other'],
  upper: ['oac', 'tuberosity', 'displaced', 'root_left', 'dry_socket', 'infection', 'bleed', 'adjacent', 'other'],
  lower: ['ian', 'root_left', 'dry_socket', 'infection', 'bleed', 'adjacent', 'other'],
  simple: ['dry_socket', 'infection', 'bleed', 'oac', 'root_left', 'adjacent', 'other'],
  implant: ['early_fail', 'late_fail', 'infection', 'dehiscence', 'ian', 'membrane', 'bleed', 'other'],
  sinus: ['membrane', 'sinusitis', 'graft_loss', 'infection', 'bleed', 'other'],
  graft: ['graft_loss', 'dehiscence', 'infection', 'ian', 'bleed', 'other']
};
export const NERVE = ['ian', 'lingual'];
export const NERVE_OUT = ['resolved', 'ongoing', 'persistent'];
export const SED = ['desat', 'verbal', 'flumazenil', 'inadequate', 'paradoxical', 'vomit', 'cannula', 'recovery', 'other'];

export const MAX_ITEMS = 16;           // teeth or sites in one appointment
export const MAX_BATCH = 200;          // appointments in one request

export const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (n) => typeof n === 'number' && Number.isFinite(n) && n > 1.5e12 && n < 4e12;

/* An appointment as the page writes it, or null. Strict: anything malformed
   is refused rather than repaired, because the page always sends a clean one. */
export function validateVisit(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (!ID_RE.test(String(v.id || '')) || !isTime(v.updated)) return null;
  if (v.deleted === true) return { id: v.id, deleted: true, updated: v.updated };
  if (!isDate(v.date) || typeof v.sedation !== 'boolean') return null;
  if (v.reviewed !== null && v.reviewed !== undefined && !isDate(v.reviewed)) return null;
  if (!Array.isArray(v.items) || !v.items.length || v.items.length > MAX_ITEMS) return null;
  const items = [];
  for (const it of v.items) {
    if (!it || typeof it !== 'object' || !PROC_COMPS[it.proc]) return null;
    if (!/^[1-4][1-8]$/.test(String(it.tooth || '')) || !ID_RE.test(String(it.id || ''))) return null;
    const risk = (r) => (r === 'standard' || r === 'increased' ? r : null);
    const comps = {};
    const src = it.comps && typeof it.comps === 'object' ? it.comps : {};
    for (const c of Object.keys(src)) {
      if (!PROC_COMPS[it.proc].includes(c)) return null;
      if (NERVE.includes(c)) { if (!NERVE_OUT.includes(src[c])) return null; comps[c] = src[c]; }
      else { if (src[c] !== true) return null; comps[c] = true; }
    }
    items.push({
      id: it.id, proc: it.proc, tooth: String(it.tooth),
      ianRisk: risk(it.ianRisk), lingRisk: risk(it.lingRisk),
      smoker: it.smoker === true ? true : it.smoker === false ? false : null,
      comps
    });
  }
  const sedEvents = {};
  if (v.sedation && v.sedEvents && typeof v.sedEvents === 'object') {
    for (const k of Object.keys(v.sedEvents)) {
      if (!SED.includes(k) || v.sedEvents[k] !== true) return null;
      sedEvents[k] = true;
    }
  }
  return { id: v.id, date: v.date, sedation: v.sedation, sedEvents, items, reviewed: v.reviewed || null, updated: v.updated };
}
