// aws/extract.mjs
//
// Diarised transcript in, structured draft note out.
//
// Shape and validation come from _prompt.mjs — buildSystemPrompt, buildUserMessage
// and parseNote. This file signs the request and gets out of the way. parseNote
// throws on malformed or incomplete output, and that throw is deliberately not
// caught into a partial note: a visible failure is safer than a note with fields
// quietly missing.
//
// Who is asking is settled in index.mjs before anything here runs.
//
// Requests to AWS are signed by hand (_sign.mjs) rather than pulling in the AWS
// SDK. The repo has no package.json and no build step, and the files in it are
// exactly the files that run.
//
// DATA RESIDENCY — enforced, not documented.
//
// Which footprint is possible depends on the model. One called by its bare id in
// eu-west-2, as Claude Sonnet 4.6 is, is worked on in London and nowhere else. One
// called through an inference profile is worked on across a geography: the eu. prefix
// means the EU as well, and global. or us. anywhere.
//
// DATA_RESIDENCY encodes the DPIA decision in code so it cannot drift. Since 1 January
// 2027 that decision is the UK alone, and it is what this file uses when nothing is set.
// Changing the model id later to a profile would silently widen the processing
// footprint and invalidate DPIA section 2.7; this refuses instead. Fails closed: an
// unrecognised combination is rejected before any request is signed, not after.

import { createHash } from 'node:crypto';
import { buildSystemPrompt, buildUserMessage, parseNote, readAnswer, FIELDS, DICTATED_FIELDS, CONSULT_TYPES, notApplicableFields,
         buildSummarySystemPrompt, parseSummary, buildAskSystemPrompt,
         buildReferralSystemPrompt, buildReferralUserMessage, parseReferral,
         buildPostopSystemPrompt, parsePostop, asText, pauseMarker, partMarker, SPEAKER_LABEL,
         cleanQuestions, LA_LOG_FIELDS, PMPR_LINE,
         SEDATION_TEXT_FIELDS, SEDATION_DOSE_FIELDS, SEDATION_LABELS, SEDATION_DRAFT,
         sedationAny, sedationAsLines, misplacedMoney,
         PLAN_ITEM_FIELDS, OPTION_ITEM_FIELDS, PLAN_ITEM_LABELS, OPTION_ITEM_LABELS,
         DIAG_ITEM_FIELDS, DIAG_ITEM_LABELS, itemAsText,
         cleanDiagnoses, cleanPlanItems, cleanOptionItems,
         cleanPerioDiagnosis, perioDiagnosisAny, perioDiagnosisAsText } from '../api/_prompt.mjs';
import { checklistGaps, checklistIsDraft } from '../api/_checklists.mjs';
import { takeOutUnsaidTeeth, teethOnlyIn } from '../api/_teeth.mjs';
import { linesToAsk, buildSecondLookSystemPrompt, buildSecondLookUserMessage, readSecondLook, withAdded } from '../api/_second.mjs';
import { withoutRepeats, findingsApart, anaestheticOnce, absencesApart, LEFT_ALONE, onlyNamesSaid, risksExplained, noUnsaidWatching, tidyGaps, withoutExamples } from '../api/_wording.mjs';
import { liveModel, trialModel, fitRequest, explainRefusal, modelIsShut, nameOf, placeOf } from './_models.mjs';
import { ask } from './_ask.mjs';
import { signRequest } from './_sign.mjs';
import { copiesKept } from './_logging.mjs';

// The function may run for 300 s (Timeout in template.yaml). It was 120 until 21
// September 2026: a long implant or treatment-plan consultation on the Full length
// can take longer than two minutes to draft, and the retries below need room.

export const REGION = process.env.AWS_REGION || 'eu-west-2';
// The live model, and what each model accepts: _models.mjs.
const LIVE = liveModel();
export const MODEL_ID = LIVE.id;
const SERVICE = 'bedrock';
const MAX_TURNS = 4000;
// Recordings in one consultation (27 September 2026): the first, and up to two
// more made later in the same appointment.
const MAX_PARTS = 3;
// The second look: not begun once this much of the 300 s has gone, and given up on after
// this long. The longest draft takes about 205 s, and then there is none.
const SECOND_LOOK_UNTIL_MS = 180_000;
const SECOND_LOOK_MS = 30_000;
const RESIDENCY = (process.env.DATA_RESIDENCY || 'uk').toLowerCase();
const BPE_C = '(?:[0-4]\\*?|X|-)';
const BPE_LINE = new RegExp(`^${BPE_C} ${BPE_C} ${BPE_C} / ${BPE_C} ${BPE_C} ${BPE_C} \\(UR UA UL / LR LA LL\\)$`);

// Regions in which a request submitted to Bedrock stays within UK/EEA territory.
const EEA_UK_REGIONS = new Set([
  'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-central-1', 'eu-central-2',
  'eu-north-1', 'eu-south-1', 'eu-south-2'
]);

/**
 * Returns null if the configuration matches the declared residency policy, or a
 * plain-English reason if it does not.
 */
export function checkResidency(modelId, region, policy) {
  const prefix = (String(modelId).match(/^(global|us|eu|jp|apac|au|in)\./) || [])[1] || null;

  if (!EEA_UK_REGIONS.has(region)) {
    return `AWS_REGION is "${region}", which is outside the UK and EEA. The DPIA declares ${policy.toUpperCase()} processing.`;
  }

  if (policy === 'uk') {
    // Only a bare id stays in one place: any prefix routes across a geography.
    if (prefix) {
      return `DATA_RESIDENCY=uk, but "${modelId}" is a "${prefix}." inference profile, which routes across a geography rather than staying in one country. ` +
             `For UK-only processing use a model Bedrock serves in London by its bare id, such as anthropic.claude-sonnet-4-6, ` +
             `or set DATA_RESIDENCY=eu and record "UK and EU" in DPIA 2.7.`;
    }
    // And the place it stays in has to be London. Until 29 December 2026 a bare
    // id in Dublin or Frankfurt passed as "uk", because no bare id worked anywhere.
    if (region !== 'eu-west-2') {
      return `DATA_RESIDENCY=uk, but AWS_REGION is "${region}", which is not in the UK. London is eu-west-2.`;
    }
    return null;
  }

  if (policy === 'eu') {
    if (prefix === 'eu') return null;
    if (!prefix) return null; // bare id, single region, narrower than declared
    return `DATA_RESIDENCY=eu, but "${modelId}" is a "${prefix}." profile. ` +
           `Only the "eu." profile keeps processing within the EEA. A global. or us. profile would place patient audio outside the adequacy area and would need an IDTA plus a Transfer Risk Assessment.`;
  }

  return `DATA_RESIDENCY is "${policy}". Expected "uk" or "eu".`;
}

/* Which wording of the instructions this is: the same eight characters for the same
   words, whatever the day. A model check reports it (1 January 2027), because a score
   means nothing without it: the evidence behind the data protection assessment was once
   three versions of the instructions old and nothing said so. Worked out from what is
   sent, for every kind of appointment, so there is no number for anyone to forget. */
let wording = null;
export function instructionsId() {
  if (!wording) {
    wording = createHash('sha256')
      .update([...Object.keys(CONSULT_TYPES).map((t) => buildSystemPrompt(t, 'standard', 'sentences')),
        buildSecondLookSystemPrompt(false), buildSecondLookSystemPrompt(true)].join('\n'))
      .digest('hex').slice(0, 8);
  }
  return wording;
}

// The boxes of the corrected note that hold what was said to the patient, and only those.
// Dictated ones were said to the record: since 27 September 2026 nothing that goes home is
// even shown them, the treatment record included.
function toldToPatient(body) {
  const incoming = body?.note && typeof body.note === 'object' && !Array.isArray(body.note) ? body.note : {};
  const note = {};
  for (const [key] of FIELDS) {
    const v = incoming[key];
    if (typeof v === 'string' && v.trim()) note[key] = v.trim().slice(0, 4000);
  }
  return note;
}

// A tooth in a sheet or a letter that is in neither the note nor the recording, as a line
// for the dentist above it. Never a change to what it says.
// A clinical name that is in neither goes back to the plain word for it, as in the note.
function toothChecked(doc, what, note, said, context = '') {
  const sources = [...Object.values(note).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))), context, ...said.map((t) => t.text)];
  onlyNamesSaid(doc, sources);
  const text = Object.values(doc).filter((v) => typeof v === 'string').join('\n');
  const line = teethOnlyIn(text, sources, what);
  if (line) doc.checks = [line];
  return doc;
}

export default async function handler(req, res) {
  // When the request arrived, so a retry can tell how much of the 300 s is left.
  const arrivedAt = Date.now();

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  // Given to the function by AWS, and changed by AWS every few hours. There are no
  // AWS keys to store or to lose.
  const creds = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    sessionToken: process.env.AWS_SESSION_TOKEN || null
  };
  if (!creds.accessKeyId || !creds.secretAccessKey) {
    console.error('extract: AWS credentials not set');
    return res.status(500).json({ error: 'server_misconfigured' });
  }

  const residencyProblem = checkResidency(LIVE.id, REGION, RESIDENCY);
  if (residencyProblem) {
    // Refuse before signing anything. Patient audio must not leave the declared
    // territory because a configuration value was changed without the DPIA.
    console.error('extract: residency policy violation —', residencyProblem);
    return res.status(500).json({ error: 'residency_policy_violation', detail: residencyProblem });
  }

  // The DPIA says AWS keeps nothing. One setting in the AWS account would make that
  // untrue: with model invocation logging on, every transcript and note is copied
  // into the account. So look before sending (31 December 2026).
  if (await copiesKept() === 'on') {
    console.error('extract: model invocation logging is on in this AWS account; nothing was sent');
    return res.status(503).json({
      error: 'aws_is_keeping_copies',
      detail: 'Nothing was sent. AWS is set to keep a copy of every transcript and note ("model invocation logging"), which AI Notes promises patients does not happen. Turn it off in the AWS console under Amazon Bedrock, Settings, then try drafting again. Your transcript is still here.'
    });
  }

  let model = LIVE;
  let checking = false;
  try {
    const body = await readJson(req);

    // The model check (29 December 2026): an admin running the invented test
    // conversations, on the live model or on one being considered. The page is
    // /ai-notes/admin/model-check/. Everything else about the draft is the
    // same, which is the point. AI Notes itself never sends this, so no draft
    // in the tool can come from anything but the live model.
    if (body && body.check !== undefined) {
      if (!req.admin) return res.status(403).json({ error: 'not_permitted' });
      const chosen = typeof body.check === 'string' ? trialModel(body.check) : null;
      if (!chosen) return res.status(400).json({ error: 'unknown_model' });
      const problem = checkResidency(chosen.id, REGION, RESIDENCY);
      if (problem) return res.status(400).json({ error: 'residency_policy_violation', detail: problem });
      model = chosen;
      checking = true;
    }

    const consultType = typeof body?.consultType === 'string' ? body.consultType : null;
    // How much to write. Anything unrecognised falls back to standard in the
    // prompt builder, so a bad value cannot fail a draft.
    const length = typeof body?.length === 'string' ? body.length : 'standard';
    // How it is written: the clinician's own setting (13 December 2026). The
    // same fallback — anything unrecognised is the default style, and the
    // default style is the prompt exactly as it was before the setting existed.
    const style = typeof body?.style === 'string' ? body.style : 'sentences';

    // One recording, sent as it always was (turns, pauses, dictationFromS), or
    // since 27 September 2026 several, as `parts`: the clinician recorded again
    // later in the same appointment. Each part keeps its own timeline, so its
    // pauses and dictation are placed exactly as a single recording's are.
    const rawParts = Array.isArray(body?.parts) && body.parts.length
      ? body.parts.slice(0, MAX_PARTS)
      : [{ turns: body?.turns, pauses: body?.pauses, dictationFromS: body?.dictationFromS }];
    if (!rawParts.every((p) => p && Array.isArray(p.turns))) {
      return res.status(400).json({ error: 'empty_transcript' });
    }
    const built = buildTranscript(rawParts);
    if (!built) return res.status(400).json({ error: 'empty_transcript' });
    const { transcript, said, pauses, dictationRequested, dictationLocated, dictationInexact } = built;
    const partCount = rawParts.length;

    // A speaker mapping the clinician corrected by hand. Untrusted input:
    // labels and roles are both whitelisted, and a mapping that survives that
    // is passed through verbatim. Every product takes it, not only the note:
    // a summary that puts the patient's words in the dentist's mouth is the
    // same error on a page the patient takes home.
    const rawRoles = body?.speakerRoles;
    const speakerRoles = {};
    if (rawRoles && typeof rawRoles === 'object' && !Array.isArray(rawRoles)) {
      for (const [k, v] of Object.entries(rawRoles)) {
        if (SPEAKER_LABEL.test(k) && (v === 'clinician' || v === 'patient' || v === 'other')) {
          speakerRoles[k] = v;
        }
      }
    }
    const roles = Object.keys(speakerRoles).length ? speakerRoles : null;

    // A question about this consultation, answered from the transcript only.
    if (body?.kind === 'ask') {
      const question = typeof body?.question === 'string' ? body.question.trim().slice(0, 500) : '';
      if (!question) return res.status(400).json({ error: 'empty_question' });
      const raw = await invokeModel({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 1024,
        temperature: 0,
        system: buildAskSystemPrompt(consultType),
        messages: [{ role: 'user', content: `${buildUserMessage(transcript, pauses, roles, { note: false, json: false, parts: partCount })}\n\nThe dentist asks: ${question}` }]
      }, creds, arrivedAt, model);
      if (raw?.stop_reason === 'max_tokens') {
        return res.status(502).json({ error: 'response_truncated', detail: 'The answer was cut off. Ask something narrower.' });
      }
      const answer = (raw?.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('').trim();
      if (!answer) return res.status(502).json({ error: 'empty_answer', detail: 'No answer came back.' });
      return res.status(200).json({ status: 'done', answer });
    }

    // A second product from the same transcript: the take-home summary for the
    // patient. Same processor, same rules; no new data goes anywhere.
    //
    // With the note, since 2 January 2027. Until then it was written from the recording
    // alone, so a figure or a tooth the dentist had put right in the note was wrong again
    // in what the patient took home.
    if (body?.kind === 'summary') {
      const note = toldToPatient(body);
      const words = buildUserMessage(transcript, pauses, roles, { note: false, parts: partCount });
      const raw = await invokeModel({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 2048,
        temperature: 0,
        system: buildSummarySystemPrompt(consultType),
        messages: [{ role: 'user', content: Object.keys(note).length ? buildReferralUserMessage(note, '', words) : words }]
      }, creds, arrivedAt, model);
      if (raw?.stop_reason === 'max_tokens') {
        return res.status(502).json({ error: 'response_truncated', detail: 'The summary was cut off. Try again.' });
      }
      const text = (raw?.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('');
      return res.status(200).json({ status: 'done', summary: toothChecked(parseSummary(text), 'this summary', note, said) });
    }

    // The sheet the surgical patient takes home. Built from the corrected note
    // like the referral, and for the same reason: the clinician has already
    // checked it, so the instructions inherit checked content.
    if (body?.kind === 'postop') {
      const note = toldToPatient(body);
      if (!Object.keys(note).length) {
        return res.status(400).json({ error: 'empty_postop_source', detail: 'Draft the note first — the instructions are built from it.' });
      }
      const raw = await invokeModel({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 2048,
        temperature: 0,
        system: buildPostopSystemPrompt(consultType),
        messages: [{ role: 'user', content: buildReferralUserMessage(note, '', buildUserMessage(transcript, pauses, roles, { note: false, parts: partCount })) }]
      }, creds, arrivedAt, model);
      if (raw?.stop_reason === 'max_tokens') {
        return res.status(502).json({ error: 'response_truncated', detail: 'The instructions were cut off. Try again.' });
      }
      const text = (raw?.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('');
      return res.status(200).json({ status: 'done', postop: toothChecked(parsePostop(text), 'this sheet', note, said) });
    }

    // A third product, and the only one built from the CORRECTED note rather
    // than from the transcript alone: the clinician has already read and fixed
    // the note, so the referral inherits checked content instead of re-deriving
    // it from raw speech. Carries no patient identifiers — the referral form
    // already has them, and keeping them out of here is what the DPIA rests on.
    if (body?.kind === 'referral') {
      // The note arrives from the browser, so it is untrusted input: take only
      // the known field keys, only as strings, and cap the length.
      const incoming = body?.note && typeof body.note === 'object' && !Array.isArray(body.note) ? body.note : {};
      const note = {};
      for (const [key] of [...FIELDS, ...DICTATED_FIELDS]) {
        const v = incoming[key];
        if (typeof v === 'string' && v.trim()) note[key] = v.trim().slice(0, 4000);
      }
      // The clinician's PMPR tick: the fixed line, and nothing else.
      if (incoming.pmpr === PMPR_LINE) note.pmpr = PMPR_LINE;
      // The BPE line from the page's grid, as the clinician left it, in exactly
      // the page's format: three codes / three codes (UR UA UL / LR LA LL).
      // Anything else is dropped rather than passed on to the model.
      if (typeof incoming.bpe === 'string' && BPE_LINE.test(incoming.bpe.trim())) {
        note.bpe = incoming.bpe.trim();
      }
      /* The periodontal diagnosis (6 November 2026). The page sends the RECORD
         and not its statement, so what is validated here is membership of the
         published terms rather than the shape of a sentence — a tighter check
         than any regex over prose — and the letter's wording is then built by
         the same function the page and the note use. A part that is not a
         published term is dropped by the cleaner and never reaches the letter. */
      {
        const rec = cleanPerioDiagnosis(incoming.perioDiagnosis);
        if (perioDiagnosisAny(rec)) {
          const line = perioDiagnosisAsText(rec);
          if (line) note.perioDiagnosis = line;
        }
      }
      // The sedation record, as the page's own lines (26 October 2026). Same
      // strictness as the BPE line, for the same reason: this arrives from the
      // browser, so every line must be one of the block's own labels or a
      // numbered increment. Anything else and the whole thing is dropped rather
      // than handed to the model as free text in a clinical letter.
      if (typeof incoming.sedation === 'string' && incoming.sedation.trim()) {
        const labels = new Set(Object.values(SEDATION_LABELS));
        const lines = incoming.sedation.trim().split('\n').map((l) => l.trim()).filter(Boolean);
        const good = lines.length > 0 && lines.length <= 40 && lines.every((l) => {
          const m = /^([^:]{1,40}):\s*(.+)$/.exec(l);
          return !!m && (labels.has(m[1]) || /^Increment \d{1,2}$/.test(m[1]));
        });
        if (good) note.sedation = lines.join('\n').slice(0, 2000);
      }
      /* The three itemised lists (4 November 2026). Run through the same
         cleaners the model's own output goes through rather than trusted:
         this arrives from the browser, and a row that reaches the letter is
         a clinical statement sent outside the practice. The cleaners cap the
         list at 30 rows and each cell at 300 characters, keep only the
         columns the list declares, and accept a source only if it is one of
         the two the tool knows. Anything else is dropped. */
      for (const [key, clean] of [['diagnoses', cleanDiagnoses],
                                  ['optionsOffered', cleanOptionItems],
                                  ['planItems', cleanPlanItems]]) {
        if (!Array.isArray(incoming[key]) || !incoming[key].length) continue;
        const { rows } = clean(incoming[key]);
        if (rows.length) note[key] = rows;
      }
      const context = typeof body?.context === 'string' ? body.context.trim().slice(0, 2000) : '';
      if (!Object.keys(note).length && !context) {
        return res.status(400).json({ error: 'empty_referral_source', detail: 'Draft the note first — the referral is built from it.' });
      }
      const raw = await invokeModel({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 2048,
        temperature: 0,
        system: buildReferralSystemPrompt(consultType),
        messages: [{ role: 'user', content: buildReferralUserMessage(note, context, buildUserMessage(transcript, pauses, roles, { note: false, parts: partCount }), { dictated: body?.dictated !== false }) }]
      }, creds, arrivedAt, model);
      if (raw?.stop_reason === 'max_tokens') {
        return res.status(502).json({ error: 'response_truncated', detail: 'The referral was cut off. Try again.' });
      }
      const text = (raw?.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('');
      return res.status(200).json({ status: 'done', referral: toothChecked(parseReferral(text), 'this letter', note, said, context) });
    }

    const payload = {
      anthropic_version: 'bedrock-2023-05-31',
      // Raised from 4096 when the checklist, dictated fields and implant log
      // were added to the response shape, from 8192 to 16000 on 21 September
      // 2026 for long consultations on the Full length, and to 24000 on
      // 1 January 2027, when the longest test conversation was cut off at 16000.
      // A truncated draft is thrown away whole, so the headroom is worth more
      // than the tokens: they are only spent when the note is that long. At
      // about 117 tokens a second, 24000 is some 205 s of the 300 there are:
      // there is no room for more without lowering RETRY_CUTOFF_MS again.
      max_tokens: 24000,
      temperature: 0,
      system: buildSystemPrompt(consultType, length, style),
      messages: [{ role: 'user', content: buildUserMessage(transcript, pauses, roles, { parts: partCount }) }]
    };

    const askedAt = Date.now();
    const raw = await invokeModel(payload, creds, arrivedAt, model);

    if (raw?.stop_reason === 'max_tokens') {
      return res.status(502).json({
        error: 'response_truncated',
        detail: 'The note came out longer than the limit and was cut off, so nothing was kept. Choose Brief under note length and press Try drafting again.'
      });
    }

    const text = (raw?.content || [])
      .filter((block) => block && block.type === 'text')
      .map((block) => block.text)
      .join('');

    let note = parseNote(text, consultType); // throws on malformed output
    assertShape(note, consultType); // and on output of the wrong shape

    // What the draft left out, asked about once and added (_second.mjs, 2 January 2027).
    // Not where a dictation could not be placed: nothing then says which side of it a
    // line was on. Whatever goes wrong here costs the note nothing.
    const again = { lines: 0, added: [], refused: [], problem: null, ms: 0, inputTokens: 0, outputTokens: 0 };
    if (!dictationRequested || dictationLocated) {
      const from = Date.now();
      try {
        const lines = from - arrivedAt < SECOND_LOOK_UNTIL_MS ? linesToAsk(note, said) : [];
        again.lines = lines.length;
        if (lines.length) {
          const reply = await invokeModel({
            anthropic_version: 'bedrock-2023-05-31',
            max_tokens: 2000,
            temperature: 0,
            system: buildSecondLookSystemPrompt(dictationRequested),
            messages: [{ role: 'user', content: buildSecondLookUserMessage(
              buildUserMessage(transcript, pauses, roles, { note: false, json: false, parts: partCount }), note, lines) }]
          }, creds, -Infinity, model, AbortSignal.timeout(SECOND_LOOK_MS));
          again.inputTokens = Number(reply?.usage?.input_tokens) || 0;
          again.outputTokens = Number(reply?.usage?.output_tokens) || 0;
          if (reply?.stop_reason !== 'max_tokens') {
            const words = (reply?.content || []).filter((b) => b && b.type === 'text').map((b) => b.text).join('');
            const found = readAnswer(words, ['add']);
            const added = readSecondLook(found, lines, said, note, dictationRequested);
            again.refused = (Array.isArray(found.add) ? found.add : [])
              .map((a) => `${a && a.box}: ${a && a.text}`.slice(0, 300))
              .filter((t) => !added.some((a) => t.startsWith(`${a.box}: ${a.text.replace(/\.$/, '')}`)));
            if (added.length) {
              const fuller = parseNote(JSON.stringify(withAdded(readAnswer(text, FIELDS.map(([k]) => k)), note, added)), consultType);
              assertShape(fuller, consultType);
              note = fuller;
              again.added = added.map((a) => `${a.box}: ${a.text}`);
            }
          }
        }
      } catch (e) {
        // The first draft stands. Never the payload in a log: R11.
        again.problem = String((e && e.message) || e).slice(0, 120);
        console.warn('extract: second look not used:', again.problem);
      }
      again.ms = Date.now() - from;
    }
    // Names first: what follows compares words, and "infection" twice is one fact.
    {
      const words = said.map((t) => t.text);
      onlyNamesSaid(note, words);
      findingsApart(note, dictationRequested && dictationLocated);
      withoutRepeats(note);
      anaestheticOnce(note);
      absencesApart(note, words);
      noUnsaidWatching(note, words);
      if (risksExplained(note, words) && !notApplicableFields(consultType).includes('risks')) note.gaps.push('No risks of the treatment were explained.');
    }
    note.gaps = tidyGaps(note.gaps, { dictated: dictationRequested, paused: pauses.length > 0, teeth: note.teeth, parts: partCount });
    for (const q of Array.isArray(note.questions) ? note.questions : []) if (q && typeof q.gap === 'string') q.gap = withoutExamples(q.gap);

    // A tooth that nothing in the recording names (1 January 2027): out of the lists and
    // the rows, out of the wording where it can be, and the dentist is told.
    {
      const warning = takeOutUnsaidTeeth(note, [...FIELDS, ...DICTATED_FIELDS].map(([k]) => k),
        rawParts.flatMap((p) => p.turns.map((t) => String((t && t.text) || ''))));
      if (warning) note.gaps.unshift(warning);
    }

    // The procedure checklist. The model reported what it FOUND; the wording
    // of what it did not find is the clinician's, from _checklists.mjs, so no
    // gap text is ever the model's invention. Appended after the model's own
    // gaps, deduplicated.
    // Kept separate from the model's own gaps. They mean different things: a
    // model gap is "the transcript did not tell me"; a checklist gap is "you
    // did not say this". Merging them into one list would attach the wrong
    // instruction to the wrong kind of gap — see the two leads on the page.
    note.notSaid = checklistGaps(consultType, note.checklist);
    // The checklist says it better, where it has it: "Not offered: leaving the tooth (or why not)."
    if (note.notSaid.some((x) => LEFT_ALONE.test(x))) note.gaps = note.gaps.filter((g) => g !== 'Leaving it alone was not mentioned as an option.');
    delete note.checklist;        // internal; the gaps are the product
    // A first-draft checklist nobody has reviewed yet: the page says so.
    note.checklistDraft = checklistIsDraft(consultType);

    // Dictation was requested but the transcript carried no timings, so the
    // split between conversation and dictation could not be made. Say so
    // loudly: the alternative is a note that presents dictated findings as
    // things said to the patient.
    if (dictationRequested && !dictationLocated) {
      note.gaps.unshift('You pressed Dictate, but the transcript came back without timings, so the ' +
        'dictated part could not be separated from the conversation. Check that nothing you dictated ' +
        'has been recorded as if it were said to the patient.');
    } else if (dictationInexact) {
      note.gaps.unshift('You pressed Dictate part-way through a stretch of speech, so the start of the ' +
        'dictated part could not be placed exactly. Check that nothing said to the patient has been ' +
        'treated as dictated, and nothing dictated as said to the patient.');
    }

    // Dictation only, enforced here and not left to the prompt: with no
    // dictation the model had nothing it was allowed to take the LA log from,
    // so anything in it came from the conversation.
    //
    // The treatment carried out is NOT cleared any more (13 December 2026): it
    // may come from the conversation too ("that's the tooth out"), at Aiden's
    // word, so a treatment record with no dictation is now a legitimate one.
    // The prompt still forbids taking it from anything proposed or planned.
    if (!dictationRequested || !dictationLocated) {
      const had = note.laLog && note.laLog.length;
      note.laLog = [];
      if (had) note.gaps.push('Local anaesthetic rows came back although nothing was dictated, so they were left out: ' +
        'the LA log is taken from your dictation only. Press Record more and dictate it, or add it by hand.');
      // The radiograph report likewise (27 September 2026).
      if (note.radiographs) {
        note.radiographs = null;
        note.gaps.push('Radiograph details came back although nothing was dictated, so they were left out: the radiograph ' +
          'report is taken from your dictation only. Press Record more and dictate it.');
      }
      // And the sedation record (26 October 2026). Anything here with no
      // dictation came out of the conversation — which on a sedation
      // appointment is the discussion BEFORE sedation, not what was then
      // given. Recording that as a sedation record would be a false record of
      // drugs administered, so it goes, loudly.
      if (note.sedation) {
        note.sedation = null;
        note.gaps.push('Sedation details came back although nothing was dictated, so they were left out: the sedation ' +
          'record is taken from your dictation only, never from the discussion. Press Record more and dictate it, ' +
          'or fill the block in by hand.');
      }
    }

    // A page from before 27 September 2026 (a tab left open over a deploy)
    // knows neither field and would drop them silently. For it, they are
    // written into the plan instead, labelled, so nothing dictated is lost.
    const features = Array.isArray(body?.features) ? body.features : [];

    /* Which fields this kind of appointment does not have (31 October 2026).
       The server has always known: assertShape skips them when listing gaps,
       because "listing it told the clinician to check for something that was
       never due". The PAGE did not know, so it went on rendering each of them
       as "Not captured" — a claim that something is missing from the record.
       On a routine recall that is four of them in one section, contradicting
       the gap list directly above. Sent so the two can agree. */
    note.notApplicable = notApplicableFields(consultType);

    // The itemised lists (28 October 2026). A row can only claim to have been
    // dictated if there WAS a dictation. With none, the claim is impossible, so
    // the source is emptied rather than believed — the page then shows the row
    // as unplaceable instead of silently presenting it as discussed, which is
    // the error that matters.
    {
      const stray = [];
      for (const key of ['diagnoses', 'planItems', 'optionsOffered']) {
        for (const row of (Array.isArray(note[key]) ? note[key] : [])) {
          if (row.source === 'dictated' && (!dictationRequested || !dictationLocated)) {
            row.source = null;
            stray.push(key);
          }
        }
      }
      if (stray.length) {
        const where = stray.includes('diagnoses')
          ? (stray.some((k) => k !== 'diagnoses') ? 'the diagnosis and treatment lists' : 'the diagnosis list')
          : 'the treatment list';
        note.gaps.push(`Rows in ${where} came back marked as dictated, but nothing was dictated in this ` +
          'recording. They are shown without a source: check each one before you paste, and mark it yourself.');
      }
    }

    // The sedation record (26 October 2026). A page that does not know the
    // block would drop it silently, so it is folded into the treatment carried
    // out, labelled. This runs BEFORE the treatment fallback below on purpose:
    // a page old enough not to know 'treatment' does not know 'sedation'
    // either, and chaining this way carries the merged text on into the plan
    // rather than writing a field that page cannot render.
    if (!features.includes('sedation')) {
      const lines = sedationAsLines(note.sedation);
      if (lines.length) {
        note.treatmentToday = [
          typeof note.treatmentToday === 'string' ? note.treatmentToday.trim() : '',
          'Sedation given:',
          ...lines
        ].filter(Boolean).join('\n');
      }
      delete note.sedation;
    } else if (sedationAny(note.sedation)) {
      // Clinical content nobody has reviewed yet: the page says so under it,
      // exactly as it does for a first-draft checklist.
      note.sedationDraft = SEDATION_DRAFT;
    }

    // The itemised lists, for a page that does not know them (28 October 2026).
    // The rows are NOT flattened into one field: a discussed row goes to the
    // conversation fields and a dictated row to the plan, because folding both
    // into one would hand an older page a dictated proposal dressed as part of
    // the consent discussion. That separation is the point of the lists.
    /* A page that does not know the diagnosis list (29 October 2026). Its rows
       go into the examination, which is the findings field they belong beside,
       each group saying which source it came from. The examination carries a
       "Dictated" tag on such a page, which is why the discussed rows are
       labelled in the text itself rather than merged in silently: an older page
       must not show something said to the patient as having been dictated. */
    /* The periodontal diagnosis, for a page that does not know the block
       (6 November 2026). It goes into the examination, which is the findings
       field it belongs beside, labelled, rather than being dropped silently:
       the diagnosis is the reason a perio appointment was recorded. */
    if (!features.includes('periodiag')) {
      const line = perioDiagnosisAsText(note.perioDiagnosis);
      if (line) {
        note.examination = [
          typeof note.examination === 'string' ? note.examination.trim() : '',
          `Periodontal diagnosis: ${line}`
        ].filter(Boolean).join('\n');
      }
      delete note.perioDiagnosis;
    }

    if (!features.includes('diagnoses')) {
      const rows = Array.isArray(note.diagnoses) ? note.diagnoses : [];
      const lines = (rs) => rs.map((r, i) => `${i + 1}. ${itemAsText(r, DIAG_ITEM_FIELDS, DIAG_ITEM_LABELS)}`)
        .filter((l) => l.length > 3);
      const add = (head, ls) => {
        if (!ls.length) return;
        note.examination = [
          typeof note.examination === 'string' ? note.examination.trim() : '', head, ...ls
        ].filter(Boolean).join('\n');
      };
      add('Diagnosis, itemised (discussed with the patient):', lines(rows.filter((r) => r.source === 'discussed')));
      add('Diagnosis, itemised (dictated):', lines(rows.filter((r) => r.source === 'dictated')));
      add('Diagnosis, itemised (source not known):', lines(rows.filter((r) => r.source !== 'discussed' && r.source !== 'dictated')));
      delete note.diagnoses;
    }

    if (!features.includes('items')) {
      const lines = (rows, cols, labels) => rows.map((r, i) => `${i + 1}. ${itemAsText(r, cols, labels)}`).filter((l) => l.length > 3);
      const plan = Array.isArray(note.planItems) ? note.planItems : [];
      const opts = Array.isArray(note.optionsOffered) ? note.optionsOffered : [];
      const said = (rows) => rows.filter((r) => r.source === 'discussed');
      const dict = (rows) => rows.filter((r) => r.source === 'dictated');
      const join = (field, head, ls) => {
        if (!ls.length) return;
        note[field] = [typeof note[field] === 'string' ? note[field].trim() : '', head, ...ls].filter(Boolean).join('\n');
      };
      join('proposed', 'Proposed, itemised:', lines(said(plan), PLAN_ITEM_FIELDS, PLAN_ITEM_LABELS));
      join('alternatives', 'Options offered, itemised:', lines(said(opts), OPTION_ITEM_FIELDS, OPTION_ITEM_LABELS));
      join('plan', 'Proposed, itemised (dictated):', lines(dict(plan), PLAN_ITEM_FIELDS, PLAN_ITEM_LABELS));
      join('plan', 'Options, itemised (dictated):', lines(dict(opts), OPTION_ITEM_FIELDS, OPTION_ITEM_LABELS));
      delete note.planItems;
      delete note.optionsOffered;
    }

    if (!features.includes('treatment')) {
      const extra = [];
      if (typeof note.treatmentToday === 'string' && note.treatmentToday.trim()) extra.push(`Treatment carried out today: ${note.treatmentToday.trim()}`);
      (note.laLog || []).forEach((r, i) => {
        const cells = LA_LOG_FIELDS.filter((k) => r[k]).map((k) => `${k} ${r[k]}`);
        if (cells.length) extra.push(`LA ${i + 1}: ${cells.join(', ')}`);
      });
      if (extra.length) note.plan = [typeof note.plan === 'string' ? note.plan.trim() : '', ...extra].filter(Boolean).join('\n');
      delete note.treatmentToday;
      delete note.laLog;
    }

    // The same for the radiograph report: a page that does not know it gets it
    // at the head of the radiographic findings, labelled.
    if (!features.includes('radiographs')) {
      const r = note.radiographs;
      if (r) {
        const lines = [];
        if (r.views) lines.push(`Views: ${r.views}`);
        if (r.justification) lines.push(`Justification: ${r.justification}`);
        if (r.quality) lines.push(`Image quality: ${r.quality === 'A' ? 'A (diagnostically acceptable)' : 'N (not acceptable)'}`);
        if (r.fault) lines.push(`Fault, cause and repeat: ${r.fault}`);
        const findings = typeof note.radiographicFindings === 'string' ? note.radiographicFindings.trim() : '';
        if (findings) lines.push(`Report: ${findings}`);
        if (lines.length) note.radiographicFindings = lines.join('\n');
      }
      delete note.radiographs;
    }

    // Money under the wrong heading (28 October 2026). Raised whatever the
    // consult type says about costs applying — a note that quotes prices while
    // reporting no cost discussion is wrong on every kind of appointment.
    // Unshifted, not pushed: it is about a Montgomery field and belongs where
    // the clinician will see it first.
    {
      const where = misplacedMoney(note);
      if (where.length) {
        note.gaps.unshift(
          `Costs discussed is empty, but figures that look like prices appear in ${where.join(', ')}. ` +
          'Check whether the cost discussion belongs in the costs field before you paste.'
        );
      }
    }

    // Last, once every gap is in the list: a question must answer one of them.
    note.questions = cleanQuestions(note.questions, note.gaps, consultType);

    if (checking) {
      const used = raw.usage || {};
      return res.status(200).json({ status: 'done', note, run: {
        model: nameOf(model.id), place: placeOf(model.id, REGION), effort: model.effort,
        instructions: instructionsId(),
        ms: Date.now() - askedAt,
        inputTokens: (Number(used.input_tokens) || 0) + again.inputTokens,
        outputTokens: (Number(used.output_tokens) || 0) + again.outputTokens,
        // What was added and what was turned down, in full: these conversations are made up.
        again: { lines: again.lines, added: again.added, refused: again.refused, problem: again.problem, ms: again.ms }
      } });
    }
    return res.status(200).json({ status: 'done', note });
  } catch (err) {
    // Never log payloads — R11. Message only.
    console.error('extract failed:', err && err.message);
    // On a model check the reader is the admin, and what AWS said is the answer
    // they came for. On a real draft it is a clinician with a patient waiting:
    // they are told what to do, and AWS's words stay in the log.
    if (checking && err && err.refused) {
      return res.status(502).json({
        error: 'model_refused',
        detail: explainRefusal(err.refused.status, err.refused.words),
        aws: `${err.refused.status}: ${err.refused.words}`.slice(0, 400)
      });
    }
    if (err && err.refused && modelIsShut(err.refused.status, err.refused.words)) {
      return res.status(502).json({
        error: 'model_unavailable',
        detail: 'The AI model behind AI Notes is not available, so it cannot draft anything at the moment. Trying again will not help. Write this note by hand, and tell the person who looks after AI Notes.'
      });
    }
    if (err && err.declined) {
      return res.status(502).json({
        error: 'model_declined',
        detail: 'The AI model declined to answer this one. Try drafting again. If it declines a second time, write this note by hand.'
      });
    }
    return res.status(502).json({
      error: 'extraction_failed',
      detail: String((err && err.message) || 'unknown error').slice(0, 1600)
    });
  }
}

/* asText lays out a list or an object of strings as text; see _prompt.mjs. */
function assertShape(note, consultType) {
  // The same fields parseNote leaves out of its blank check. A recall's
  // `risks: []` is not a risk left blank, it is a field that does not apply;
  // listing it told the clinician to check for something that was never due.
  const skip = new Set(notApplicableFields(consultType));
  for (const [key, label] of [...FIELDS, ...DICTATED_FIELDS]) {
    const v = note[key];
    if (v === null || v === undefined) continue;
    if (typeof v === 'string') continue;
    const laid = asText(v);
    if (laid === undefined) {
      throw new Error(`Field "${key}" (${label}) came back as ${Array.isArray(v) ? 'an array' : typeof v}, not text`);
    }
    note[key] = laid;
    // Laid out as nothing (an empty list, say): blank, so it must be listed.
    if (laid === null && !skip.has(key)) note.gaps.push(`${label}: left blank in the draft; check whether it came up`);
  }
  if (!Array.isArray(note.gaps)) throw new Error('gaps is not an array');
  note.gaps = note.gaps.map((g) => {
    if (typeof g === 'string') return g;
    const laid = asText(g);
    if (typeof laid === 'string') return laid.replace(/\n/g, '; ');
    throw new Error(`A gap came back as ${typeof g}, not text`);
  });
}

/* ---------- Bedrock ---------- */

/* `arrivedAt` is when the request came in, which decides whether there is time to try
   again; -Infinity is "never". `signal` gives up on an answer that is taking too long. */
async function invokeModel(payload, creds, arrivedAt = Date.now(), model = LIVE, signal = undefined) {
  const host = `bedrock-runtime.${REGION}.amazonaws.com`;

  // TWO different paths, deliberately. This is the whole subtlety of SigV4 here.
  //
  // The canonical string's path must be the ESCAPED FORM of the path actually
  // sent — escaped, not identical. So the request goes out with a raw colon and
  // the signature is computed over the percent-encoded version.
  //
  // Confirmed against what Bedrock itself returns on a mismatch:
  //   The Canonical String for this request should have been
  //   'POST
  //   /model/eu.anthropic.claude-sonnet-4-5-20250929-v1%3A0/invoke
  //
  // Getting this wrong is silent until a model id contains a colon. Claude 5
  // ids (eu.anthropic.claude-opus-5) have no special characters, so encoding was
  // a no-op and any of the three variants appeared to work. The dated ids on
  // earlier models (…-v1:0) are what expose it.
  //
  // Both of the obvious wrong answers fail:
  //   send %3A, sign %3A  -> AWS receives %3A, escapes again, expects %253A
  //   send :,    sign :    -> AWS escapes to %3A, we signed :
  const wirePath = `/model/${model.id}/invoke`;
  const canonicalPath = `/model/${encodeURIComponent(model.id)}/invoke`;
  const bodyText = JSON.stringify(fitRequest(payload, model));

  const headers = await signRequest({
    method: 'POST',
    host,
    path: canonicalPath,
    body: bodyText,
    region: REGION,
    service: SERVICE,
    creds,
    extraHeaders: { 'content-type': 'application/json', accept: 'application/json' }
  });

  // A busy or briefly unavailable service used to fail the draft outright, and
  // the clinician had to press Try drafting again. Now it is retried here: up
  // to two more attempts, 2 s then 6 s apart, and only for the answers that
  // mean "try again" (throttled, 5xx, or no answer at all). A refusal about the
  // request itself (4xx other than 429) is not retried: it would fail the same
  // way. Each attempt is signed afresh, because the signature carries the time.
  //
  // But only while there is time for the retry to finish. A long draft that
  // failed at 250 s used to be retried anyway; the function was stopped at
  // 300 s, and the page got a bare 504 with no JSON in place of the real error.
  // After RETRY_CUTOFF_MS the first failure is reported as it is: the longest
  // draft takes about 205 s, and 80 s plus a wait still leaves that.
  const RETRY = new Set([429, 500, 502, 503, 504]);
  const waits = [2000, 6000];
  const RETRY_CUTOFF_MS = 80_000;
  const timeToRetry = (attempt) =>
    attempt < waits.length && Date.now() - arrivedAt + waits[attempt] <= RETRY_CUTOFF_MS;
  let r;
  for (let attempt = 0; ; attempt++) {
    const h = attempt === 0 ? headers : await signRequest({
      method: 'POST', host, path: canonicalPath, body: bodyText, region: REGION, service: SERVICE, creds,
      extraHeaders: { 'content-type': 'application/json', accept: 'application/json' }
    });
    try {
      r = await ask(`https://${host}${wirePath}`, { method: 'POST', headers: h, body: bodyText, ...(signal ? { signal } : {}) });
    } catch (e) {
      if (timeToRetry(attempt)) { await sleep(waits[attempt]); continue; }
      throw new Error('Could not reach the drafting service: ' + String((e && e.message) || e).slice(0, 200));
    }
    if (r.ok || !RETRY.has(r.status) || !timeToRetry(attempt)) break;
    console.warn('extract: bedrock', r.status, '- retrying');
    await sleep(waits[attempt]);
  }
  if (!r.ok) {
    // Generous limit on purpose. On a signature mismatch AWS returns the exact
    // canonical string it expected, which is the fastest way to find the
    // difference — and truncating at 300 characters threw that away twice.
    //
    // But that canonical string carries the x-amz-security-token header, and
    // this body used to go back to the browser whole, and into the log. It now
    // goes only to the log, with anything that looks like a credential
    // redacted; the page is told the status and nothing else.
    const detail = (await r.text().catch(() => '')).slice(0, 1500);
    const safe = redactCredentials(detail);
    console.error(`extract: bedrock ${r.status}:`, safe);
    const failed = new Error(`bedrock ${r.status}: the drafting service returned an error`);
    // For the model check, and for telling "this model has been shut" from
    // "try again". Never sent to the page on a real draft.
    failed.refused = { status: r.status, words: awsWords(safe) };
    throw failed;
  }
  const answer = await r.json();
  // The newer models can decline a request, with a 200 and nothing to read. Said
  // as what it is, not as "did not return valid JSON".
  if (answer && answer.stop_reason === 'refusal') {
    const declined = new Error('the model declined the request');
    declined.declined = true;
    throw declined;
  }
  return answer;
}

// The sentence in an AWS error body, which is {"message": "..."} or, now and
// then, {"Message": "..."} or plain text.
function awsWords(text) {
  try {
    const o = JSON.parse(text);
    const m = o && (o.message || o.Message);
    if (typeof m === 'string') return m.slice(0, 400);
  } catch { /* plain text */ }
  return String(text).slice(0, 400);
}

// The session token's value, the access key id in a Credential= scope, a
// Signature=, and any bare AWS access key id. The shape of the request stays
// readable; the secrets do not.
export function redactCredentials(text) {
  return String(text)
    .replace(/(x-amz-security-token\s*[:=]\s*)[^\s'",;&]+/gi, '$1[redacted]')
    .replace(/(Credential=)[^\s'",;&]+/gi, '$1[redacted]')
    .replace(/(Signature=)[^\s'",;&]+/gi, '$1[redacted]')
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g, '[redacted]');
}

/* ---------- helpers ---------- */

// Word timings from transcribe.mjs, where the turn carries them. From the
// browser, so untrusted: only offsets inside this turn's text, with a time.
/**
 * The transcript the model reads, built from one recording or several.
 *
 * For each recording: its turns in order, each as "[label] text", with a line
 * placed where each pause fell and where Dictate was pressed. Recordings after
 * the first are introduced by a SEPARATE RECORDING line and have their speaker
 * labels prefixed (R2-S1 ...), because each transcription job numbers its own
 * speakers from S1 and nothing makes the second job's S1 the first job's S1.
 *
 * Returns null when there is nothing to draft from.
 */
function buildTranscript(rawParts) {
  const MARKER = '[DICTATION \u2014 the clinician alone, after the patient left. Everything below is dictated to the record, not conversation.]';
  const hasWords = (s) => /[\p{L}\p{N}]/u.test(s);
  const lines = [];
  const said = [];            // the same words with nothing in between: who, and which side of a dictation
  const markLines = new Set();
  const allPauses = [];
  let budget = MAX_TURNS;
  let dictationRequested = false, dictationLocated = true, dictationInexact = false;

  rawParts.forEach((part, pi) => {
    const count = rawParts.length;
    const prefix = pi === 0 ? '' : `R${pi + 1}-`;
    if (pi > 0) {
      const m = partMarker(pi + 1, count);
      markLines.add(m);
      lines.push(m);
    }
    const turns = part.turns.slice(0, Math.max(0, budget));
    budget -= turns.length;

    // Where the clinician paused. Shapes the prompt so the note cannot assert a
    // sequence across unrecorded time. Bounded and sanitised like everything else.
    const pauses = Array.isArray(part.pauses)
      ? part.pauses
          .filter((p) => p && Number.isFinite(p.forMs) && Number.isFinite(p.atRecordedMs) && p.forMs > 1000)
          .slice(0, 20)
          .map((p) => ({ atRecordedMs: Math.max(0, p.atRecordedMs), forMs: Math.max(0, p.forMs) }))
      : [];
    allPauses.push(...pauses);

    // Where the clinician pressed Dictate, in seconds into the RECORDING. The
    // file's timeline is recorded time (paused time does not exist in it), and
    // Speechmatics gives each turn a start time on that same timeline, so the
    // marker goes in front of the first turn that starts at or after it.
    const dictationFromS = Number.isFinite(part.dictationFromS) && part.dictationFromS >= 0
      ? Number(part.dictationFromS) : null;
    if (dictationFromS !== null) dictationRequested = true;

    // Each pause goes into the transcript the same way, as a line of its own
    // where it fell: the model reads lines, not times. In recording order; at
    // the same point, the pause before the dictation (sort is stable).
    const marks = [
      ...pauses.map((p) => ({ atS: p.atRecordedMs / 1000, line: pauseMarker(p.forMs), dictation: false })),
      ...(dictationFromS !== null ? [{ atS: dictationFromS, line: MARKER, dictation: true }] : [])
    ].sort((a, b) => a.atS - b.atS);
    marks.forEach((m) => markLines.add(m.line));
    let next = 0;               // the first marker not yet placed
    let dictated = false;
    const place = (m) => { lines.push(m.line); if (m.dictation) dictated = true; };
    const say = (speaker, text) => { lines.push(`[${speaker}] ${text}`); said.push({ speaker, text, dictated }); };
    let sawTimes = false;

    for (const t of turns) {
      const text = String(t && t.text || '').trim();
      // Skip only turns with nothing in them. A length cut-off (this was once
      // "<= 5 characters") silently removed "Yes.", "No.", "Okay." and "Sure."
      // — in a consent discussion, very often the patient's actual answer. A
      // dropped "No." reads to the model as the clinician carrying straight on.
      if (!hasWords(text)) continue;
      const own = String(t.speaker || 'UU');
      const speaker = /^(S\d{1,2}|UU)$/.test(own) ? prefix + own : prefix + 'UU';
      const start = Number.isFinite(t.start) ? t.start : null;
      const end = Number.isFinite(t.end) ? t.end : null;
      if (start !== null) sawTimes = true;
      while (next < marks.length && start !== null && start >= marks[next].atS) place(marks[next++]);

      // A marker that falls INSIDE this turn: speech runs on across the Dictate
      // press or the pause. Split the turn at the first word starting at or
      // after it, where the word timings came with the turn. Without them, the
      // marker goes in front of the whole turn: for the dictation that is the
      // side that never presents dictated findings as said to the patient, and
      // it is said in the gaps, because it can move the end of the
      // conversation along with it.
      const words = wordStarts(t.words, text);
      let from = 0;
      while (next < marks.length && start !== null && end !== null && marks[next].atS < end) {
        const m = marks[next];
        if (words) {
          const w = words.find((x) => x.at >= from && x.start >= m.atS);
          if (!w) break;   // every word left began before it: it goes before the next turn
          const head = text.slice(from, w.at).trim();
          if (hasWords(head)) say(speaker, head);
          from = w.at;
        } else if (m.dictation) {
          dictationInexact = true;
        }
        place(m);
        next++;
      }
      const rest = text.slice(from).trim();
      if (hasWords(rest)) say(speaker, rest);
    }
    // Dictate pressed, or a pause taken, after every turn had started (e.g. no
    // speech after): still say so, so the model does not look for dictation
    // that is not there.
    if (sawTimes) while (next < marks.length) place(marks[next++]);
    if (dictationFromS !== null && !sawTimes) dictationLocated = false;
  });

  const transcript = lines.join('\n');
  if (!transcript || lines.every((l) => markLines.has(l))) return null;
  return { transcript, said, pauses: allPauses, dictationRequested, dictationLocated, dictationInexact };
}

function wordStarts(words, text) {
  if (!Array.isArray(words)) return null;
  const out = words.filter((w) => w && Number.isInteger(w.at) && w.at >= 0 && w.at < text.length && Number.isFinite(w.start));
  return out.length ? out : null;
}

// Overridable so the tests do not wait for real seconds.
export const _retry = { sleepMs: null };
const sleep = (ms) => new Promise((res) => setTimeout(res, _retry.sleepMs === null ? ms : _retry.sleepMs));

async function readJson(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  // Already parsed to a string by the platform; the stream is spent.
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return null; }
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(text); } catch { return null; }
}
