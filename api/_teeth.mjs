// api/_teeth.mjs
//
// Which tooth was said: worked out here, by rule, and never by the AI model.
//
// On 1 January 2027 a model check came back with "the two lower wisdom teeth" written
// as 37 and 47. They are 38 and 48. Removing the wrong tooth is the one error in oral
// surgery that cannot be undone, and a model that turns words into numbers will now and
// then turn them into the wrong ones. So it no longer does the sum. It names a tooth
// the way it was said, this file gives the number, and any number in a draft that
// nothing in the recording supports is put in front of the dentist.
//
// FDI notation throughout: 1 upper right, 2 upper left, 3 lower left, 4 lower right;
// then 1 to 8 from the middle. Milk teeth are 5 to 8, then 1 to 5.

const JAW = { upper: 'u', top: 'u', lower: 'l', bottom: 'l' };
const QUADRANT = { ur: 1, ul: 2, ll: 3, lr: 4 };
// No "one": "the lower right one" is how people say "that tooth", and it names nothing.
// "Lower right 1" does.
const DIGIT = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const LETTER = { a: 1, b: 2, c: 3, d: 4, e: 5 };

// The names, longest first, so that "second molar" is never read as "molar".
const NAMES = [
  ['wisdom tooth', 8], ['wisdom teeth', 8], ['wisdoms?', 8], ['third molars?', 8], ['3rd molars?', 8],
  ['second molars?', 7], ['2nd molars?', 7], ['first molars?', 6], ['1st molars?', 6],
  ['second premolars?', 5], ['2nd premolars?', 5], ['first premolars?', 4], ['1st premolars?', 4],
  ['canines?', 3], ['eye ?tooth', 3], ['eye ?teeth', 3],
  ['lateral incisors?', 2], ['laterals?', 2], ['central incisors?', 1], ['centrals?', 1]
];
const NAME = NAMES.map(([n]) => n).join('|');
const nameToDigit = (w) => (NAMES.find(([n]) => new RegExp(`^(?:${n})$`).test(w)) || [])[1];

// "eight", "8", "eights": a tooth by number. Not when it counts something: "two weeks", or
// "Extraction of upper left six. Two sutures placed.", which was the 6 and the 2.
const COUNTED = '(?! ?(?:(?:(?:resorbable|absorbable|dissolving|dissolvable|vicryl|silk|interrupted|simple|small|more|further) ){0,2}(?:sutures?|stitch(?:es)?|cartridges?)|roots?|canals?|pieces?|(?:\\d+ )?(?:ml|mls|millilitres?)|percent|per cent|pounds?|pence|hundred|thousand|point|days?|weeks?|months?|years?|hours?|minutes?|mm|mils?|millimetres?|mg|milligrams?|visits?|times|out of|in (?:a|ten|\\d)|or \\w+ (?:days?|weeks?|months?|visits?)))';
const NUMBER = `(?:two|three|four|five|six|seven|eight|[1-8])(?:s|es)?\\b${COUNTED}`;
const SIDE_OF = '(?: hand)?(?: side)?';
const JAWS = '(upper|top|lower|bottom)';
const SIDES = '(left|right)';
const FILL = '(?: (?:the|your|his|her|that|this|a|back|front|tooth|number|baby|milk|deciduous|permanent|adult)){0,3}';

const clean = (v) => ` ${String(v == null ? '' : v).toLowerCase().replace(/[\u2018\u2019']/g, '').replace(/%/g, ' percent ').replace(/[^a-z0-9]+/g, ' ').trim()} `;
// The same, with a stop after "upper right, two": that is a BPE score being called, and
// a name for a tooth only to somebody looking for any trace of one.
const BREAK = ' stop ';
// And at the number of an item in a list: "(1) XLA of upper left first molar; (2) root canal"
// was read as the first molar and the 2, and the dentist was asked to check a tooth 22 that
// nobody had written (2 January 2027). "Upper left (6)" is a tooth.
const strict = (v) => clean(String(v == null ? '' : v).replace(/\b(left|right)( hand)?( side)?\s*[,.:;]/gi, `$1$2$3${BREAK}`)
  .replace(/(?<!\b(?:left|right) )\(\d\)|(^|\n|[;:.])\s*\d[.)](?=\s)/gi, `$1${BREAK}`));
const fdi = (q, n) => (q && n ? `${q}${n}` : null);
const quad = (jaw, side) => QUADRANT[JAW[jaw] + side[0]];
const digitOf = (w) => { const x = String(w).trim().replace(/(?:es|s)$/, (m) => (w === 'six' ? m : '')); return DIGIT[x] || (/^[1-8]$/.test(x) ? Number(x) : nameToDigit(String(w).trim())); };

/* Every tooth named in a stretch of words: [{ tooth: '38', said: 'lower left wisdom tooth' }].
   `loose` also takes one with a comma in the middle, for when the question is only
   whether there is any support at all for a number in a draft. */
export function teethIn(words, loose = false) {
  const t = loose ? clean(words) : strict(words), out = [];
  const add = (q, n, said) => { const f = fdi(q, n); if (f && !out.some((x) => x.tooth === f)) out.push({ tooth: f, said: said.trim() }); };
  const each = (source, fn) => { for (const m of t.matchAll(new RegExp(source, 'g'))) fn(m); };

  // Both sides: "both lower wisdom teeth", "the two lower wisdom teeth", "lower eights",
  // "lower left and right wisdom teeth", "lower left and lower right eights"
  const MANY = 'wisdom teeth|wisdoms|third molars|3rd molars|second molars|first molars|second premolars|first premolars|canines|eye ?teeth|laterals|centrals|lateral incisors|central incisors|twos|threes|fours|fives|sixes|sevens|eights|[1-8]s';
  // In the order of their numbers: 18 and 28, 38 and 48.
  const both = (jaw, n, said) => (JAW[jaw] === 'u' ? ['right', 'left'] : ['left', 'right']).forEach((side) => add(quad(jaw, side), n, said));
  each(` ${JAWS} (${MANY})(?= )`, (m) => both(m[1], digitOf(m[2]), m[0]));
  each(` ${JAWS} (?:left and(?: ${JAWS})? right|right and(?: ${JAWS})? left) (${MANY})(?= )`, (m) => {
    if ((m[2] && m[2] !== m[1]) || (m[3] && m[3] !== m[1])) return;       // "lower left and upper right" is not both sides
    both(m[1], digitOf(m[m.length - 1]), m[0]);
  });
  // "lower left six", "upper left six and the four", "lower left wisdom tooth"
  each(` ${JAWS} ${SIDES}${SIDE_OF}${FILL} (${NAME}|${NUMBER})((?:(?: and| or| plus)?(?: the| your)? (?:${NAME}|${NUMBER}))*)(?= )`, (m) => {
    const q = quad(m[1], m[2]);
    add(q, digitOf(m[3]), m[0]);
    for (const more of (m[4] || '').matchAll(new RegExp(`(?: and| or| plus)?(?: the| your)? (${NAME}|${NUMBER})`, 'g'))) add(q, digitOf(more[1]), m[0]);
  });
  // "left lower six"
  each(` ${SIDES} ${JAWS}${FILL} (${NAME}|${NUMBER})(?= )`, (m) => add(quad(m[2], m[1]), digitOf(m[3]), m[0]));
  // "wisdom tooth on the lower left", "lower wisdom tooth on the left"
  each(` (${NAME})(?: on| at| in)?(?: the| your)? ${JAWS} ${SIDES}(?= )`, (m) => add(quad(m[2], m[3]), digitOf(m[1]), m[0]));
  each(` ${JAWS} (${NAME}|${NUMBER})(?: on| at)(?: the| your) ${SIDES}(?= )`, (m) => add(quad(m[1], m[3]), digitOf(m[2]), m[0]));
  each(' (?:all four|all 4|all your|all of your|all the|four|4) (?:of the |of your )?(wisdom teeth|wisdoms|third molars|eights)(?= )', (m) => { for (const q of [1, 2, 3, 4]) add(q, 8, m[0]); });
  // As it is written: "LL8", "UR 6", "URE"
  each(' (ur|ul|ll|lr) ?([1-8])(?= )', (m) => add(QUADRANT[m[1]], Number(m[2]), m[0]));
  each(' (ur|ul|ll|lr) ?([a-e])(?= )', (m) => add(QUADRANT[m[1]] + 4, LETTER[m[2]], m[0]));
  each(` ${JAWS} ${SIDES}(?: (?:baby|milk|deciduous)(?: tooth)?)? ([b-e])(?= )`, (m) => add(quad(m[1], m[2]) + 4, LETTER[m[3]], m[0]));
  return out;
}

const IS_FDI = /^(?:[1-4][1-8]|[5-8][1-5])$/;

/* What the model put for a tooth, as FDI numbers, or null where it names none: the page
   then shows the words as they are. "Lower left wisdom tooth" is ['38'], "38" is itself. */
export function toFdi(words) {
  const s = String(words == null ? '' : words).trim();
  if (IS_FDI.test(s)) return [s];
  const list = s.split(/\s*(?:,|&|\+|\band\b)\s*/i).filter(Boolean);
  if (list.length > 1 && list.every((x) => IS_FDI.test(x))) return [...new Set(list)];
  const found = teethIn(s).map((x) => x.tooth);
  return found.length ? found : null;
}

/* Was this number itself said? "38", "three eight", "thirty eight". */
const TENS = { 1: '(?:one|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen)', 2: 'twenty', 3: 'thirty', 4: 'forty', 5: 'fifty', 6: 'sixty', 7: 'seventy', 8: 'eighty' };
const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const TEENS = ['', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen'];
export function numberSaid(tooth, words) {
  const t = clean(words), q = Number(tooth[0]), n = Number(tooth[1]);
  if (new RegExp(` ${tooth}(?: |s )`).test(t) || t.includes(` ${q} ${n} `) || t.includes(` ${ONES[q]} ${ONES[n]} `)) return true;
  return q === 1 ? t.includes(` ${TEENS[n]} `) : t.includes(` ${TENS[q]} ${ONES[n]} `);
}

// Was this kind of tooth said at all, whichever one it was? "Wisdom tooth", "an eight".
const KIND = [null].concat([1, 2, 3, 4, 5, 6, 7, 8].map((n) => {
  const names = NAMES.filter(([, d]) => d === n).map(([w]) => w);
  return new RegExp(` (?:${[...names, `(?:${ONES[n]}|${n})(?:s|es)?\\b${COUNTED}`].join('|')})(?= )`);
}));
const kindSaid = (n, words) => KIND[n].test(clean(words));

/* Teeth in a draft that nothing in the recording names, and the ones it does name.
   `turns` is the speech, one string a turn, so that no name is read across two people.

   Some are `unsure`, and the dentist's to settle: "the upper right one" is how a dentist
   says tooth 11 and how anybody says "that tooth", and "the wisdom tooth at the bottom,
   over on the left" is 38 put together from separate words. */
export function teethNotSaid(teeth, turns) {
  const said = [], any = new Set(), one = new Map();
  for (const words of turns) {
    for (const x of teethIn(words)) if (!said.some((y) => y.tooth === x.tooth)) said.push(x);
    for (const x of teethIn(words, true)) any.add(x.tooth);
    for (const m of clean(words).matchAll(new RegExp(` (?:${JAWS} ${SIDES}|${SIDES} ${JAWS})${SIDE_OF} (?:one|1)(?= )`, 'g'))) {
      one.set(fdi(quad(m[1] || m[4], m[2] || m[3]), 1), `rests on \u201c${m[0].trim()}\u201d, which can also mean just \u201cthat one\u201d`);
    }
  }
  const apart = (t) => t[0] <= '4' && turns.some((w) => {
    const c = clean(w), up = / (?:upper|top)(?= )/.test(c), low = / (?:lower|bottom)(?= )/.test(c), left = / left(?= )/.test(c), right = / right (?:hand|side)(?= )| (?:on|the|at the|your) right(?= )/.test(c);
    return kindSaid(Number(t[1]), w) && (t[0] <= '2' ? up && !low : low && !up) && (t[0] === '2' || t[0] === '3' ? left && !right : right && !left);
  });
  const missing = [...new Set(teeth)].filter((t) => IS_FDI.test(t) && !any.has(t) && !turns.some((w) => numberSaid(t, w)));
  const why = (t) => one.get(t) || (apart(t) ? 'was put together from words said apart' : null);
  return { missing: missing.filter((t) => !why(t)), unsure: missing.filter(why).map((t) => ({ tooth: t, why: why(t) })), said };
}

/* The same question about what is made from a note: a tooth in the letter, the patient
   summary or the post-op sheet that is in neither the note nor the recording. On 2 January
   2027 "the one in front" of tooth 48 was 47 in a letter: right, and worked out by the
   model. Nothing is changed, only pointed at. `what` is what it is in: "this letter". */
const NOT_A_TOOTH = '(?:percent|per cent|mmol|mmhg|bpm|mm|cm|mg|ml|mcg|g|kg|am|pm|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|cigarettes?|units?|visits?|times|a day|per|in \\d|out of|of \\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)';
const NUMBERS_IN = new RegExp(`(?<![\\d.,:/\\u00a3-])(?<!\\b(?:aged?|grade|size|about|approximately|around|\\d in) )\\b[1-4][1-8]\\b(?![\\d,.:/]?\\d|(?: ?(?:to|or|-|\\u2013) ?\\d+)?[ -]*(?:${NOT_A_TOOTH}\\b|%))`, 'gi');
export function teethOnlyIn(text, sources, what) {
  const words = sources.map(String), named = teethIn(text);
  const list = [...new Set([...named.map((x) => x.tooth), ...(String(text).match(NUMBERS_IN) || [])])];
  const only = teethNotSaid(list, words).missing;
  if (!only.length) return null;
  // As it is written there: a patient's sheet says "lower left wisdom tooth" and never 38.
  const shown = [...new Set(only.map((t) => { const x = named.find((y) => y.tooth === t); return x && !/^(?:ur|ul|ll|lr)/.test(x.said) ? `\u201c${x.said}\u201d` : t; }))];
  const these = shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0];
  return `Check the tooth: ${these} ${shown.length > 1 ? 'are' : 'is'} in ${what}, and in neither your note nor the recording.`;
}

/* Takes those teeth out of a note, and returns the line the dentist reads about it, or
   null. Until 2 January 2027 it only warned. Then a check came back with "the lower right
   one" as 48 in the list and as "lower right wisdom tooth" in the wording, and the warning
   above them: both still there to be pasted. So the number goes from the list and the rows,
   and where nobody said that kind of tooth at all, the wording goes back to what is known:
   "the lower right tooth". Where they did, the wording stays and is pointed at. A tooth
   left out has to be put in by somebody who knows.

   `keys` are the boxes that are text. */
export function takeOutUnsaidTeeth(note, keys, turns) {
  const inRow = (r) => String((r && r.tooth) || '').match(/\b[1-8][1-8]\b/g) || [];
  const rows = [...(note.diagnoses || []), ...(note.planItems || [])];
  // Every place with words in it that could name a tooth, each read and written the same way.
  const places = keys.filter((k) => typeof note[k] === 'string').map((k) => [note, k]);
  for (const list of ['diagnoses', 'planItems', 'optionsOffered', 'actions']) {
    for (const r of Array.isArray(note[list]) ? note[list] : []) {
      for (const k of ['treatment', 'diagnosis', 'forWhat', 'option', 'notes', 'text']) if (r && typeof r[k] === 'string') places.push([r, k]);
    }
  }
  // A number in the wording, only where it can be nothing but a tooth.
  const numbers = (v) => [...v.matchAll(/\b(?:tooth|teeth|XLA|RCT|(?:extraction|removal|extract|remove)(?: of)?|(?:filling|crown|composite|amalgam|root canal(?: treatment)?) (?:to|on|in|of))\s+([1-8][1-8])\b/gi)].map((m) => m[1]);
  const written = places.flatMap(([o, k]) => [...numbers(o[k]), ...teethIn(o[k]).map((x) => x.tooth)]);
  const { missing, unsure, said } = teethNotSaid([...(note.teeth || []), ...rows.flatMap(inRow), ...written], turns);
  const which = unsure.map((u) => `Check the tooth: ${u.tooth} ${u.why}.`).join(' ');
  if (!missing.length) return which || null;

  const gone = (t) => missing.includes(t);
  let left = (note.teeth || []).some(gone) || rows.some((r) => inRow(r).some(gone));
  note.teeth = (note.teeth || []).filter((t) => !gone(t));
  for (const r of rows) if (inRow(r).some(gone)) r.tooth = inRow(r).filter((t) => !gone(t)).join(', ') || null;
  for (const t of missing) {
    const n = Number(t[1]);
    if (t[0] > '4' || turns.some((w) => kindSaid(n, w))) continue;
    const names = [...NAMES.filter(([, d]) => d === n).map(([w]) => w), ONES[n], String(n)].join('|');
    const jaw = t[0] <= '2' ? 'upper|top' : 'lower|bottom', side = t[0] === '2' || t[0] === '3' ? 'left' : 'right';
    const name = new RegExp(`\\b((?:${jaw})[ -]${side}(?: hand)?(?: side)?)[ -](?:${names})\\b(?! ?(?:mm|weeks?|days?|months?|years?|hours?|visits?))`, 'gi');
    for (const [o, k] of places) {
      const now = o[k].replace(name, (m, where) => `${where} ${/teeth$|s$/i.test(m) ? 'teeth' : 'tooth'}`);
      if (now !== o[k]) { o[k] = now; left = true; }
    }
  }
  const and = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]);
  const heard = [];
  for (const x of said) { const h = heard.find((y) => y.said === x.said); if (h) h.teeth.push(x.tooth); else heard.push({ said: x.said, teeth: [x.tooth] }); }
  const many = missing.length > 1, still = new Set(places.flatMap(([o, k]) => [...numbers(o[k]), ...teethIn(o[k]).map((x) => x.tooth)]));
  const stays = missing.filter((t) => still.has(t));
  return `Check the tooth: ${and(missing)} could not be found in the recording` +
    (left ? `, so ${many ? 'they have' : 'it has'} been left out. Add the tooth yourself if you know it.` : '.') +
    (stays.length ? ` ${and(stays)} ${stays.length > 1 ? 'are' : 'is'} still in the wording below.` : '') +
    (heard.length ? ` What was said: ${heard.slice(0, 4).map((h) => `\u201c${h.said}\u201d (${and(h.teeth)})`).join('; ')}.` : '') +
    (which ? ` ${which}` : '');
}
