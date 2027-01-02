// api/_wording.mjs
//
// A draft held against the recording it was written from, word by word, by rule and with
// no AI: what was said and is not in the note, and what the note says twice.
//
// Lives in api/ with _prompt.mjs because the server on AWS and the tests both use it. The
// files there whose names begin with an underscore are never served.
//
// Everything between the two <words> lines is also in ai-notes/index.html, character for
// character, and tests/page.mjs compares them. Change one and change the other.

  // <words>
  function normText(v) {
    var t = String(v == null ? '' : v);
    try { t = t.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
    return t.toLowerCase().replace(/[\u2018\u2019\u02bc`\u00b4']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function sentencesOf(text) {
    var out = [];
    String(text || '').split(/\n+/).forEach(function (line) {
      line.replace(/([.!?])\s+(?=["'(A-Z0-9])/g, '$1\u0001').split('\u0001').forEach(function (x) {
        x = x.trim();
        if (/[A-Za-z0-9]/.test(x)) out.push(x);
      });
    });
    return out;
  }

  var NUMBER_ONES = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
    fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
  var NUMBER_TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

  // "Three hundred and forty" is 340 and "forty-five" is 45: people say words, and a
  // note is written in figures.
  function figures(words) {
    var out = [], i = 0;
    function small() {
      var v;
      if (NUMBER_TENS.hasOwnProperty(words[i])) {
        v = NUMBER_TENS[words[i++]];
        if (NUMBER_ONES.hasOwnProperty(words[i]) && NUMBER_ONES[words[i]] < 10) v += NUMBER_ONES[words[i++]];
        return v;
      }
      return NUMBER_ONES.hasOwnProperty(words[i]) ? NUMBER_ONES[words[i++]] : null;
    }
    while (i < words.length) {
      var n, more, at;
      if (words[i] === 'a' && (words[i + 1] === 'hundred' || words[i + 1] === 'thousand')) { i++; n = 1; } else n = small();
      if (n === null) { out.push(words[i++]); continue; }
      if (words[i] === 'thousand') {
        i++; n *= 1000; more = small();
        if (more !== null) { if (words[i] === 'hundred') { i++; more *= 100; } n += more; }
      } else if (words[i] === 'hundred') { i++; n *= 100; }
      if (n >= 100 && words[i] === 'and') { at = i++; more = small(); if (more === null) i = at; else n += more; }
      out.push(String(n));
    }
    return out;
  }

  // Words that are in every conversation and say nothing about this one.
  var EMPTY_WORDS = {};
  ('a about above actually after again ah all also although always am an and another any anybody anyone anything anyway are arent as at away back be because been before being bit both but by call called came can cant check come coming could couldnt ' +
   'did didnt do does doesnt doing done dont each either else er erm even ever every everyone everything fine first for from get gets getting give given go goes going gone gonna good got great had hadnt happen happened happens has hasnt have havent having he hell hello her here hers hes ' +
   'hi him his how i id if ill im in into is isnt it its itll ive just keep kind know let lets like little lot lots lovely made make makes making matter maybe me mean might mine mm more most much must my need needs never next nice no nobody not nothing now number numbers ' +
   'of off oh ok okay on once one ones only or other otherwise our ours out over own part people perfect perhaps please point pre probably put quite rather really right said same say see seem shall she shes should shouldnt small so some somebody someone something sorry sort still such sure ' +
   'take talk tell than thank thanks that thatll thats the their them then there theres these they theyll theyre theyve thing things think this those though thought through to today together told too try two under until up us use used using usually very ' +
   'want wanted wants was wasnt way we well went were werent weve what whatever whats when where whether which while who whole whos why will with without wont word would wouldnt yeah yep yes yet you youd youll your youre yours youve').split(' ')
    .forEach(function (w) { EMPTY_WORDS[w] = true; });

  // "Extraction", "extracted" and "extractions" count as one word, and so do a few
  // that a note says differently from a person.
  var SAME_WORD = { stitch: 'sutur', tablet: 'medic', numb: 'sensat', alter: 'sensat', inject: 'anaesthet', xra: 'radiograph', felt: 'feel', palpat: 'feel', troubl: 'difficult', written: 'writ', wrote: 'writ' };
  function wordKey(w) {
    if (/^\d+$/.test(w)) return w;
    if (/^(?:supp|app|rep|comp|imp)l(?:y|ies|ied|ying)$/.test(w)) return w.replace(/(?:y|ies|ied|ying)$/, '');
    for (var s = w, i = 0; i < 2; i++) {
      s = s.replace(/(?:ations?|ness|ings?|ions?|ies|ied|ical|ics?|ines?|ers?|ed|es|ly|s|e|y)$/, function (m) { return s.length - m.length >= 3 ? '' : m; });
    }
    return SAME_WORD[s] || s;
  }
  // What a dentist writes and nobody says out loud: "XLA" is "take it out under local
  // anaesthetic", and "500mg TDS 5/7" is "five hundred milligrams, three times a day, for
  // five days". Only as it is written, so that "opt" stays a word.
  var SHORT_FOR = { XLA: 'extraction under local anaesthetic', LA: 'local anaesthetic', GA: 'general anaesthetic', IV: 'intravenous', RCT: 'root canal treatment', RSD: 'root surface debridement',
    OH: 'oral hygiene', OHI: 'oral hygiene', MH: 'medical history', PMH: 'medical history', BP: 'blood pressure', NKDA: 'no known drug allergies', BOP: 'bleeding on probing', TTP: 'tender to percussion',
    OPT: 'x-ray', OPG: 'x-ray', CBCT: 'scan', Tx: 'treatment', Hx: 'history', 'R/V': 'review', OD: 'once a day', BD: '2 times a day', TDS: '3 times a day', QDS: '4 times a day' };
  var UNIT = { mg: 'milligrams', mcg: 'micrograms', ml: 'millilitres', mm: 'millimetres', cm: 'centimetres', hr: 'hours', hrs: 'hours', min: 'minutes', mins: 'minutes', wk: 'weeks', wks: 'weeks', mth: 'months', mths: 'months', yr: 'years', yrs: 'years' };
  var OUT_OF = { 7: ' days', 52: ' weeks', 12: ' months' };
  function inFull(text) {
    return String(text == null ? '' : text)
      .replace(/(\d) ?(mg|mcg|ml|mm|cm|hrs?|mins?|wks?|mths?|yrs?)\b/gi, function (m, n, unit) { return n + ' ' + UNIT[unit.toLowerCase()]; })
      .replace(/(^|[^\d\/.])(\d{1,2})\/(7|52|12)(?![\d\/])/g, function (m, before, n, of) { return before + n + OUT_OF[of]; })
      .replace(/\btwice\b/gi, '2 times').replace(/\bx ?(?=\d)|\u00d7/gi, ' ')
      .replace(/\b([UL])([RL]) ?(?=[1-8]\b)/g, function (m, jaw, side) { return (jaw === 'U' ? 'upper ' : 'lower ') + (side === 'R' ? 'right ' : 'left '); })
      .replace(/\b(?:XLA|LA|GA|IV|RCT|RSD|OHI?|P?MH|BP|NKDA|BOP|TTP|OPT|OPG|CBCT|[TH]x|R\/V|OD|BD|[TQ]DS)\b/g, function (w) { return SHORT_FOR[w]; });
  }
  function meaningOf(text) {
    var seen = {}, out = [];
    figures(normText(inFull(text).replace(/(\d),(?=\d{3}(?!\d))/g, '$1')).replace(/\bx ray(s?)\b/g, 'xray$1').split(' ').filter(Boolean)).forEach(function (w) {
      if (EMPTY_WORDS[w] || (w.length < 3 && !/^\d+$/.test(w))) return;
      var k = wordKey(w);
      if (!seen[k]) { seen[k] = true; out.push(k); }
    });
    return out;
  }

  // "No swelling" and "swelling" have the same words.
  var NO = /\b(?:no|not|none|never|nothing|nobody|nor|neither|without|nil|denie[sd]|unable|cannot|cant|dont|doesnt|didnt|isnt|arent|wasnt|werent|hasnt|havent|hadnt|wont|wouldnt|couldnt|shouldnt)\b/;
  function saysNo(text) { return NO.test(normText(inFull(text))); }

  // Everything a note says, in every box and every row.
  function wordsIn(note) {
    var out = [];
    (function walk(v, k) {
      if (v === null || v === undefined || /^(?:quotes|source|sources|named|gaps|questions|notSaid|actions|speakers|speakerConfidence|notApplicable|checklist|checklistDraft|sedationDraft)$/.test(k)) return;
      if (Array.isArray(v)) { v.forEach(function (x) { walk(x, k); }); return; }
      if (typeof v === 'object') { Object.keys(v).forEach(function (kk) { walk(v[kk], kk); }); return; }
      if (typeof v !== 'boolean') out.push(String(v));
    })(note, '');
    return meaningOf(out.join(' . '));
  }

  // Medicines, by name or by how such names end.
  var MEDICINES = 'aspirin|co codamol|co dydramol|co amoxiclav|tramadol|morphine|insulin|chlorhexidine|benzydamine|adrenaline|epinephrine|felypressin|tranexamic acid|methotrexate|lithium|digoxin|carbamazepine|gabapentin|pregabalin|phenytoin|salbutamol|glyceryl trinitrate|' +
    '[a-z]{2,}(?:cillin|mycin|cycline|oxacin|azole|azepam|zolam|caine|profen|fenac|coxib|codeine|cetamol|statin|farin|parin|xaban|gatran|grel|grelor|pril|sartan|olol|dipine|semide|thiazide|formin|gliptin|gliflozin|glutide|oxetine|traline|alopram|triptyline|[iz]apine|dronate|dronic acid|umab|solone|methasone|thyroxine|clovir)';
  var A_MEDICINE = new RegExp('\\b(?:' + MEDICINES + ')\\b');

  /* What is worth a look before the rest: a figure, an instruction or a warning, a
     medicine, a symptom, a finding, who is with them, how serious it is. Only the order
     turns on it. Nothing is ever hidden without saying how many there are. */
  var LOOK_WORDS = new RegExp('\\b(?:\\d+|must|have to|needs? to|should(?:nt)?|cant|cannot|dont|do not|shouldnt|never|avoid|stop|without|only|nothing to|no more|' +
    '(?:come|came|coming) back|ring|phone|call|hospital|a e|urgent\\w*|emergency|' +
    'hours|days|weeks|months|years|(?:an?|each|every|next|last|the same|rest of the) (?:hour|day|week|month|year)|overnight|tonight|tomorrow|' +
    'allerg\\w*|tablets?|medic\\w*|antibiotics?|painkillers?|sedat\\w*|an?esthet\\w*|anaesthet\\w*|injection|cannula|drug|' + MEDICINES + '|' +
    'numb\\w*|nerve|feeling|tingl\\w*|bleed\\w*|blood|infect\\w*|swell\\w*|swollen|swallow\\w*|breath\\w*|pain\\w*|sore\\w*|ach(?:e|es|ing)|hurts?|ulcer\\w*|lump|fractur\\w*|crack\\w*|sinus|socket|risks?|scar\\w*|taste|' +
    'x rays?|xrays?|scan|bone|roots?|plaque|pockets?|decay|reced\\w*|loose|' +
    'suitable|straightforward|difficult|worr\\w*|serious|cancer|biopsy|sample|refer\\w*|' +
    'self conscious|nervous|anxious|scared|frighten\\w*|terrified|embarrass\\w*|afraid|phobi\\w*|' +
    'daughter|son|wife|husband|partner|mum|mother|dad|father|sister|brother|carer|friend|' +
    'heart|stroke|pregnan\\w*|diabet\\w*|asthma|epilep\\w*|liver|kidneys?|smok\\w*|vap\\w*|alcohol|drink\\w*|pints?|units)\\b', 'g');
  var ABOUT_TALKING = /\bi (?:need|have|want|ve got) to (?:\w+ )?(?:tell|talk|ask|say|go|find|know|look)\b|\bgive me\b|\blet me (?:have a )?(?:look|see|find)\b/;

  var LEFTOUT_ENOUGH = 0.6;    // of a sentence's own words, somewhere in the note

  /* `turns` is the recording in order, each turn with its text. What comes back is the
     sentences the note does not seem to hold, each with its turn, its place in the
     recording (`n`) and how much in it is worth a look (`look`, 0 for chat). */
  function leftOutOf(note, turns) {
    var held = {}, often = {}, all = [];
    wordsIn(note).forEach(function (w) { held[w] = true; });
    turns.forEach(function (t) {
      sentencesOf(t.text).forEach(function (text) {
        var own = meaningOf(text);
        own.forEach(function (w) { often[w] = (often[w] || 0) + 1; });
        all.push({ n: all.length, text: text, turn: t, own: own });
      });
    });
    return all.filter(function (x) {
      if (!x.own.length || normText(x.text).split(' ').length < 3) return false;
      // Scores being called out are in the grid.
      if (note.bpe && /^(?:upper|lower) (?:right|left|anterior|front|middle) (?:is )?(?:a )?(?:zero|nought|one|two|three|four|[0-4]|x|star| )+$/.test(normText(x.text))) return false;
      // A word said once carries more than one said all through: "bleeding gums become
      // receding gums" is not in a note that says only that the gums bleed.
      var of = 0, found = 0;
      x.own.forEach(function (w) { var k = 1 / often[w]; of += k; if (held[w]) found += k; });
      x.lost = of - found;
      // A medicine has to be there whole: how much, how often and for how long. "500 mg three
      // times a day" holds most of "... for five days", and not the part that was lost.
      if (A_MEDICINE.test(normText(x.text)) && x.own.some(function (w) { return /^\d+$/.test(w) && !held[w]; })) return true;
      return found / of < LEFTOUT_ENOUGH;
    }).map(function (x) {
      var n = figures(normText(x.text).split(' ')).join(' ');
      x.look = ABOUT_TALKING.test(n) ? 0 : (n.match(LOOK_WORDS) || []).length;
      return x;
    });
  }
  // </words>

export { normText, sentencesOf, figures, meaningOf, wordKey, wordsIn, leftOutOf, saysNo, MEDICINES };

import { teethIn } from './_teeth.mjs';

/* ---------- from here on, the server only ---------- */

// Words a note uses to tell who said a thing. Nobody has to have said them.
export const TELLING = new Set(meaningOf('patient clinician dentist nurse advised advice explained asked confirmed noted reported stated discussed described mentioned ' +
  'accompanying companion person instructed instructions recorded reassured denied denies warned wishes prefers expected likely unlikely currently previously ' +
  'approximately required escort relative appointment attend attended aware requested history'));

/* ---- one fact, one box (2 January 2027) ----
   The instructions have asked for that since 1 January and the drafts went on writing the
   x-ray finding under "proposed" as well, and the audition under "reason" as well. So the
   plain cases are settled here. A sentence goes from one of the three boxes that sum things
   up when one sentence in the box it belongs in has every word of it. Nothing is reworded,
   no box is emptied, a list is left alone, and a sentence with one word more than its
   double stays: a repeat is a nuisance, and a fact lost is not. */
const BELONGS = {
  reasonForAttendance: ['radiographicFindings', 'examination', 'medicalHistory', 'patientFactors'],
  proposed: ['radiographicFindings', 'examination', 'patientFactors'],
  decision: ['nextStep']
};
const IMPLIED = { radiographicFindings: 'x-ray radiograph shows seen', examination: 'on examination seen found' };
// What a draft puts round a fact it has given already: "... which is the main risk factor".
const AROUND = new Set(meaningOf('main key risk factor level concern issue point reason due'));
const same = (w, has) => has.has(w) || (w.length >= 6 && [...has].some((h) => h.length >= 6 && (h.startsWith(w) || w.startsWith(h))));   // clarinet, clarinettist

function isIn(piece, home, key) {
  const own = meaningOf(piece).filter((w) => !TELLING.has(w) && !AROUND.has(w));
  if (own.length < 3) return false;
  return sentencesOf(home).some((s) => {
    const has = new Set(meaningOf(`${s} ${IMPLIED[key] || ''}`));
    return saysNo(piece) === saysNo(s) && own.every((w) => same(w, has));
  });
}

/* What is left of a line, written as it should be: what now begins a sentence has its
   capital, and what now ends one its full stop. Until 2 January 2027 a check had "...
   wisdom teeth. main concern was". */
function rejoined(pieces, kept) {
  const out = [];
  let last = -1;
  pieces.forEach((p, i) => {
    if (!kept[i]) return;
    const ended = pieces.slice(Math.max(0, last), i).some((x) => /[.!?]$/.test(x));
    if (out.length && ended) out[out.length - 1] = out[out.length - 1].replace(/;$/, '.');
    const begins = !out.length || /[.!?]["'\u201d)]?$/.test(out[out.length - 1]);
    out.push(begins ? p.charAt(0).toUpperCase() + p.slice(1) : p);
    last = i;
  });
  return out.join(' ').trim().replace(/;$/, '.');
}

/* Takes out of one box every sentence that `gone` says should go, and the quotes that were
   kept for it. A numbered list is left alone, since taking one out would number it wrong,
   and so is one with bullets unless `bullets`. Returns what went, and leaves a box that it
   would have emptied as it was unless `empty`. */
function takeOut(note, key, gone, { bullets = false, empty = false } = {}) {
  const was = note[key];
  if (typeof was !== 'string' || !was.trim() || /^\s*\d{1,2}[.)]\s|\(\d\)/m.test(was) || (!bullets && /^\s*[-\u2022*]\s/m.test(was))) return [];
  const dropped = [];
  const lines = was.split('\n').map((line) => {
    // Sentences, and the halves of one that is two facts with a semicolon between.
    const pieces = line.replace(/([.!?;])\s+(?=["'(\u201cA-Za-z0-9\u00a3])/g, '$1\u0001').split('\u0001');
    const kept = pieces.map((p) => {
      const go = gone(p);
      if (go) dropped.push(p);
      return !go;
    });
    return kept.every(Boolean) ? line : rejoined(pieces, kept);
  }).filter((line, i, all) => line.trim() || all.length === 1);
  const now = lines.join('\n').trim(), left = /[A-Za-z]/.test(now);
  if (!dropped.length || (!left && !empty)) return [];
  note[key] = left ? now : null;
  const list = note.sources && note.sources[key];
  if (Array.isArray(list)) {
    note.sources[key] = list.filter((e) => {
      const start = normText(e && e.start);
      return !start || !dropped.some((p) => normText(p).startsWith(start) || start.startsWith(normText(p)));
    });
  }
  return dropped;
}

export function withoutRepeats(note) {
  for (const [from, homes] of Object.entries(BELONGS)) {
    takeOut(note, from, (p) => homes.some((key) => typeof note[key] === 'string' && isIn(p, note[key], key)));
  }
  return note;
}

/* ---- what to do if, and a risk that was explained (2 January 2027) ----
   "If it won't stop bleeding, ring us" says what to do. On the first real recording it was
   under the risks as well, and so in the consent text, as a risk the patient had been told
   of. It goes from the risks where the instruction is in the note and nobody spoke of it
   in any other way. `said` is the turns, as text. True if that left no risks at all. */
const GET_HELP = /\b(?:ring|call|phone|contact|come (?:back|in|straight|to)|get in touch|let (?:us|me) know|hospital|a e|111|999)\b/;
const IF = /^(?:(?:and|but|so|also|then|now|right|ok|okay|well) )*if\b|\bif (?:you|your|youre|youve|it|its|there|theres|that|the|any|anything|things)\b/;
export function risksExplained(note, said) {
  const told = ['informationGiven', 'nextStep'].flatMap((k) => sentencesOf(typeof note[k] === 'string' ? note[k] : ''))
    .filter((s) => GET_HELP.test(normText(s))).map((s) => new Set(meaningOf(s)));
  if (!told.length || !note.risks) return false;
  const spoken = said.flatMap((t) => sentencesOf(t)).map((s) => ({ words: normText(s), has: new Set(meaningOf(s)) }));
  takeOut(note, 'risks', (piece) => {
    const own = meaningOf(piece).filter((w) => !TELLING.has(w) && !AROUND.has(w));
    if (!own.length || !told.some((has) => own.every((w) => same(w, has)))) return false;
    const where = spoken.filter((s) => own.every((w) => same(w, s.has)));
    return where.length > 0 && where.every((s) => IF.test(s.words));
  }, { bullets: true, empty: true });
  return note.risks === null;
}

/* "Leave it" is not "leave it and keep an eye on it", which is an arrangement and something
   else to have offered. The same recording had "leave tooth and monitor" as an option.
   Where nobody spoke of watching it, the two words go. */
const WATCHING = /\bmonitor|\bkeep(?:ing)? (?:a |an )?(?:\w+ )?(?:eye|watch|check)|\bwatch|\breview|\bcheck|\bsee how|\blook at it|\bobserv/;
const AND_MONITOR = /\s*(?:,|;|&|\/|\+|\band\b)\s*(?:to )?monitor(?:ing)?(?: (?:it|tooth|the tooth|only))?(?=\s*(?:[.,;:)\u2013\u2014-]|$))/gi;
export function noUnsaidWatching(note, said) {
  if (WATCHING.test(normText(said.join(' . ')))) return note;
  const cut = (o, k) => { if (o && typeof o[k] === 'string') o[k] = o[k].replace(AND_MONITOR, ''); };
  for (const k of ['proposed', 'alternatives', 'decision', 'nextStep']) {
    cut(note, k);
    for (const e of (note.sources && note.sources[k]) || []) cut(e, 'start');
  }
  for (const r of note.optionsOffered || []) { cut(r, 'option'); cut(r, 'notes'); }
  for (const r of note.planItems || []) { cut(r, 'treatment'); cut(r, 'notes'); }
  return note;
}

/* Lines under "Check before you paste" that are not worth the reading (2 January 2027):
   that nothing was dictated, where nobody pressed Dictate; that the recording was paused,
   where it was not; and one that says no more than another already does. What is left is
   in the order it came. `teeth` is the ones the note has: that "both lower wisdom teeth"
   were not each said on their own is not missing either. */
export function tidyGaps(gaps, { dictated = false, paused = false, teeth = [] } = {}) {
  const list = gaps.filter((g) => {
    const t = normText(g);
    // Unless it is that treatment was not said to have been done, which is worth knowing.
    if (!dictated && /\bdictat/.test(t) && !/\b(?:carried out|completed|done|given|confirm\w*)\b/.test(t)) return false;
    if (!paused && /\brecording(?: was)? paused\b/.test(t)) return false;
    const named = teethIn(g).map((x) => x.tooth);
    if (named.length && named.every((x) => teeth.includes(x)) && /\b(?:infer\w*|individual\w*|separate\w*|by number|notation|entered as)\b/.test(t)) return false;
    return true;
  });
  const own = list.map((g) => meaningOf(g).filter((w) => !TELLING.has(w)));
  return list.filter((g, i) => own[i].length < 2 || !own.some((o, j) => j !== i && own[i].every((w) => o.includes(w)) && (o.length > own[i].length || j < i)));
}
