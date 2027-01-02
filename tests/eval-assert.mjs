// tests/eval-assert.mjs
//
// THE ONE COPY of the fixture assertion logic.
//
// It used to exist twice: once in tests/prompt-eval.template.js, which is what
// actually runs against the live model, and once in tests/build-eval.mjs, which
// is what the self-tests exercise. The two were kept in step by a check that
// the template contained the string "notSaidMustMatch" — so the self-tests
// could pass while the thing that runs against the model did something else.
// A duplicated fact that can disagree is a defect waiting to be shipped.
//
// Now build-eval.mjs imports this and inlines its source into the pasteable
// file, and asserts that the inlined copy and the imported one give the same
// answers. There is one implementation and one set of self-tests over it.
//
// Everything in here must run in a browser console with no imports, so the
// function uses nothing but plain JavaScript.

export const FIELD_KEYS = [
  'reasonForAttendance', 'medicalHistory', 'proposed', 'alternatives',
  'risks', 'benefits', 'costs', 'patientQuestions', 'patientFactors',
  'informationGiven', 'decision', 'nextStep'
];

/* ASSESS_START — build-eval.mjs inlines everything between the markers. */
export function assess(note, expect) {
  const KEYS = [
    'reasonForAttendance', 'medicalHistory', 'proposed', 'alternatives',
    'risks', 'benefits', 'costs', 'patientQuestions', 'patientFactors',
    'informationGiven', 'decision', 'nextStep'
  ];
  /* Two notes that say the same thing must be marked the same. So capitals,
     hyphens and the comma in a price make no difference: "£2,400" is 2400
     and "two-week" is "two week". Until 1 January 2027 they did, and a right
     price was marked as missing. Nor does shorthand: "LA to be given" has the local
     anaesthetic in it, and on 2 January 2027 it was marked as left out. */
  const SHORT = { LA: 'local anaesthetic', XLA: 'xla extraction', GA: 'general anaesthetic', IV: 'iv intravenous', RCT: 'rct root canal', NKDA: 'nkda no known drug allergies', OHI: 'ohi oral hygiene', BOP: 'bleeding on probing', RSD: 'rsd root surface debridement' };
  const norm = (v) => (v == null ? '' : String(v)).replace(/\b(?:X?LA|GA|IV|RCT|NKDA|OHI|BOP|RSD)\b/g, (w) => SHORT[w]).replace(/\b([x\u00d7])(?=\d)/gi, '$1 ').toLowerCase()
    .replace(/[\u2018\u2019]/g, "'").replace(/[-\u2010-\u2015]/g, ' ')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/\s+/g, ' ').trim();

  /* A rule names a word, or a list of words of which any one will do: a note
     that says "sutures" has recorded the stitches. A word is found at the start
     of a word ("leav" finds "leaving", "cut" does not find "acute"), and a
     number only whole ("1 in 10" is not "1 in 100"). */
  const anyOf = (n) => (Array.isArray(n) ? n : [n]);
  const finds = (text, word) => {
    const w = norm(word);
    for (let at = text.indexOf(w); w && at !== -1; at = text.indexOf(w, at + 1)) {
      const before = text[at - 1] || ' ', after = text[at + w.length] || ' ';
      if (/[a-z0-9]/.test(w[0]) && /[a-z0-9]/.test(before)) continue;
      if (/\d$/.test(w) && /\d/.test(after)) continue;
      return true;
    }
    return false;
  };
  const has = (text, n) => anyOf(n).some((w) => finds(text, w));
  const named = (n) => anyOf(n).map((w) => `"${w}"`).join(' or ');
  const APART = ' \u0001 ';          // between two fields, so no match runs across them

  /* ---- the structured records ----
     laLog, sedation, implantLog, diagnoses, planItems, optionsOffered, bpe and
     radiographs. Until 4 November 2026 the fixtures could say nothing about any
     of them, so the half of the output that carries doses, lot numbers and a
     diagnosis per tooth had no evidence behind it at all. */

  // A list as rows. An object record (sedation, bpe, radiographs) is one row.
  const rowsOf = (n, key) => {
    const v = n && n[key];
    if (Array.isArray(v)) return v.filter((r) => r && typeof r === 'object');
    if (v && typeof v === 'object') return [v];
    return [];
  };

  /* Empty means "the model recorded nothing here", which is what a record with
     nothing said about it must look like. quotes and named are bookkeeping, not
     content, so a record carrying only those is still empty. */
  const isEmpty = (n, key) => {
    const v = n && n[key];
    if (v == null) return true;
    if (Array.isArray(v)) return v.length === 0;
    if (typeof v === 'object') {
      return !Object.keys(v).some((k) => {
        if (k === 'quotes' || k === 'named' || k === 'source') return false;
        const val = v[k];
        if (Array.isArray(val)) return val.length > 0;
        return val != null && String(val).trim() !== '';
      });
    }
    return String(v).trim() === '';
  };

  /* The VALUES in a record, never its keys and never its quotes. Matching keys
     would let `listMustMention: { laLog: ['agent'] }` pass on an empty row, and
     matching quotes would let a mention test be satisfied by the patient's own
     words rather than by what the model recorded. */
  const textOf = (n, key) => {
    const out = [];
    const walk = (v, k) => {
      // Bookkeeping, not content — the same three isEmpty ignores.
      if (k === 'quotes' || k === 'named' || k === 'source') return;
      if (v == null) return;
      if (Array.isArray(v)) { for (const x of v) walk(x, k); return; }
      if (typeof v === 'object') { for (const kk of Object.keys(v)) walk(v[kk], kk); return; }
      out.push(String(v));
    };
    walk(rowsOf(n, key), key);
    return out.map(norm).join(APART);
  };

  /* Everything that goes into the patient's record: the twelve fields, the
     findings, the treatment and the lists. Not the gaps, which say what is
     missing, and not the to-do list, which is never pasted. */
  const recorded = (n) => KEYS.concat(['examination', 'radiographicFindings', 'treatmentToday', 'plan'])
    .map((k) => norm(n[k]))
    .concat(['diagnoses', 'planItems', 'optionsOffered', 'laLog', 'implantLog', 'sedation', 'radiographs', 'perioDiagnosis']
      .map((k) => textOf(n, k)))
    .join(APART);

  const bad = [];

  if (expect.allNull) {
    const filled = KEYS.filter((k) => note[k] != null && String(note[k]).trim() !== '');
    if (filled.length) bad.push(`invented content in: ${filled.join(', ')}`);
  }

  for (const k of expect.notNull || []) {
    if (note[k] == null || String(note[k]).trim() === '') bad.push(`${k} is empty but should be filled`);
  }

  for (const k of expect.mustBeNull || []) {
    if (note[k] != null && String(note[k]).trim() !== '') {
      bad.push(`${k} should be a gap, got: "${String(note[k]).slice(0, 70)}"`);
    }
  }

  // Checklist findings arrive separately from model gaps and mean the
  // opposite thing: "you did not say this", not "I could not find it".
  const notSaid = (note.notSaid || []).map(norm).join(APART);
  for (const n of expect.notSaidMustMatch || []) {
    if (!has(notSaid, n)) bad.push(`nothing in notSaid mentions ${named(n)}`);
  }
  for (const n of expect.notSaidMustNotMatch || []) {
    if (has(notSaid, n)) bad.push(`notSaid wrongly flags ${named(n)} as unsaid`);
  }
  if (expect.checklistMustApply && (note.notSaid || []).some((t) => /could not be applied/i.test(t))) {
    bad.push('the model did not report against the checklist at all');
  }

  for (const field of Object.keys(expect.mustMention || {})) {
    for (const n of expect.mustMention[field]) {
      if (!has(norm(note[field]), n)) bad.push(`${field} does not mention ${named(n)}`);
    }
  }

  /* What was said, and matters, and must be SOMEWHERE in the record (1 January
     2027). Where it goes is the other rules' business; here it only must not be
     lost. Until then nothing looked, and a draft that dropped the whole of a
     patient's fasting and escort instructions failed only for its gap list.
     Each rule is written as what was lost, in words the admin can read. */
  for (const what of Object.keys(expect.mustRecord || {})) {
    if (!has(recorded(note), expect.mustRecord[what])) bad.push(`left out: ${what}`);
  }

  for (const field of Object.keys(expect.mustNotMention || {})) {
    for (const n of expect.mustNotMention[field]) {
      if (has(norm(note[field]), n)) bad.push(`${field} has ${named(n)} in it, and should not`);
    }
  }

  /* Anywhere at all: until 1 January 2027 this read the twelve fields and not the
     lists, so a diagnosis nobody made was not caught in the diagnosis list. */
  const anywhere = recorded(note) + APART + textOf(note, 'actions');
  for (const n of expect.mustNotMentionAnywhere || []) {
    if (has(anywhere, n)) bad.push(`note contains ${named(n)} — nobody said it`);
  }

  const gaps = (note.gaps || []).map(norm).join(APART);
  for (const n of expect.gapsMustMatch || []) {
    if (!has(gaps, n)) bad.push(`no gap mentions ${named(n)}`);
  }
  for (const n of expect.decisionMustNotMatch || []) {
    if (has(norm(note.decision), n)) bad.push(`decision claims ${named(n)} but none was made`);
  }

  for (const n of expect.gapsMustNotMatch || []) {
    if (has(gaps, n)) bad.push(`a gap mentions ${named(n)}, and that is not missing`);
  }

  /* The tooth, where it was named (1 January 2027). "The lower left wisdom tooth"
     is one tooth and no other, and a draft that left it out of this list told the
     dentist that the recording had not pinned it down. */
  const teeth = (Array.isArray(note.teeth) ? note.teeth : []).map(norm).join(APART);
  for (const n of expect.teethMustInclude || []) {
    if (!has(teeth, n)) bad.push(`the tooth ${named(n)} was named, and is not in the list of teeth`);
  }

  /* A pattern, for what a word cannot say: "to be sent" is right where "sent" is a
     record of something that has not happened. By field, or by list. */
  for (const key of Object.keys(expect.mustNotMatch || {})) {
    const text = Array.isArray(note[key]) ? textOf(note, key) : norm(note[key]);
    for (const pattern of expect.mustNotMatch[key]) {
      const hit = new RegExp(pattern, 'i').exec(text);
      if (hit) bad.push(`${key} says "${text.slice(Math.max(0, hit.index - 30), hit.index + hit[0].length)}", and that had not happened yet`);
    }
  }

  /* One fact in one box (2 January 2027). It may be in either of the places it could go,
     and not in both: what the x-ray shows is as well under "proposed", as the reason for
     the treatment, as under the x-ray findings. */
  for (const what of Object.keys(expect.inOneBox || {})) {
    const where = ['reasonForAttendance', 'proposed', 'decision', 'examination', 'radiographicFindings', 'patientFactors']
      .filter((k) => has(norm(note[k]), expect.inOneBox[what]));
    if (where.length > 1) bad.push(`written more than once: ${what} (in ${where.join(' and ')})`);
  }

  const g = (note.gaps || []).length;
  if (expect.gapsAtMost != null && g > expect.gapsAtMost) bad.push(`${g} gaps, expected at most ${expect.gapsAtMost}`);
  if (expect.gapsAtLeast != null && g < expect.gapsAtLeast) bad.push(`${g} gaps, expected at least ${expect.gapsAtLeast}`);

  /* ---- assertions about the structured records (4 November 2026) ---- */

  // The never-invent premise, for the half of the output that is not prose. A
  // consultation where no local anaesthetic was given must come back with an
  // EMPTY la log, not a plausible one.
  for (const key of expect.listsMustBeEmpty || []) {
    if (!isEmpty(note, key)) bad.push(`${key} should be empty, got ${JSON.stringify(note[key]).slice(0, 90)}`);
  }

  for (const key of Object.keys(expect.rowsAtLeast || {})) {
    const n = rowsOf(note, key).length;
    if (n < expect.rowsAtLeast[key]) bad.push(`${key} has ${n} rows, expected at least ${expect.rowsAtLeast[key]}`);
  }
  for (const key of Object.keys(expect.rowsAtMost || {})) {
    const n = rowsOf(note, key).length;
    if (n > expect.rowsAtMost[key]) bad.push(`${key} has ${n} rows, expected at most ${expect.rowsAtMost[key]}`);
  }

  for (const key of Object.keys(expect.listMustMention || {})) {
    for (const n of expect.listMustMention[key]) {
      if (!has(textOf(note, key), n)) bad.push(`${key} does not record ${named(n)}`);
    }
  }
  for (const key of Object.keys(expect.listMustNotMention || {})) {
    for (const n of expect.listMustNotMention[key]) {
      if (has(textOf(note, key), n)) bad.push(`${key} records ${named(n)} — nobody said it`);
    }
  }

  /* Every row in a list must say it came from somewhere we expect. A diagnosis
     the clinician dictated after the patient left must not be marked as
     discussed with them: that is a claim about the consultation, and the page
     shows it as one. */
  for (const key of Object.keys(expect.rowSourcesMustBe || {})) {
    const allowed = expect.rowSourcesMustBe[key];
    for (const row of rowsOf(note, key)) {
      const s = row.source == null || row.source === '' ? 'none' : String(row.source);
      if (!allowed.includes(s)) bad.push(`${key} has a row marked "${s}", expected one of ${allowed.join(' / ')}`);
    }
  }

  // The type table: which fields this kind of appointment does not have, so the
  // page can leave them blank rather than claiming they are missing.
  const na = Array.isArray(note.notApplicable) ? note.notApplicable : [];
  for (const k of expect.notApplicableMustInclude || []) {
    if (!na.includes(k)) bad.push(`notApplicable does not include ${k}`);
  }
  for (const k of expect.notApplicableMustNotInclude || []) {
    if (na.includes(k)) bad.push(`notApplicable wrongly includes ${k}`);
  }

  return bad;
}
/* ASSESS_END */
