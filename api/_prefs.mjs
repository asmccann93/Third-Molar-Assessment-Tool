// api/_prefs.mjs
//
// A clinician's own phrases and note style (13 December 2026).
//
// WHAT THIS IS. Two things the clinician chooses once and wants on every
// computer they sign in on:
//
//   style    how the drafted note is written: 'sentences' (the tool's style
//            since August) or 'shorthand' (C/O, O/E, MH, LA ... — the way a
//            UK dentist writes in the record).
//   phrases  their own standard wording — the post-op advice they always give,
//            "MH reviewed, no changes" — which they insert into a note with
//            one tap. Up to MAX_PHRASES, each with a short name for its
//            button, the text, and optionally the note section it goes into.
//   float    whether the small floating recorder opens when they press Start.
//
// WHY IT MAY BE STORED. The premise the DPIA rests on is that nothing about a
// patient or a consultation is kept. A phrase is the clinician's own standard
// wording, written before any patient is in the chair; it is the same class
// of thing as a layout (_layouts.mjs), and it lives in the same place: on the
// clinician's account item, read by the account read that already happens at
// sign-in, so it costs no additional Global Config reads.
//
// But a phrase is free text, which a layout is not, so this module refuses the
// two things that would most plainly make one identify a patient: a number in
// the shape of a CHI or NHS number (ten digits, optionally 3-3-4), and a full
// calendar date. Neither appears in anybody's standard wording. Dental
// shorthand for a period — 3/12, 2/52, 1/7 — has two parts, not three, and is
// allowed. This is a backstop, not the control: the control is the line on the
// screen saying what a phrase is for.
//
// A PHRASE IS NEVER CLINICAL CONTENT THE TOOL SUPPLIES. It reaches a note only
// when the clinician taps it, into a field they can see, exactly as if they had
// typed it. Nothing here is sent to the model.

import { FIELDS, DICTATED_FIELDS, NOTE_STYLES } from './_prompt.mjs';

/* The note sections a phrase may name: the prose fields and the dictated ones.
   Not the blocks (BPE chart, LA log ...) — those are tables, and a sentence of
   standard wording has nowhere to go in one. */
export function phraseKeys() {
  return FIELDS.map((f) => f[0]).concat(DICTATED_FIELDS.map((f) => f[0]));
}

/* One list of styles, and it is the prompt's: a style the account could store
   but the prompt did not know would draft in the default style with nothing to
   say so. */
export { NOTE_STYLES };
export const DEFAULT_STYLE = 'sentences';

export const MAX_PHRASES = 20;
export const MAX_LABEL = 30;
export const MAX_TEXT = 400;
/* The whole thing, as stored. The store is shared by everyone who can sign in,
   and holds who may sign in (_store.mjs); twenty colleagues at this ceiling
   come to 80 KB of a 1 MB store, and the route refuses a save that would take
   the store past its personal-content margin before that. */
export const MAX_PREFS_BYTES = 4096;

/* Ten digits, optionally 3-3-4 — but not after +44, where the same shape is
   a UK landline written internationally ("+44 141 647 3135"), found refused
   in the sweep of 13 December 2026. */
const CHI_LIKE = /(?<![0-9])(?<!\+\s?44\s?)\d{3}[ -]?\d{3}[ -]?\d{4}(?![0-9])/;
const FULL_DATE = /(^|[^0-9])\d{1,2}[\/.-]\d{1,2}[\/.-](\d{2}|\d{4})(?![0-9\/.-])/;
// Control characters other than newline and tab: nothing a person types.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export function bytesOfPrefs(p) {
  try { return JSON.stringify(p || {}).length; } catch { return Infinity; }
}

/* Validate what the page sent. `keys` is the set of note sections a phrase may
   name, supplied by the caller (the prose and dictated fields) for the same
   reason _layouts.mjs takes its keys: one stated set, checked in one place.

   Returns { ok, prefs, problems }. `prefs` is the cleaned value to store:
   only the fields named here, trimmed, and with defaults left OUT so a record
   that has chosen nothing does not grow keys saying so. */
export function validatePrefs(input, keys) {
  const problems = [];
  const allowed = new Set(Array.isArray(keys) ? keys : []);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, prefs: null, problems: ['not an object'] };
  }
  const out = {};

  if (input.style !== undefined && input.style !== null) {
    if (NOTE_STYLES.indexOf(input.style) === -1) problems.push('unknown style');
    else if (input.style !== DEFAULT_STYLE) out.style = input.style;
  }

  if (input.float !== undefined && input.float !== null) {
    if (typeof input.float !== 'boolean') problems.push('float must be true or false');
    else if (input.float) out.float = true;
  }

  if (input.phrases !== undefined && input.phrases !== null) {
    if (!Array.isArray(input.phrases)) {
      problems.push('phrases must be a list');
    } else if (input.phrases.length > MAX_PHRASES) {
      problems.push(`more than ${MAX_PHRASES} phrases`);
    } else {
      const list = [];
      const seen = new Set();
      input.phrases.forEach((p, i) => {
        const n = i + 1;
        if (!p || typeof p !== 'object' || Array.isArray(p)) { problems.push(`phrase ${n}: not a phrase`); return; }
        const label = typeof p.label === 'string' ? p.label.trim() : '';
        const text = typeof p.text === 'string' ? p.text.replace(/\r\n?/g, '\n').trim() : '';
        const key = p.key === null || p.key === undefined || p.key === '' ? null : p.key;
        if (!label) problems.push(`phrase ${n}: needs a name`);
        else if (label.length > MAX_LABEL) problems.push(`phrase ${n}: name longer than ${MAX_LABEL} characters`);
        if (!text) problems.push(`phrase ${n}: has no text`);
        else if (text.length > MAX_TEXT) problems.push(`phrase ${n}: longer than ${MAX_TEXT} characters`);
        if (CONTROL.test(label) || CONTROL.test(text)) problems.push(`phrase ${n}: contains a control character`);
        if (CHI_LIKE.test(text) || CHI_LIKE.test(label)) problems.push(`phrase ${n}: contains a number shaped like a CHI or NHS number`);
        if (FULL_DATE.test(text) || FULL_DATE.test(label)) problems.push(`phrase ${n}: contains a date`);
        if (key !== null && (typeof key !== 'string' || !allowed.has(key))) problems.push(`phrase ${n}: unknown section`);
        // Two buttons with one name cannot be told apart at the chair.
        const lk = label.toLowerCase();
        if (label && seen.has(lk)) problems.push(`phrase ${n}: another phrase already has this name`);
        seen.add(lk);
        list.push(key === null ? { label, text } : { label, text, key });
      });
      if (list.length) out.phrases = list;
    }
  }

  if (!problems.length && bytesOfPrefs(out) > MAX_PREFS_BYTES) {
    problems.push(`more than ${MAX_PREFS_BYTES} characters in all`);
  }
  return problems.length ? { ok: false, prefs: null, problems } : { ok: true, prefs: out, problems: [] };
}

/* What a stored record is allowed to hand the page: whatever still validates.
   A record written today and read after a field is renamed keeps every phrase
   it can, and a phrase pointing at a section that no longer exists becomes a
   "wherever I click" phrase rather than vanishing. Never throws. */
export function cleanPrefs(stored, keys) {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  const allowed = new Set(Array.isArray(keys) ? keys : []);
  const out = {};
  if (NOTE_STYLES.indexOf(stored.style) !== -1 && stored.style !== DEFAULT_STYLE) out.style = stored.style;
  if (stored.float === true) out.float = true;
  if (Array.isArray(stored.phrases)) {
    const list = [];
    for (const p of stored.phrases.slice(0, MAX_PHRASES)) {
      if (!p || typeof p !== 'object') continue;
      const one = validatePrefs({ phrases: [{ label: p.label, text: p.text, key: allowed.has(p.key) ? p.key : null }] }, keys);
      if (one.ok && one.prefs.phrases) list.push(one.prefs.phrases[0]);
    }
    if (list.length) out.phrases = list;
  }
  return out;
}
