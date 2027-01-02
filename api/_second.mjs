// api/_second.mjs
//
// Going back for what a draft left out (2 January 2027).
//
// Every check of the model on 1 January lost something that had been said, and never the
// same thing twice: who would take the patient home, then the name of the drug, then "no
// numbness". Asking for more in the first instructions moved the hole and did not close
// it. What the model does well is a small question about one line. So the server works out
// by rule which lines its own draft does not seem to hold (_wording.mjs), and asks the
// same model about those and nothing else: does this belong in the record, and where?
//
// It is the same recording, sent to the same model in the same place, for the same note.
// Nothing that comes back is taken on trust: every sentence has to rest on the line it
// names, may not bring a number or a "no" that nobody said, and may not repeat the note.
// And it can only ever add. If it fails, is slow, or comes back in any other shape, the
// first draft stands exactly as it was, and the page still lists the lines.

import { FIELDS, DICTATED_FIELDS, SPEAKER_LABEL } from './_prompt.mjs';
import { leftOutOf, meaningOf, sentencesOf, wordsIn, saysNo, TELLING } from './_wording.mjs';

const MOST_LINES = 60;     // asked about in one go
const MOST_ADDED = 15;
const LONGEST = 300;       // characters in one sentence added

// What each box is for, said shortly. The names are the ones in FIELDS and DICTATED_FIELDS.
const BOXES = {
  reasonForAttendance: 'why they came: how long, how it started, what it is like, what they do not have',
  medicalHistory: 'illnesses, medicines, allergies, smoking and drinking, and that there are none where they said so',
  proposed: 'the treatment proposed, how it is done, a drug by its name, how easy or hard it should be, whether the patient is suitable for it',
  alternatives: 'the other choices, and what leaving it would mean',
  risks: 'a risk the CLINICIAN named, with its figures, and what they could not promise',
  benefits: 'what the treatment should achieve',
  costs: 'every price, and what it covers',
  patientQuestions: 'a question the patient or someone with them asked, in their own words, with the answer beside it',
  patientFactors: 'what the patient, or someone with them, said about their life, work, needs or worries that bears on the treatment',
  informationGiven: 'instructions and warnings for before and after, when to come back or ring, how serious it was said to be, who will take them home and stay, anything given to take away',
  decision: 'what the patient decided, or that they have not yet',
  nextStep: 'the next appointment, referral or letter, and when',
  examination: 'what the clinician saw, felt or measured, and what was looked for and was not there',
  radiographicFindings: 'what the clinician said the x-ray shows',
  treatmentToday: 'treatment said to have been DONE at this appointment, never what was only planned',
  plan: 'the treatment plan, as dictated'
};
const DICTATED = DICTATED_FIELDS.map(([k]) => k);
const SPOKEN = FIELDS.map(([k]) => k);

/* Which boxes a line may go into. Where there was a dictation, the examination and the
   x-ray come from it and nothing else, because the page marks them as dictated; and
   nothing dictated may look as if it had been said to the patient. */
export function boxesFor(dictatedLine, hadDictation) {
  if (dictatedLine) return DICTATED;
  return [...SPOKEN, ...(hadDictation ? [] : ['examination', 'radiographicFindings']), 'treatmentToday'];
}

/* `said` is the recording in order: { speaker, text, dictated }. All the lines the draft
   does not seem to hold, chat too: what is chat is the one thing the model is better at
   telling than a rule is. In the order they were said; where there are too many, the ones
   with most in them that the note has not got. */
export function linesToAsk(note, said) {
  if (![...FIELDS, ...DICTATED_FIELDS].some(([k]) => typeof note[k] === 'string' && note[k].trim())) return [];
  const who = note.speakers && typeof note.speakers === 'object' ? note.speakers : {};
  const lines = leftOutOf(note, said.map((t) => ({ ...t, clinician: who[t.speaker] === 'clinician' })));
  if (lines.length <= MOST_LINES) return lines;
  const most = new Set(lines.slice().sort((a, b) => b.look + b.lost - a.look - a.lost).slice(0, MOST_LINES));
  return lines.filter((x) => most.has(x));
}

export function buildSecondLookSystemPrompt(hadDictation) {
  const list = (keys) => keys.map((k) => `- ${k}: ${BOXES[k]}`).join('\n');
  return `You check a draft clinical note against the recording it was written from. A UK dentist will read the note, correct it and paste it into the patient's record.

Some of what was said did not reach the note. A computer has compared the two by their words and listed the lines of the recording that the note does not seem to hold. It cannot tell what matters. Some of its lines are chat, and some are in the note already in other words.

Take the listed lines one at a time. Is there something in it that belongs in a dental record and that this note does not say anywhere, in any words? If there is, add it. If not, leave that line out of your answer.

## WHAT BELONGS IN THE RECORD

- a symptom or a finding, and one that was asked about or looked for and was not there
- an illness, a medicine, an allergy, a habit such as smoking, or that there is none
- how the treatment is done, a drug by its name, and how easy or hard the clinician expects it to be
- what the clinician concluded or advised, and what they said they could not promise or did not know
- an instruction or a warning, with its length of time, and when to come back or ring
- who will take the patient home or look after them
- something about the patient's life, work or worries that bears on the treatment
- a price, a date, a decision, a referral, an arrangement to come back

## WHAT DOES NOT

- greetings, small talk, thinking aloud, "does that make sense?", "just lie back for me"
- anything the note already says in other words: read the whole of it before you decide
- what a nurse said, unless it is advice to the patient
- names, addresses, dates of birth and phone numbers

## HOW TO WRITE IT

- Only what was said. Bring in no drug, diagnosis, figure, tooth number or reason that was not, and make nothing sound more certain, or more finished, than it was: "I'll ring the laboratory tomorrow" is "To ring the laboratory tomorrow."
- A line often makes sense only with the ones around it, so read those too. "Any trouble on the stairs?" and then "Not since my hip operation" is one fact: "No trouble on the stairs since hip operation."
- Add only the part that is missing, as one short sentence, in the plain style of a clinical record. "The patient", never a name.
- One fact once: under the first line that holds it, and in one box only.

## WHERE IT GOES

${hadDictation ? 'For a line said in the conversation, one of these:\n' : 'One of these:\n'}
${list(boxesFor(false, hadDictation))}${hadDictation ? `

For a line marked DICTATED, one of these and no other:

${list(DICTATED)}` : ''}

## YOUR ANSWER

JSON and nothing else:

{ "add": [ { "line": <the number of the line>, "box": "<the name of the box, exactly as above>", "text": "<the sentence>" } ] }

{ "add": [] } is a good answer where nothing that matters is missing.`;
}

const ROLE = { clinician: 'Clinician', patient: 'Patient', other: 'Someone else' };

/* `recording` is what buildUserMessage makes of the transcript, pauses and all. */
export function buildSecondLookUserMessage(recording, note, lines) {
  const who = note.speakers && typeof note.speakers === 'object'
    ? Object.entries(note.speakers).filter(([k, v]) => SPEAKER_LABEL.test(k) && ROLE[v]).map(([k, v]) => `${k} is the ${v === 'other' ? 'nurse, or someone with the patient' : v}`).join('; ')
    : '';
  const rows = (key) => (Array.isArray(note[key]) ? note[key] : [])
    .map((r) => Object.entries(r).filter(([k, v]) => k !== 'source' && k !== 'quotes' && typeof v === 'string' && v.trim()).map(([, v]) => v.trim()).join(', '))
    .filter(Boolean).map((r) => `- ${r}`);
  const boxes = [...FIELDS, ...DICTATED_FIELDS]
    .filter(([k]) => typeof note[k] === 'string' && note[k].trim())
    .map(([k]) => `${k}: ${note[k].trim()}`);
  for (const key of ['diagnoses', 'planItems', 'optionsOffered']) {
    const list = rows(key);
    if (list.length) boxes.push(`${key}:\n${list.join('\n')}`);
  }
  const numbered = lines.map((x, i) => `${i + 1}. ${x.turn.dictated ? 'DICTATED' : ROLE[(note.speakers || {})[x.turn.speaker]] || x.turn.speaker}: "${x.text}"`);
  return `${recording}${who ? `\n\nWho is speaking: ${who}.` : ''}

The note as it stands:

<note>
${boxes.join('\n\n')}
</note>

The lines of the recording that the note does not seem to hold:

<lines>
${numbered.join('\n')}
</lines>

Return the JSON object.`;
}

/* What may go in, from what came back. Each has to rest on its own line, and what it says
   beyond that line on the ones around it or on the note; a figure always has to have been
   said. Whatever is turned down here is not lost: it is still not in the note, so the page
   lists its line. Returns [{ box, text, quote }]. */
export function readSecondLook(answer, lines, said, note, hadDictation) {
  const list = answer && typeof answer === 'object' && Array.isArray(answer.add) ? answer.add : [];
  const all = said.flatMap((t) => sentencesOf(t.text));
  const inNote = new Set(wordsIn(note));
  const sentences = [...FIELDS, ...DICTATED_FIELDS].flatMap(([k]) => (typeof note[k] === 'string' ? sentencesOf(note[k]) : []));
  const out = [];
  for (const a of list) {
    if (out.length >= MOST_ADDED) break;
    const line = a && lines[Number(a.line) - 1];
    const text = a && typeof a.text === 'string' ? a.text.replace(/\s+/g, ' ').trim() : '';
    if (!line || text.length < 4 || text.length > LONGEST) continue;
    if (!boxesFor(!!line.turn.dictated, hadDictation).includes(a.box)) continue;
    const own = meaningOf(text).filter((w) => !TELLING.has(w));
    const inLine = new Set(line.own);
    if (!own.some((w) => inLine.has(w))) continue;
    const around = all.slice(Math.max(0, line.n - 6), line.n + 5).join(' ');
    const near = new Set(meaningOf(around));
    if (own.some((w) => /^\d+$/.test(w) && !near.has(w))) continue;
    const strange = own.filter((w) => !near.has(w) && !inNote.has(w));
    if (strange.length > Math.max(1, Math.floor(own.length / 3))) continue;
    // A "no" has to be in the line, in what it answers, or in the answer to it.
    if (saysNo(text) && !saysNo(all.slice(Math.max(0, line.n - 1), line.n + 3).join(' '))) continue;
    // Said already, in this draft or a moment ago.
    const there = [...sentences, ...out.map((x) => x.text)].some((s) => {
      const has = new Set(meaningOf(s));
      // Nearly all of it is there, and no figure is what is missing.
      return saysNo(s) === saysNo(text) && own.filter((w) => has.has(w)).length >= own.length * 0.85 && own.every((w) => has.has(w) || !/^\d+$/.test(w));
    });
    if (there) continue;
    out.push({ box: a.box, text: /[.!?]["'\u201d)]?$/.test(text) ? text : `${text}.`, quote: line.text });
  }
  return out;
}

// A sentence put at the end of a box, the way the box is already written.
function joined(have, text) {
  const was = String(have || '').trimEnd();
  if (!was) return text;
  const last = was.split('\n').pop();
  const number = /^(\d{1,2})([.)]) /.exec(last);
  if (number && was.includes('\n')) return `${was}\n${Number(number[1]) + 1}${number[2]} ${text}`;
  const bullet = /^([-\u2022*]) /.exec(last);
  if (bullet) return `${was}\n${bullet[1]} ${text}`;
  if (was.includes('\n\n')) return `${was}\n\n${text}`;
  if (was.includes('\n')) return `${was}\n${text}`;
  return `${was}${/[.!?:;]["'\u201d)]?$/.test(was) ? '' : '.'} ${text}`;
}

/* The draft as the model returned it, with the sentences put in: it goes back through
   parseNote, so the list of gaps, and everything else that is worked out from the boxes,
   is worked out again. `note` is the same draft already read, for the text of each box. */
export function withAdded(draft, note, added) {
  const out = { ...draft };
  const text = {};
  if (out.sources && typeof out.sources === 'object' && !Array.isArray(out.sources)) out.sources = { ...out.sources };
  for (const a of added) {
    text[a.box] = joined(a.box in text ? text[a.box] : note[a.box], a.text);
    out[a.box] = text[a.box];
    if (out.sources && typeof out.sources === 'object' && !Array.isArray(out.sources)) {
      const was = Array.isArray(out.sources[a.box]) ? out.sources[a.box] : [];
      out.sources[a.box] = [...was, { start: a.text.split(' ').slice(0, 6).join(' '), quotes: [a.quote] }];
    }
  }
  return out;
}
