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
   'want wanted wants was wasnt way we well went were werent weve what whatever whats when where whether which while who whole whos why will with without wont word would wouldnt yeah yep yes yet you youd youll your youre yours youve ' +
   // Filler that was asked about as if it mattered. "Number" was read as "numb" (2 January 2027).
   'real taking ways number numbers').split(' ')
    .forEach(function (w) { EMPTY_WORDS[w] = true; });

  // "Extraction", "extracted" and "extractions" count as one word, and so do a few
  // that a note says differently from a person.
  var SAME_WORD = { stitch: 'sutur', tablet: 'medic', numb: 'sensat', alter: 'sensat', inject: 'anaesthet', xra: 'radiograph', felt: 'feel', palpat: 'feel', troubl: 'difficult', written: 'writ', wrote: 'writ',
    swollen: 'swell', bled: 'ble', scarr: 'scar', dizzi: 'dizz', drowsi: 'drow', unsteadi: 'unstead', sick: 'nausea', nauseou: 'nausea', break: 'fractur', broken: 'fractur', brok: 'fractur' };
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
  // `all` keeps a word each time it comes, which is what an order is read from.
  function meaningOf(text, all) {
    var seen = {}, out = [];
    // A batch number is said "B, four five two one" and written B4521.
    figures(normText(inFull(text).replace(/(\d),(?=\d{3}(?!\d))/g, '$1')).replace(/\bx ray(s?)\b/g, 'xray$1').replace(/\b([a-z]{1,2})(\d{3,})\b/g, '$1 $2').split(' ').filter(Boolean)).forEach(function (w) {
      if (EMPTY_WORDS[w] || (w.length < 3 && !/^\d+$/.test(w))) return;
      var k = wordKey(w);
      if (all || !seen[k]) { seen[k] = true; out.push(k); }
    });
    return out;
  }

  // "No swelling" and "swelling" have the same words.
  var NO = /\b(?:no|not|none|never|nothing|nobody|nor|neither|without|nil|denie[sd]|unable|cannot|cant|dont|doesnt|didnt|isnt|arent|wasnt|werent|hasnt|havent|hadnt|wont|wouldnt|couldnt|shouldnt)\b/;
  function saysNo(text) { return NO.test(normText(inFull(text))); }

  // What a box says by being the box it is: nobody writes "the radiograph shows" under
  // Radiographic findings, or "batch number" in the batch column.
  var SAID_BY_BOX = { radiographicFindings: 'x-ray radiograph shows', batch: 'batch', lot: 'lot', examination: 'examination', costs: 'cost price', laLog: 'local anaesthetic' };

  // Everything a note says, in every box and every row.
  function wordsIn(note) {
    var out = [];
    (function walk(v, k) {
      if (v === null || v === undefined || /^(?:quotes|source|sources|named|gaps|questions|notSaid|actions|speakers|speakerConfidence|notApplicable|checklist|checklistDraft|sedationDraft)$/.test(k)) return;
      if (SAID_BY_BOX.hasOwnProperty(k) && String(v).trim()) out.push(SAID_BY_BOX[k]);
      if (Array.isArray(v)) { v.forEach(function (x) { walk(x, ''); }); return; }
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
  var LOOK_WORDS = new RegExp('\\b(?:\\d+|must|ha(?:ve|s) to|needs? to|should(?:nt)?|cant|cannot|dont|do not|shouldnt|never|avoid|stop|without|only|nothing to|no more|' +
    '(?:come|came|coming) back|ring|phone|call|hospital|a e|urgent\\w*|emergency|' +
    'hours|days|weeks|months|years|(?:an?|each|every|next|last|the same|rest of the) (?:hour|day|week|month|year)|overnight|tonight|tomorrow|' +
    'allerg\\w*|tablets?|medic\\w*|antibiotics?|painkillers?|sedat\\w*|an?esthet\\w*|anaesthet\\w*|injection|cannula|drug|' + MEDICINES + '|' +
    'numb\\w*|nerve|feeling|tingl\\w*|bleed\\w*|blood|infect\\w*|swell\\w*|swollen|swallow\\w*|breath\\w*|pain\\w*|sore\\w*|ach(?:e|es|ing)|hurts?|ulcer\\w*|lump|fractur\\w*|crack\\w*|sinus|socket|risks?|scar\\w*|taste|' +
    'unstead\\w*|dizz\\w*|drows\\w*|sleepy|groggy|faint\\w*|sick\\w*|nause\\w*|vomit\\w*|bruis\\w*|stiff\\w*|fever|temperature|rash|' +
    'x rays?|xrays?|scan|bone|roots?|plaque|pockets?|decay|reced\\w*|loose|' +
    'suitable|straightforward|difficult|worr\\w*|serious|cancer|biopsy|sample|refer\\w*|' +
    'self conscious|nervous|anxious|scared|frighten\\w*|terrified|embarrass\\w*|afraid|phobi\\w*|' +
    'daughter|son|wife|husband|partner|mum|mother|dad|father|sister|brother|carer|friend|' +
    'heart|stroke|pregnan\\w*|diabet\\w*|asthma|epilep\\w*|liver|kidneys?|smok\\w*|vap\\w*|alcohol|drink\\w*|pints?|units)\\b', 'g');
  // What can go wrong, or how they will feel. One of these that is nowhere in the note is
  // worth a look by itself: "you'll be unsteady afterwards, so somebody must take you home" was
  // as good as in a note that had only the second half.
  var AFTER_EFFECT = /^(?:unsteady|dizzy|dizziness|drowsy|drowsiness|sleepy|groggy|faint|sick|sickness|nausea|vomit|vomiting|bruise|bruised|bruising|swollen|swelling|numb|numbness|tingling|bleed|bleeding|bled|infected|infection|sore|soreness|stiff|stiffness|fracture|fractured|break|sinus|fever|temperature|rash|scar|scarring|taste)$/;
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
    // "Any new tablets?" is in "I'm on warfarin now". After a yes or a no it is not: then the
    // question holds the fact. `clinician` on a turn is who asked, where that is known. "Any bad
    // taste?" with nothing of it in the note is listed all the same, and not "Is it still
    // sore?", which "it aches at night" answers.
    function answered(x) {
      if (!x.turn.clinician || !/\?["'\u201d)]*$/.test(x.text)) return false;
      var i = turns.indexOf(x.turn) + 1;
      if (i >= turns.length || turns[i].clinician || /^(?:no|nope|nah|none|not|never|nothing|yes|yeah|yep|yup|i do|i dont|i have|i havent)\b/.test(normText(turns[i].text))) return false;
      return meaningOf(turns[i].text).some(function (w) { return x.own.indexOf(w) === -1; });
    }
    return all.filter(function (x) {
      var effect = normText(x.text).split(' ').some(function (w) { return AFTER_EFFECT.test(w) && !held[wordKey(w)]; });
      if (!x.own.length || normText(x.text).split(' ').length < 3 || (answered(x) && (!effect || / sore /.test(' ' + normText(x.text) + ' ')))) return false;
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
      return effect || found / of < LEFTOUT_ENOUGH;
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
   plain cases are settled here. A sentence goes from one of the boxes that sum things up
   when one sentence in the box it belongs in has every word of it. Nothing is reworded,
   no box is emptied, a list is left alone, and a sentence with one word more than its
   double stays: a repeat is a nuisance, and a fact lost is not. */
const BELONGS = {
  reasonForAttendance: ['radiographicFindings', 'examination', 'medicalHistory', 'patientFactors'],
  proposed: ['radiographicFindings', 'examination', 'patientFactors'],
  decision: ['nextStep'],
  // Being told when to come back is the next step, and "it came out in one piece" is the
  // treatment: a check on 2 January 2027 had both of them twice. The second made-up
  // recording had its one x-ray finding in three places.
  informationGiven: ['treatmentToday', 'nextStep'],
  examination: ['radiographicFindings']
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

/* ---- what was seen, and what it is called (2 January 2027) ----
   "Examination. Fractured palatal cusp, deep caries, tender to percussion" came back with
   Examination findings empty and all of it in the diagnosis list, and in the next draft of
   the same words with all of it in both. Tenderness is a finding: it belongs in the
   examination, and a record whose examination is blank reads as if nobody looked.

   So where the examination is empty and the diagnosis list has a finding of that kind, the
   rows go into the examination as they were dictated. Then the findings leave the list,
   which keeps what the trouble is called. Nothing leaves it that is not in the examination
   or the x-ray findings. Where there was a dictation only its own rows count, because the
   page marks the examination as dictated. */
const SIGN = /\b(?:tender\w*|percussion|palpation|TTP|mobil(?:e|ity)|radiolucen\w*|radiopac\w*|(?:un|non-?|not )?responsive|(?:no )?response to)\b/i;
const piecesOf = (v) => String(v || '').split(/\s*[;,]\s*(?![^()]*\))/).map((x) => x.trim()).filter(Boolean);
export function findingsApart(note, hadDictation) {
  const rows = Array.isArray(note.diagnoses) ? note.diagnoses : [];
  const mine = rows.filter((r) => r && typeof r.diagnosis === 'string' && (!hadDictation || r.source === 'dictated'));
  const text = (k) => (typeof note[k] === 'string' ? note[k].trim() : '');
  if (!text('examination')) {
    const seen = mine.filter((r) => piecesOf(r.diagnosis).some((p) => SIGN.test(p) && !isHeld(p, [text('radiographicFindings')])));
    if (seen.length) {
      const lines = seen.map((r) => `${r.tooth ? `${r.tooth}: ` : ''}${r.diagnosis.trim().replace(/[.;,\s]+$/, '')}.`);
      note.examination = lines.join('\n');
      if (note.sources && typeof note.sources === 'object') {
        note.sources.examination = seen.map((r, i) => ({ start: lines[i].split(/\s+/).slice(0, 8).join(' '), quotes: Array.isArray(r.quotes) ? r.quotes.slice(0, 3) : [] }));
      }
    }
  }
  const homes = [text('examination'), text('radiographicFindings')];
  for (const r of mine) {
    const all = piecesOf(r.diagnosis), kept = all.filter((p) => !(SIGN.test(p) && isHeld(p, homes)));
    if (kept.length === all.length) continue;
    if (kept.length) r.diagnosis = kept.join('; ');
    else if (!r.notes || isHeld(r.notes, homes)) r.gone = true;
  }
  if (rows.some((r) => r && r.gone)) note.diagnoses = rows.filter((r) => !(r && r.gone));
  return note;
}
// Every word of it that counts, somewhere in these boxes.
function isHeld(piece, homes) {
  const has = new Set(homes.flatMap((h) => meaningOf(h))), own = meaningOf(piece);
  return own.length > 0 && own.every((w) => same(w, has));
}

/* The local anaesthetic has a table of its own, to the millilitre and the batch number. The
   treatment box had it as well, in both drafts of the second made-up recording. It goes from
   there where one row of the table has every word of it. */
const ABOUT_LA = new Set(meaningOf('local anaesthetic injection cartridge batch lot'));
export function anaestheticOnce(note) {
  const rows = (Array.isArray(note.laLog) ? note.laLog : []).map((r) => new Set(meaningOf(['agent', 'strength', 'amount', 'technique', 'site', 'batch', 'notes'].map((k) => (r && r[k]) || '').join(' . '))));
  if (rows.length) {
    takeOut(note, 'treatmentToday', (p) => {
      const own = meaningOf(p).filter((w) => !TELLING.has(w) && !ABOUT_LA.has(w));
      return (own.length >= 3 || /^\W*(?:batch|lot)\b/i.test(p)) && own.length > 0 && rows.some((has) => own.every((w) => has.has(w)));
    });
  }
  return note;
}

/* ---- that something was not said is a gap (2 January 2027) ----
   "No treatment not discussed." and "No mention of leaving the tooth." were the last words
   under Alternatives, and so in the consent text that the patient signs. They are about the
   appointment and not part of it, so they go to the list above the note. Only from the boxes
   about the conversation, and only a sentence that says nothing else: "On warfarin, dose not
   mentioned" has the warfarin in it. `said` is the turns as text: if anybody did say that they
   had not discussed it, it stays. */
const THE_TALK = ['proposed', 'alternatives', 'risks', 'benefits', 'costs', 'informationGiven', 'decision', 'nextStep'];
const NOT_TALKED_OF = /^\s*(?:no (?:mention|discussion) (?:was made )?of\b[^.;,:()\u2013\u2014]*|(?![^.;]*\b(?:clinician|patient|pt|dentist|nurse)\b)[^.;,:()\u2013\u2014]*\b(?:not|never) (?:specifically |explicitly )?(?:discussed|mentioned|stated|documented))(?: (?:at|in|during|on) [^.;,:()\u2013\u2014]*)?\s*[.;]?\s*$/i;
const SAID_NOT_TALKED_OF = /\b(?:not|never|havent|hasnt|hadnt|didnt) (?:[a-z]+ ){0,2}(?:discuss|mention|talk|rais|spoken)/;
export const LEFT_ALONE = /\bno treatment\b|\b(?:leav(?:e|ing)|do(?:ing)? nothing)\b/i;
export function absencesApart(note, said) {
  if (SAID_NOT_TALKED_OF.test(normText(said.join(' . ')))) return note;
  for (const key of THE_TALK) {
    for (const p of takeOut(note, key, (x) => NOT_TALKED_OF.test(x), { empty: true })) {
      note.gaps.push(LEFT_ALONE.test(p) ? 'Leaving it alone was not mentioned as an option.' : p.trim().replace(/;$/, '.'));
    }
  }
  return note;
}

/* ---- a name nobody said (2 January 2027) ----
   The page has pointed at these since 1 January (NAMES, in ai-notes/index.html) and the drafts
   went on having them. "Recurrent infections (pericoronitis implied by pt's account)", for a
   tooth whose infections were all anybody spoke of. "Bleeding on probing", for gums that bled
   when they were touched. "Surgical extraction", in the letter from the first real recording,
   for "take it out". A diagnosis, the result of a test and the kind of operation are the
   dentist's to give, and a record that has one he never gave is wrong however likely it is.

   So where nobody said the name and somebody said the plain word for it, the plain word goes
   in. Where nobody said that either, nothing is touched and the page still points at it. A
   name in an aside goes with the aside: "(pericoronitis)", "(pericoronitis implied by ...)".
   Only ever for the name's sake. "No allergies (implied)" keeps its doubt, since without it
   the note would be surer than the appointment was.

   `said` is what counts as having said the name, and must be the same as on the page:
   tests/page.mjs holds the two together. `needs` is the plain word. */
export const TERMS = [
  // "Each flare-up is a course of antibiotics" is flare-ups, and "it keeps getting infected" an infection.
  { name: /\bperi[- ]?coronitis\b/gi, said: /\bperi ?coronitis\b/, needs: /\binfect|\bflar/, plain: (words, before) => {
    const again = /\b(?:recurrent|repeated|multiple|(?:episodes?|bouts?) of) $/i.test(before);
    return /\bflar/.test(words) && (again || !/\binfect/.test(words)) ? (again ? 'flare-ups' : 'flare-up') : 'infection';
  } },
  { name: /\b[Bb]leeding on probing\b|\bBOP\b(?![ :=]*\d)/g, said: /\bprob(?:e|es|ed|ing)\b/, needs: /\bbl(?:eed|ed\b|ood)/, plain: () => 'bleeding' },
  { name: /(?<!\bnon[- ])\bsurgical(?:ly)? (?=(?:XLA|extract|remov)\w*)/gi, needs: /./, plain: () => '',
    said: /\bsurg|\boperat|\bflap|\bdrill|\bburs?\b|\bsection|\bdivid|\bincis|\bbone\b|\bosteot|\bcoronectom|\b(?:cut|open|lift|raise|peel)[a-z]* (?:[a-z]+ ){0,6}gums?\b/ },
  { name: /\b(?:urgent )?(?:(?:two|2)[- ]week[- ](?:wait|rule)|2WW)\b(?: (referral|pathway)\b)?/gi, needs: /\burgent/, plain: (words, before, m, what) => `urgent ${what || 'referral'}`,
    said: /\b(?:two|2) week (?:wait|rule|referral|pathway)\b|\b2ww\b/ }
];
// A condition by how its name ends, which is enough to know that an aside is a diagnosis.
const A_CONDITION = /\b[a-z]{4,}(?:itis|osis|oma|algia|plakia)\b/g;
const WORKED_OUT = /\b(?:implied|inferred|presum(?:ed|ably)|suggest(?:s|ed|ing|ive)|probabl[ey]|possibl[ey]|likely|consistent with)\b/i;
const ONLY_A_NAME = /^(?:i ?e |ie |recurrent |repeated |acute |chronic |mild |probable |possible |likely |query )*$/;
// "Implied by pt's account": what such a thing is worked out from, and no fact of its own.
const GROUNDS = /^(?:(?:by|from|with|on|of|the|to|this|is|as|in|and|pts?|patients?|s|account|history|description|symptoms?|described|clinicians?|words?|said|reported|presentation|given|clinically|only|not|stated|named|confirmed) )*$/;

// Is this aside there for a name that nobody said, and for nothing else? "Likely cellulitis,
// spreading to the eye" is two things, and only the first of them goes.
function asideForAName(inside, words) {
  const n = normText(inside);
  const term = TERMS.slice(0, 1).find((x) => inside.search(x.name) !== -1 && !x.said.test(words));
  const others = (n.match(A_CONDITION) || []).filter((w) => !words.replace(/ /g, '').includes(w));   // "peri coronitis" is the word too
  if (!term && !others.length) return false;
  // Words quoted from the recording are grounds, whatever is in them.
  const plain = normText(inside.replace(/(^|\s)['"\u2018\u201c][^]*$/, '$1')).replace(/\bperi coronitis\b/g, '');
  const rest = others.concat('pericoronitis').reduce((t, w) => t.split(w).join(''), plain).replace(/ +/g, ' ').trim();
  return ONLY_A_NAME.test(rest ? `${rest} ` : '') ||
    (WORKED_OUT.test(inside) && GROUNDS.test(`${rest.replace(new RegExp(WORKED_OUT.source, 'gi'), ' ').replace(/ +/g, ' ').trim()} `.replace(/^ $/, '')));
}
function asideAsSaid(whole, inside, words, close) {
  const parts = /(?:^|\s)['"\u2018\u201c]/.test(inside) ? [inside] : inside.split(/\s*[,;]\s*/);
  const kept = parts.filter((x) => !asideForAName(x, words));
  return kept.length === parts.length ? whole : kept.length ? ` (${kept.join(', ')}${close}` : '';
}
const capital = (w) => w.charAt(0).toUpperCase() + w.slice(1);

// One stretch of text as it should read. `part` is the first few words of a sentence, as the
// quotes are kept under, which can stop in the middle of an aside.
function inWordsSaid(text, words, part) {
  let t = text.replace(/ ?\(([^()]*)\)/g, (m, inside) => asideAsSaid(m, inside, words, ')'))
    .replace(/(?:[,;]| [\u2013\u2014-]) ([^.,;()\u2013\u2014]*)(?=[.,;]|$)/g, (m, inside) => (WORKED_OUT.test(inside) && asideForAName(inside, words) ? '' : m));
  if (part) t = t.replace(/ ?\(([^()]*)$/, (m, inside) => asideAsSaid(m, inside, words, ''));
  for (const x of TERMS) {
    if (x.said.test(words) || !x.needs.test(words)) continue;
    const from = t;
    t = from.replace(x.name, (...a) => {
      const m = a[0], at = a.slice(1).find((v) => typeof v === 'number');
      const plain = x.plain(words, from.slice(0, at), ...a);
      // A capital where there was one, and for "BOP" and "2WW" where a sentence begins.
      const begins = /^[A-Z][a-z]/.test(m) || (/^[A-Z0-9]{2}/.test(m) && /(?:^|[.!?:]\s+|\n\s*(?:[-\u2022*]\s+)?)$/.test(from.slice(0, at)));
      return begins ? capital(plain) || '\u0001' : plain;
    }).replace(/\u0001(.)/g, (m, c) => c.toUpperCase());
  }
  return t;
}
export function onlyNamesSaid(o, sources) {
  const words = normText(sources.join(' . '));
  if (!words) return o;
  const put = (x, k, part) => { if (x && typeof x[k] === 'string') x[k] = inWordsSaid(x[k], words, part) || x[k]; };
  for (const k of Object.keys(o)) put(o, k);
  for (const list of ['diagnoses', 'planItems', 'optionsOffered', 'actions']) {
    for (const r of Array.isArray(o[list]) ? o[list] : []) for (const k of ['diagnosis', 'treatment', 'forWhat', 'option', 'notes', 'text']) put(r, k);
  }
  for (const list of Object.values((o.sources && typeof o.sources === 'object' && o.sources) || {})) for (const e of Array.isArray(list) ? list : []) put(e, 'start', true);
  return o;
}

// What is missing, and no examples of it: "No risks discussed, e.g. effect on abutment teeth"
// was a gap in a note that had the load on those teeth in it (2 January 2027).
export function withoutExamples(gap) {
  const EG = '(?:e\\.? ?g\\.?|for example|for instance|such as)(?=[\\s,:])';
  const t = String(gap).replace(new RegExp(`\\s*\\(${EG}[^()]*\\)`, 'gi'), '').replace(new RegExp(`\\s*[,;:\\u2013\\u2014-]+\\s*${EG}[^]*$`, 'i'), '').trim();
  return normText(t).split(' ').length < 2 || t === String(gap).trim() ? gap : t.replace(/[.,;:]*$/, '.');
}

/* Lines under "Check before you paste" that are not worth the reading (2 January 2027):
   that nothing was dictated, where nobody pressed Dictate; that the recording was paused,
   where it was not; and one that says no more than another already does. What is left is
   in the order it came. `teeth` is the ones the note has: that "both lower wisdom teeth"
   were not each said on their own is not missing either. */
export function tidyGaps(gaps, { dictated = false, paused = false, teeth = [], parts = 1 } = {}) {
  const list = gaps.map(withoutExamples).filter((g) => {
    const t = normText(g);
    // Unless it is that treatment was not said to have been done, which is worth knowing.
    if (!dictated && /\bdictat/.test(t) && !/\b(?:carried out|completed|done|given|confirm\w*)\b/.test(t)) return false;
    if (!paused && /\brecording(?: was)? paused\b/.test(t)) return false;
    // The page says above the list that it was drafted from two recordings, and what that means.
    if (parts > 1 && /\b(?:between|interval|time passed)\b/.test(t) && /\brecordings?\b/.test(t)) return false;
    const named = teethIn(g).map((x) => x.tooth);
    if (named.length && named.every((x) => teeth.includes(x)) && /\b(?:infer\w*|individual\w*|separate\w*|by number|notation|entered as)\b/.test(t)) return false;
    return true;
  });
  const own = list.map((g) => meaningOf(g).filter((w) => !TELLING.has(w)));
  return list.filter((g, i) => own[i].length < 2 || !own.some((o, j) => j !== i && own[i].every((w) => o.includes(w)) && (o.length > own[i].length || j < i)));
}
