/**
 * AI Notes — extraction prompt
 * oralsurgeryassess.com/ai-notes/
 *
 * Deploy to: api/_prompt.mjs   (see note on file extension in HANDOFF-NOTES.md)
 * The underscore prefix keeps this off Vercel's route table.
 *
 * This is the file you will change most. Everything else is plumbing.
 */

import { checklistFor } from './_checklists.mjs';
import { teethIn, toFdi } from './_teeth.mjs';

/* ------------------------------------------------------------------ *
 * Consult types
 * Emphasis hints only. The spine never changes.
 * ------------------------------------------------------------------ */

export const CONSULT_TYPES = {
  'third-molar': {
    label: 'Third molar surgery',
    emphasis:
      'Surgical removal of a wisdom tooth. Expect a specific discussion of nerve ' +
      'injury (lip, chin, tongue), the alternative of coronectomy or leaving the ' +
      'tooth, sedation options, and post-operative course. Capture exactly which ' +
      'risks the clinician named and whether temporary and permanent were distinguished. ' +
      'RADIOGRAPHS: where the clinician dictates radiographic findings, record the ' +
      'specific signs they named, in their words, rather than summarising them as ' +
      '"close to the nerve". The signs that matter are the relationship of the roots ' +
      'to the inferior alveolar canal — darkening of the root where the canal crosses ' +
      'it, interruption or loss of the canal\'s white lines, diversion or deflection ' +
      'of the canal, narrowing of the canal or of the root, a bifid root apex — ' +
      'together with the impaction (mesioangular, distoangular, horizontal, vertical), ' +
      'the depth, and the root morphology. Record only the signs actually named. Do ' +
      'NOT infer a sign from a warning, and do NOT infer a warning from a sign.',
  },
  'implant-consult': {
    label: 'Implant consult',
    emphasis:
      'Planning discussion for a dental implant. Expect staging and timeline, the ' +
      'possible need for grafting or a sinus lift, failure and peri-implantitis, ' +
      'maintenance for life, the full cost including the crown, any guarantee, and ' +
      'the alternatives of a denture, a bridge, or leaving the space. ' +
      'RADIOGRAPHS: where radiographic or CBCT findings are dictated, record the ' +
      'specific measurements and relationships named — available bone height and ' +
      'width, the position of the inferior alveolar canal or the mental foramen for ' +
      'a lower site, the sinus floor and any residual height for an upper one, bone ' +
      'quality, and the proximity of adjacent roots. Take the figures exactly as ' +
      'dictated and never round or convert them.',
  },
  'implant-surgery': {
    label: 'Implant surgery',
    emphasis:
      'The surgical appointment. The conversation is usually brief — re-confirming consent, ' +
      'post-operative instructions, review — and the substance is DICTATED by the clinician ' +
      'afterwards. The implant log in particular: system, diameter, length and LOT NUMBER per ' +
      'implant, and which site each went into. Those numbers are traceability and a device-safety ' +
      'notice turns on them, so take every one exactly as said and never infer, complete or tidy ' +
      'one. Expect also the flap, any bone removed or grafted, primary stability or insertion ' +
      'torque, a cover screw or healing abutment, sutures, and whether the implant was buried or ' +
      'left exposed. Expect the post-operative instructions and the review arrangement.',
  },
  'exam-recall': {
    label: 'Exam / recall',
    // A routine examination contains no consent discussion. There is no
    // procedure being weighed, so there are no alternatives, no material risks
    // and no decision — those fields are INAPPLICABLE, not missing, and must not
    // demand a gap. Getting this wrong made every recall fail to draft at all.
    // patientFactors joined in September 2026: it is defined as what makes a
    // RISK material to this patient, and a recall names no risks. The model
    // drew the same conclusion and left the key out altogether, which failed
    // every such recall at parseNote, deterministically.
    notApplicable: ['proposed', 'alternatives', 'risks', 'benefits', 'costs', 'patientFactors', 'decision'],
    emphasis:
      'A recall often contains no consent discussion: nothing proposed, no alternatives weighed, no risks or benefits named, nothing said about cost, no decision taken. WHERE THAT IS SO, leave those fields (proposed, alternatives, risks, benefits, costs, patientFactors, decision) null and do NOT add gaps for them — they do not apply to this kind of appointment. ' +
      'Those fields are NOT switched off for a recall. If any of it did happen — a treatment proposed, options weighed, a price or an estimate given, a decision taken or deferred — fill that field from what was said, exactly as on any other appointment. An empty field here means it did not happen; it NEVER means it happened and belongs somewhere else. Never move a cost, an option or a decision into another field (informationGiven above all) because the appointment is a recall: that produces a note saying costs were not discussed while quoting prices a line below, which is a false record. ' +
      'The same applies to planItems and optionsOffered. Examining and then setting out the course of treatment is ordinary at a recall, so fill both lists whenever treatment was proposed or options were weighed. Nothing about this appointment type exempts them. ' +
      'The diagnosis list is the same in one direction only: a recall is where findings are most often charted tooth by tooth, so record every diagnosis the clinician actually stated. It does NOT loosen the rule against inferring one. An examination that found nothing wrong yields an empty diagnoses array, and a filling proposed without a stated reason yields no diagnosis row for that tooth. ' +
      'The other fields still apply to a recall — reason for attendance, medical history, the patient\'s own questions, information given and next step: if one of those is empty, leave it null AND add a gaps entry for it, as usual. ' +
      'Routine examination. Expect findings, oral hygiene advice, lifestyle advice ' +
      '(smoking, alcohol, diet), radiographic justification, and a recall interval.',
  },
  restorative: {
    label: 'Restorative',
    emphasis:
      'A restorative appointment, which at this practice is usually treatment being CARRIED OUT ' +
      'rather than planned. Expect the material used, the tooth and the surfaces, and what was ' +
      'found on removing the old restoration or the caries — including proximity to the pulp, a ' +
      'pulp exposure, or a lining placed. Expect discussion of how long it may last, that it may ' +
      'need redoing, sensitivity afterwards, and that the tooth may still need root canal treatment ' +
      'or extraction later. ' +
      'The clinician re-consents at the treatment appointment, so the consent fields apply here ' +
      'exactly as on a consultation and are not optional. Never infer the material, the surfaces or ' +
      'the shade: take them as said.',
  },
  'denture-consult': {
    label: 'Denture consult',
    emphasis:
      'A consultation about a removable denture, complete or partial. ' +
      'Expect discussion of what ' +
      'the denture is made of, the alternatives (a bridge, implants, or accepting the ' +
      'gap), the adaptation period, how firm it will be — particularly for a lower ' +
      'complete denture — sore spots and adjustment visits, the ridge shrinking so it ' +
      'will need relining or remaking, the effect of a partial denture on the remaining ' +
      'teeth, the stages and number of visits, and the cost including any remake. ' +
      'Capture what was said about how the denture will FEEL, and what it will and will ' +
      'not do, as precisely as you would capture a surgical risk: that is the substance ' +
      'of a denture discussion and it is where the record usually falls short. Record ' +
      'the shade, tooth position or material only as stated, and never a stage, a visit ' +
      'count or a timescale that was not said.',
  },
  'denture-stage': {
    label: 'Denture stage',
    // A construction or maintenance visit, not a consultation. Nothing is being
    // weighed, so the consent fields are INAPPLICABLE rather than missing —
    // exactly as for a routine recall. Without this, a five-minute ease
    // demanded ten blank-field gaps on top of a nineteen-item consent list.
    // They may still be FILLED if something was in fact discussed; what this
    // switches off is the demand for a gap when they are empty.
    notApplicable: ['proposed', 'alternatives', 'risks', 'benefits', 'costs', 'patientFactors', 'decision'],
    emphasis:
      'A stage in making or maintaining a removable denture — impressions, the try-in, ' +
      'the fitting, an adjustment or ease, or a reline. This is a RECORD of a visit, not ' +
      'a consent discussion: expect the stage reached, what was done, the state of the ' +
      'tissues under the denture, where it was rubbing and what was eased or adjusted, ' +
      'what the patient said about comfort, fit, eating, speech or appearance, and the ' +
      'next stage. Capture the shade, tooth position, material or impression material ' +
      'only as stated. The consent fields are usually empty at a visit like this, and ' +
      'that is the normal shape of the appointment, not something missing. But if a ' +
      'price was quoted, an option weighed or a decision taken, put it in its own field ' +
      '(costs, proposed, alternatives, decision) exactly as on any other appointment — ' +
      'never in informationGiven, and never left out because this is only a stage.',
  },
  perio: {
    label: 'Perio',
    emphasis:
      'A periodontal appointment. Expect the diagnosis in the words used, what was done — scaling, ' +
      'root surface debridement, which sextants or teeth, under what anaesthetic — and the oral ' +
      'hygiene instruction given, in detail, because that instruction IS the treatment as much as ' +
      'the instrumentation. Expect smoking and diabetes where they were raised, that the outcome ' +
      'depends substantially on the patient, that treatment stabilises rather than cures, and that ' +
      'teeth may still be lost. Expect a re-evaluation interval and a maintenance interval. ' +
      'Take BPE codes or pocket depths ONLY as stated, and never work one out from anything else.',
  },
  endo: {
    label: 'Endo',
    emphasis:
      'Root canal treatment. Expect discussion of the chance of success and that it is not certain, ' +
      'how many visits are likely, pain or a flare-up between visits, the alternative of extraction, ' +
      'and that a definitive restoration — often a crown — is needed afterwards or the tooth may ' +
      'fracture. Expect mention of a file separating, a perforation, or the tooth proving ' +
      'untreatable, where those were raised. ' +
      'Capture which tooth, which canals and what was done ONLY as stated. Never infer a working ' +
      'length, a number of canals or a stage reached from the fact that endodontic treatment ' +
      'happened.',
  },
  'extraction-surgery': {
    label: 'Extraction / surgery',
    emphasis:
      'A surgical extraction. Expect which tooth, the approach — a flap, bone removal, sectioning, ' +
      'sutures — and what was found. Expect the specific risks the clinician named: pain, swelling ' +
      'and bruising, bleeding, infection or dry socket, damage to adjacent teeth or restorations, a ' +
      'root fracturing or being left, and for a lower tooth altered sensation of the lip, chin or ' +
      'tongue, or for an upper back tooth the sinus. Expect the post-operative course and the ' +
      'aftercare given, including when to seek help. ' +
      'CAPTURE EXACTLY WHICH RISKS WERE NAMED AND DO NOT GENERALISE. A risk the clinician did not ' +
      'mention must not appear because it usually would, and a risk named for one tooth must not be ' +
      'written as though it were named for another.',
  },
  emergency: {
    label: 'Emergency',
    emphasis:
      'An unplanned appointment for a problem. Expect a focused history — where the pain is, how ' +
      'long it has been there, what makes it worse, whether it wakes them, whether there is ' +
      'swelling — and the examination of the problem area. Expect what was done TODAY as immediate ' +
      'management (a dressing, an extirpation, drainage, an extraction, a prescription) and, ' +
      'separately, the plan for definitive treatment another day. Expect any red flag that was ' +
      'raised: spreading swelling, difficulty swallowing or breathing, the eye closing, systemic ' +
      'upset, trismus. ' +
      'If an antibiotic or an analgesic was prescribed, take the drug, dose and duration exactly as ' +
      'said and never supply one. The discussion may be short and the record correspondingly thin; ' +
      'that is the shape of the appointment, not something missing.',
  },
  'treatment-plan': {
    label: 'Treatment plan consult',
    emphasis:
      'A planning appointment, where the whole point is what was offered and what was chosen. ' +
      'Alternatives and costs are usually the SUBSTANCE here, not an afterthought: expect several ' +
      'courses compared, what each involves, what each costs, what happens if nothing is done, the ' +
      'order treatment would be carried out in, and how long it would take. Expect time to think it ' +
      'over to be offered, and a written estimate or plan to be given or promised. ' +
      'Every figure of money belongs in costs, however it arose. A course the clinician advised ' +
      'AGAINST is still an alternative that was offered: record it, with what was said about it.',
  },
  sedation: {
    label: 'Sedation',
    emphasis:
      'The sedation appointment itself. This type carries the SEDATION RECORD, the most structured ' +
      'output in this tool, so what was said about the episode matters more here than anywhere ' +
      'else. Expect the technique and the agent, the cannula site, doses given and when, how the ' +
      'patient responded, oxygen and monitoring, any reversal agent, recovery, the discharge ' +
      'criteria met, and that a responsible escort was present and took them home. Expect the ' +
      'pre-operative checks too — fasting as instructed, fitness on the day, escort arrangements ' +
      'confirmed — and the post-operative instructions given. ' +
      'Take every drug, dose, time and observation EXACTLY as said and never supply one that was ' +
      'not: a dose nobody stated is the most dangerous thing this note could contain. Record the ' +
      'escort by relationship only, never by name. Consent for sedation is normally taken at the ' +
      'pre-assessment rather than here, so the consent fields may be thin — but if anything was ' +
      'proposed, weighed, priced or decided on the day, put it in its own field as usual.',
  },

  /* Added 31 October 2026, once the tool was in real clinical use and the
     clinician asked for them. */
  'post-op': {
    label: 'Post-op review',
    /* A review after surgery is a RECORD of healing, not a consent discussion,
       so the consent fields are inapplicable rather than missing — the same
       shape as a recall or a denture stage. The clinician re-consents at the
       treatment appointment, and this is not one. If a complication DOES turn
       into new treatment, the fields below still fill exactly as on any other
       appointment; what this switches off is the demand for a gap when they
       are empty. */
    notApplicable: ['proposed', 'alternatives', 'risks', 'benefits', 'costs', 'patientFactors', 'decision'],
    emphasis:
      'A review after surgery. This is a RECORD of how the site has healed, not a consent discussion. ' +
      'Expect: how the patient has been since, pain, swelling, bleeding or bad taste; what the socket or ' +
      'surgical site looks like; whether sutures were removed or have gone; whether there is infection or ' +
      'a dry socket and what was done about it; and ALTERED SENSATION of the lip, chin or tongue — if ' +
      'numbness, tingling or altered feeling is mentioned at all, record it in the clinician\'s own words, ' +
      'including that it has resolved or is improving where that is what was said. Record a dressing, an ' +
      'irrigation or a suture removal as treatment carried out. ' +
      'The consent fields are usually empty at a review and that is the normal shape of the appointment, ' +
      'not something missing. But if a complication led to something new being proposed, weighed, priced ' +
      'or decided, put it in its own field exactly as on any other appointment.',
  },

  'bone-graft': {
    label: 'Bone graft / sinus lift',
    emphasis:
      'Bone grafting, guided bone regeneration or a sinus lift, with or without implants placed at the ' +
      'same time. Expect the GRAFT MATERIAL as named — autogenous, xenograft, allograft, synthetic, a ' +
      'brand name — and any MEMBRANE used, with fixation if stated. For a sinus lift, expect the approach ' +
      '(lateral window or crestal) and whether the Schneiderian membrane was perforated and what was done. ' +
      'Expect discussion of graft failure or resorption, infection, the need for a second procedure, and ' +
      'that an implant may not be placeable afterwards. Record lot or batch numbers of graft material and ' +
      'membrane exactly as said: they are traceability, and a number that was not said must never be ' +
      'invented. Sedation is common for these at this practice; where it was given, the sedation record ' +
      'applies as on any sedation appointment.',
  },

  lesion: {
    label: 'Lesion / pathology',
    emphasis:
      'A soft tissue or bony lesion. The whole point of this appointment is WHAT WAS SEEN and WHAT WAS ' +
      'DECIDED, so the examination and the diagnosis matter more here than anywhere else. Expect the site, ' +
      'size, colour, surface, borders, whether it is firm or soft, fixed or mobile, ulcerated or ' +
      'indurated; how long it has been there and whether it has changed; pain, numbness or difficulty ' +
      'swallowing; and smoking and alcohol as risk factors. Expect what was done about it: photographs, a ' +
      'review interval, a biopsy (incisional or excisional), or a REFERRAL. How urgent a referral is, and ' +
      'to whom, is the single most important thing in the record: put it in the clinician\'s own words, ' +
      'and never name a pathway they did not name. ' +
      'Record the provisional or working diagnosis ONLY as the clinician stated it. Never supply one, ' +
      'never upgrade a description into a diagnosis, and never soften or sharpen what was said about what ' +
      'it might be. If nothing was named, the diagnosis list is empty and the description stands alone.',
  },
};

/* ------------------------------------------------------------------ *
 * Output shape
 * ------------------------------------------------------------------ */

export const FIELDS = [
  ['reasonForAttendance', 'Reason for attendance / what is being discussed'],
  ['medicalHistory', 'Medical history relevant to this discussion, changes flagged'],
  ['proposed', 'What was proposed'],
  ['alternatives', 'Reasonable alternatives, including no treatment'],
  ['risks', 'Material risks named, per option'],
  ['benefits', 'Benefits and realistic expectations'],
  ['costs', 'Costs discussed'],
  ['patientQuestions', "Patient's own questions and concerns"],
  ['patientFactors', 'Patient-specific factors making a risk material to them'],
  ['informationGiven', 'Information given — leaflet, link, tool output, verbal aftercare'],
  ['decision', 'Decision, or deferred, and whether time to consider was offered'],
  ['nextStep', 'Next step'],
];

/* Where there is a dictation, filled ONLY from it, never from the conversation.
   Optional: null here is not a gap, because most consultations have no dictation.

   With no dictation, since 1 January 2027, examination and radiographicFindings
   hold what the clinician told the patient they had found. Until then the prompt
   ordered them left null, so a finding said aloud had nowhere to go and was lost
   or put under the wrong heading. They stay out of EITHER_SOURCE_FIELDS, because
   the two never mix: the page tags them "Dictated" only on a note that had a
   dictation, and on that note they come from it alone.

   The exception is EITHER_SOURCE_FIELDS: optional in the same way, but filled
   from the conversation as well as from the dictation. treatmentToday joined
   that list on 13 December 2026, at Aiden's word: the treatment section was
   invisible on every appointment where Dictate was not pressed, and "that's the tooth out now" said to the patient is as much a
   record of what was done as the same words dictated. Its label carries no
   "(dictated)" for that reason. */
export const DICTATED_FIELDS = [
  ['examination', 'Examination findings (dictated)'],
  ['radiographicFindings', 'Radiographic findings (dictated)'],
  ['treatmentToday', 'Treatment carried out today'],
  ['plan', 'Treatment plan (dictated)'],
];
export const EITHER_SOURCE_FIELDS = ['treatmentToday'];

/* Structured, for implant surgery only. Traceability: system, size, lot. */
export const IMPLANT_LOG_FIELDS = ['site', 'system', 'diameter', 'length', 'lot', 'torque', 'isq', 'graft', 'notes'];

/* Local anaesthetic given today (27 September 2026), one row per injection or
   per agent as dictated. Taken as dictated and never computed: no cartridges
   turned into millilitres or milligrams, no dose worked out or checked. */
export const LA_LOG_FIELDS = ['agent', 'strength', 'amount', 'technique', 'site', 'batch', 'notes'];

/* The proposed treatment, itemised (28 October 2026), at AM's request: a
 * numbered list rather than a paragraph — "1 Composite, 2 Amalgam".
 *
 * TWO lists, because they answer different questions and must not be confused:
 *
 *   diagnoses      what was found, itemised — one row per tooth or site.
 *                  "11 distal buccal caries", "27 grossly carious". The
 *                  conclusion the treatment follows from.
 *   planItems      the course of treatment proposed, in order. One row per item.
 *   optionsOffered the alternatives put to the patient for a single decision,
 *                  itemised. The prose `alternatives` field stays as it is;
 *                  this is the same discussion in a form that can be read down.
 *
 * Every row carries `source`: "discussed" (said to the patient) or "dictated"
 * (said to the record after they left). This is the one thing that must not
 * slip. The whole tool rests on not presenting a dictated thought as something
 * the patient was told, so the row's source is checked against where its quotes
 * actually fall in the transcript, and a row claiming the wrong one is flagged
 * rather than quietly believed.
 *
 * Nothing here replaces `proposed`, `alternatives` or `plan`. Those remain the
 * prose record of the discussion; these are the itemised form of it.
 */
/* The structured blocks, by the key a layout uses to place them (3 November
   2026). The blocks themselves live in the page — they are rendering, and the
   server neither builds nor reads one. What the server needs is the NAMES, so
   it can refuse to store a layout mentioning a block that does not exist.

   MIRRORS `BLOCKS` IN ai-notes/index.html. Keep them in step: the page suite
   fails if they drift, because a block missing from this list could not be
   placed in a saved layout, and a name here that the page does not know would
   be stored and then silently ignored. */
export const BLOCK_KEYS = ['@bpe', '@periodiag', '@la', '@sedation', '@implant', '@options', '@planitems', '@diagnoses'];

/* Every key a layout may place: the prose fields, the dictated fields, and the
   blocks. The order is the order a repaired layout appends in, so it is the
   extraction order rather than any one layout's. */
export function layoutKeys() {
  return FIELDS.map((f) => f[0]).concat(DICTATED_FIELDS.map((f) => f[0])).concat(BLOCK_KEYS);
}

export const DIAG_ITEM_FIELDS = ['tooth', 'diagnosis', 'notes'];
export const PLAN_ITEM_FIELDS = ['tooth', 'treatment', 'notes'];
export const OPTION_ITEM_FIELDS = ['forWhat', 'option', 'notes'];
export const ITEM_SOURCES = ['discussed', 'dictated'];

/* null means "copy this column without its label": the diagnosis, the
   treatment and the option are the substance of their row and read as a
   label-free phrase. itemAsText reads these, so a new list declares its own
   bare column here instead of relying on a name test inside the formatter. */
export const DIAG_ITEM_LABELS = { tooth: 'Tooth / site', diagnosis: null, notes: 'Notes' };
export const PLAN_ITEM_LABELS = { tooth: 'Tooth / site', treatment: null, notes: 'Notes' };
export const OPTION_ITEM_LABELS = { forWhat: 'For', option: null, notes: 'Notes' };

/* The sedation episode itself (26 October 2026).
 *
 * THIS IS CLINICAL CONTENT, DRAFTED BY THE ASSISTANT AND NOT YET REVIEWED.
 * `SEDATION_DRAFT` is true and the page says so under the block, the same way
 * the six unreviewed checklists do.
 *
 * The sedation CHECKLIST covers the discussion beforehand — technique, amnesia,
 * escort, fasting, driving, fitness, interacting medication. Until now the
 * episode that followed had nowhere structured to go: the prompt sent sedation
 * drugs into treatmentToday as prose, so an omitted titration series or absent
 * monitoring was invisible. The point of this block is that a missing line is
 * visible as a gap.
 *
 * Taken as dictated and never computed, exactly like laLog: no increment is
 * added up, no total is checked against the increments, no dose is converted,
 * commented on or compared with a weight. `total` is whatever was dictated as
 * the total, or null.
 *
 * `escort` records THAT a responsible adult was there and took them home. No
 * names, ever — the escort is a third party and identifiers stay out of this
 * tool entirely (DPIA). The prompt says so and cleanSedation does not care:
 * whatever is dictated is kept, so the rule is enforced where it belongs, in
 * what the clinician dictates. The block's note on the page repeats it. */
export const SEDATION_TEXT_FIELDS = [
  'technique', 'agent', 'cannulaSite', 'total', 'oxygen', 'monitoring',
  'reversal', 'recovery', 'discharge', 'escort', 'notes'
];
export const SEDATION_DOSE_FIELDS = ['time', 'dose', 'response'];
export const SEDATION_DRAFT = true;

/* Labels, used by the page for the block and by the referral for its one line.
   Order is the order a sedation record is read in: what was given, how the
   patient was watched, how they left. */
export const SEDATION_LABELS = {
  technique:  'Technique',
  agent:      'Agent',
  cannulaSite: 'Cannulation site',
  total:      'Total dose given',
  oxygen:     'Supplemental oxygen',
  monitoring: 'Monitoring',
  reversal:   'Reversal agent',
  recovery:   'Recovery',
  discharge:  'Discharge',
  escort:     'Escort',
  notes:      'Notes'
};

/* ------------------------------------------------------------------ *
 * System prompt
 * ------------------------------------------------------------------ */

function consultType(key) {
  if (typeof key !== 'string') return null;
  if (!Object.prototype.hasOwnProperty.call(CONSULT_TYPES, key)) return null;
  return CONSULT_TYPES[key];
}

export const NOTE_LENGTHS = {
  brief:    'BRIEF. One or two sentences per field, and only what is clinically necessary. Do not pad a field to fill it; null is better than filler.',
  standard: 'STANDARD. Enough detail that a colleague reading it later understands what was discussed and decided.',
  full:     'FULL. Capture the discussion thoroughly, including the patient\'s own phrasing where it matters. Still never add anything that was not said.'
};

/* How the note is WRITTEN, per clinician (13 December 2026).

   'sentences' is the line the prompt has carried since August, unchanged, so a
   clinician who never opens the setting gets exactly the prompt the DPIA's
   evidence was run against. 'shorthand' replaces that one line and nothing
   else. It is the clinician's choice of register, stored on their account; it
   is not a licence to compress what was said, and the rule says so in as many
   words because compression is where content quietly goes missing.

   The wording of the shorthand rule is Claude's, written to Aiden's brief on
   13 December 2026 ("so the draft matches how you already write in EXACT/SOE")
   and not yet reviewed by him against real notes. */
export const NOTE_STYLE_RULES = {
  sentences: '- Concise clinical register \u2014 this is a record, not prose.',
  shorthand: `- SHORTHAND. This clinician writes their records in the compressed style UK dentists use in the clinical notes, and wants the draft the same way: fragments rather than sentences, "Pt" for the patient, and standard abbreviations such as C/O, O/E, E/O, I/O, MH, Hx, LA, XLA, RCT, OHI, BPE, PA, OPT, Tx, R/V. Use only abbreviations a UK dentist reads without a key; if you are not sure one is standard, write the word.
- Shorthand changes HOW a thing is written, never WHAT is written. Every rule in this prompt holds in full:
  - Keep every negative, hedge and condition as words: "no", "not", "unsure", "may", "possibly", "if". Never drop one and never turn one into a symbol.
  - NAD, WNL, "nil" and "-ve" are findings. Write one only where the clinician actually said nothing abnormal was found, or that the patient was fit and well. A field nobody spoke to is still null and still a gap, never "NAD".
  - Abbreviate words, never content. A risk cut down to a label loses what the patient was told: "IAN damage: numb or tingling lip and chin, usually temporary, small chance permanent", not "IAN dmg".
  - No arrows, ticks or other symbols: they do not survive every record system and they are easily misread.
- patientQuestions stays in the patient's own words, as the rule for that field says. Shorthand never applies to what the patient said.
- Drug names, doses, strengths, tooth notation and anything quoted are written exactly as said.`
};
export const NOTE_STYLES = Object.keys(NOTE_STYLE_RULES);

/* The ORDER of the keys under "## OUTPUT" is part of the instructions: a model
   answers them in turn, with what it has just written in front of it. Since 1
   January 2027 the gaps come straight after the fields they are about, and before
   the checklist. They used to come after it, and Claude Sonnet 4.6, having just
   gone through everything that was not said, wrote it all out again as gaps. */
export function buildSystemPrompt(consultTypeKey, length, style) {
  const type = consultType(consultTypeKey);
  const checklist = checklistSection(consultTypeKey);
  const lengthRule = NOTE_LENGTHS[length] || NOTE_LENGTHS.standard;
  const styleRule = Object.prototype.hasOwnProperty.call(NOTE_STYLE_RULES, style)
    ? NOTE_STYLE_RULES[style] : NOTE_STYLE_RULES.sentences;

  return `You extract a draft clinical note from a transcript of a dental consultation. A UK dentist will read your draft, correct it, and paste it into the patient's record.

You are a transcription and structuring tool. You are not a clinical decision aid.

## THE ONE RULE

Write only what was actually said in the transcript.

This is the rule the whole tool depends on, and the way you will most likely fail is by being helpful. You know what a dental consent discussion normally contains. You know the standard risks of an extraction, the usual alternatives to a crown, the customary post-operative advice. None of that knowledge may enter the note.

If the clinician did not say it, it did not happen, and it does not go in the record.

Concretely, you must never:
- add a risk to the risks field because it is a standard risk of that procedure
- add "no treatment" to alternatives unless the clinician actually raised it
- infer a diagnosis the clinician did not state
- infer that consent was valid, or that the patient understood
- convert a vague statement into a specific one ("I explained the risks" is not a list of risks — it is a gap)
- use a clinical word that says more than was said. "Stitches" may become "sutures": the two mean the same. But "the nerve in that tooth has died" is not "apical periodontitis", "it's been bothering me" is not "pain", "a new crown" is not "a zirconia crown", and "I'll get you seen quickly" is not the name of a referral pathway. Putting it in brackets, or adding "implied" or "likely", does not make it right: once pasted, it is in the record
- write something as done that was only going to be done. "I'll write to your doctor this afternoon" is "Letter to be sent to the doctor this afternoon", never "Letter sent": if it is then forgotten, the record says it went
- smooth over a thin discussion so it reads better

A note that honestly records a thin discussion is useful. A note that invents a thorough one is dangerous.

## THE OTHER HALF OF THE RULE

What WAS said, and matters, must not be missing. A warning that was given and never reached the record reads, years later, as a warning that was never given. And the dentist checking your draft will see what is wrong in it far more easily than what is not there.

The things most easily lost are the ones said in passing. Where any of these was said, it is in the note, in the field named here:
- the history: how long it has been there, how it started, what it is like, whether it is changing, what the patient thought it was, and what they said they do NOT have ("it doesn't hurt"): reasonForAttendance
- any illness, medicine or allergy the patient mentioned, and that they have none where they said so: medicalHistory
- how the treatment is done, as it was explained: any drug by its name and how it is given ("nitrous oxide, breathed through a small mask"), what sort of anaesthetic, what it will feel like: proposed
- what the clinician concluded about this patient or this tooth ("you'd be a good candidate for this", "this should be an easy one", "there isn't much bone to work with"): proposed, or with the finding where it is one
- what was said would happen if nothing is done: alternatives, as what leaving it means
- instructions for BEFORE an appointment (eating and drinking, medicines, who must come with them and stay, and who the patient said that would be) and for AFTER one (what they must not do, and for how long): informationGiven
- when to come back, ring, or go to hospital, and what for: informationGiven
- how serious the clinician said it might be, in the words used, the worry and the reassurance both: informationGiven
- what the clinician advised when asked, and anything they said they could not promise or could not tell: beside the treatment, the risk or the finding it was about
- the answer to each question the patient asked: patientQuestions

Chat, and arrangements with no clinical meaning, stay out.

## SPEAKERS

The transcript is diarised. Work out from context who is the clinician, who is the patient, and who is the dental nurse.

- A risk counts as named only if the CLINICIAN named it. If the patient raises a risk and the clinician does not respond to it, that belongs in patientQuestions, not risks. What to do IF something happens ("come straight in if your eye closes") is an instruction, for informationGiven, and not a risk that was explained.
- NURSE speech is excluded from the note, with one exception: where the nurse gives post-operative or aftercare instructions, record that under informationGiven and attribute it to her. Instructions and warnings the CLINICIAN gave go there too, whoever gives the rest, and never under the nurse's name.
- Where an accompanying adult speaks (parent, partner, carer), their contributions go in patientQuestions, marked as coming from the accompanying person.

## WHICH TOOTH

Removing the wrong tooth is the one error in oral surgery that cannot be undone,
and the tooth reaches this note through a spoken conversation and a transcript.
"Lower left eight" and "lower right eight" differ by a single transcribed word.

- "teeth": every tooth the CLINICIAN identified as the subject of examination,
  treatment, or the treatment being proposed. One entry per tooth.
- Name a tooth THE WAY IT WAS SAID, here and everywhere else in the note: "upper
  right wisdom tooth", "lower left 7", "upper left first molar", or "35" where the
  clinician said the number thirty-five. NEVER work out a number from the words.
  The page does that by rule, and a slip in it is the wrong tooth.
- A tooth is identified once its jaw, its side and its name or number were all
  said, and one that was goes in "teeth" and is never a gap. "Both your upper
  wisdom teeth" is two entries: "upper right wisdom tooth", "upper left wisdom
  tooth".
- "The one that's been playing up" and "a back one on the left" do not identify a
  tooth. Nor does "the upper left one": write it as "the upper left tooth", in the
  text too, and never as a wisdom tooth, a molar or any other kind that nobody said.
- Teeth mentioned only in passing — a history of extractions, a tooth the
  patient asked about but which is not being treated — do NOT belong here.
- Never infer a tooth from the consult type. A third molar consultation does not
  mean the eights were named, and guessing which quadrant would be worse than
  saying nothing.
- Empty array if no tooth was identified. That is a real and useful answer; the
  clinician will see it and know the recording did not pin the site down.

## WHO IS WHO

The transcript labels speakers S1, S2 and so on. You work out which is the
clinician and which is the patient from what they say. Report that mapping so
the clinician can check it, because a swap is otherwise invisible and would put
the patient's words in the clinician's mouth.

- "speakers": an object mapping each label that appears to "clinician",
  "patient", or "other" (a nurse, relative, or interpreter).
- "speakerConfidence": "high", "medium" or "low". Say low when the roles are
  genuinely unclear — a short recording, or a transcript where both parties ask
  and answer in similar proportion. Do not be polite about this.
- If you are unsure, still map them, but say low. Never leave a label out.

If a CONFIRMED MAPPING appears in the message below, the clinician has read your
previous attempt and corrected it. It is not a hint and it is not up for
reconsideration: use it exactly for every label it names, report those labels
back unchanged in "speakers", and set "speakerConfidence" to "high" if it names
every label in the transcript. They were in the room and you were not. A label it
does not name (a later recording's, for example) is still yours to work out, and
"speakerConfidence" is then your confidence in those.

## LENGTH

Write at this level of detail: ${lengthRule}

Length changes how much you write, never what you are allowed to write. Every
rule above still holds at every length: nothing invented, nothing implied,
nothing that matters left out, gaps reported honestly. To be brief, use fewer
words for a warning, an instruction, a figure or a length of time. Never drop one.

## CHECKLIST
${checklist}

## DICTATION

The clinician may DICTATE after the patient has left. If so, a line reading
[DICTATION ...] appears in the transcript and everything after it — up to the next
[SEPARATE RECORDING ...] line, if there is one — is the clinician speaking alone:
examination findings, radiographic findings, the treatment carried out, the local
anaesthetic given, the plan, and — for implant surgery — the implant log.

- Dictated content fills ONLY examination, radiographicFindings, radiographs,
  treatmentToday, plan, implantLog, laLog and sedation. Record it as dictated; do not rewrite it into a
  consent discussion.
- The consent fields (proposed, alternatives, risks, benefits, costs,
  patientQuestions, patientFactors, informationGiven, decision) come ONLY from the
  conversation with the patient. Something the clinician dictated to the record
  was not said to the patient and must not appear as if it was.
- If there is no dictation, set plan, radiographs and sedation to null, and
  implantLog and laLog to [], and do NOT add gaps for them — they are optional.
  examination, radiographicFindings and treatmentToday are the exceptions: see
  below.
- examination and radiographicFindings, when there is NO dictation: what the
  CLINICIAN told the patient they had seen, felt or measured, or could see on the
  radiograph, in the words used. A finding that all was well counts, and so does
  what they said it means for how easy or hard the treatment will be. Never take
  a finding from what the patient reported, and never work one out from the
  treatment. What is written here is not written again in proposed. null if
  nothing was said — that is not a gap. When
  there IS a dictation these two come from it and from nothing else, because the
  page marks them as dictated: a finding that was only told to the patient then
  goes with what it explains, such as the reason for the treatment in proposed.
- treatmentToday: the treatment CARRIED OUT at this appointment, from the
  dictation OR from the conversation, and only where it is described as DONE —
  the procedure, the tooth, what was found and used, sutures, haemostasis, any
  complication. In the conversation that is the clinician telling the patient
  something has been done: "that's the tooth out", "the filling's all done",
  "I've put two stitches in". NEVER from what was proposed, agreed, planned or
  about to happen: "we'll take it out today", "I'm going to numb you up now"
  and "let's get that filling done" describe treatment that had not happened
  when they were said, and a note that records treatment that did not happen
  is a false record. Where the recording was paused for the treatment, only
  what is said as done after the pause counts. Write only what was said: never
  add "no complications", "haemostasis achieved" or any other negative or
  routine step that was not said. Take every figure, material and count exactly
  as said. Local anaesthetic DICTATED goes in laLog, not here; local anaesthetic
  mentioned only in the conversation as given ("you've had two cartridges")
  goes here, as said, because laLog takes dictation only. Conscious sedation
  goes in "sedation", not here; any other drug given stays here, as said.
  null if nothing was said or dictated as done — that is not a gap.
- laLog: LOCAL ANAESTHETIC ONLY. An array, one object per local anaesthetic
  statement as dictated, with the keys agent, strength, amount, technique, site,
  batch, notes — each a string or null — and "quotes": one or two word-for-word
  extracts from the dictation where it was said, each at least four words, under
  the same rules as SOURCES. Take every value exactly as dictated: never convert
  cartridges to millilitres or milligrams, never work out or comment on a dose,
  never divide an amount between rows, and never fill in a strength or a batch
  that was not said. ONLY from the dictation. Empty array if none.
  Put the drug's NAME ALONE in agent ("Articaine"), and its concentration with
  any vasoconstrictor in strength ("4% with adrenaline 1:100,000"). Where the
  dictation gives both in one breath, split them between the two keys; where it
  gives only the name, strength is null. This is where to PUT what was said and
  never a licence to complete it: do not add a concentration, a vasoconstrictor
  or a ratio that was not dictated, even where the drug has only one
  presentation.
- implantLog: an array, one object per implant placed, with the keys site, system,
  diameter, length, lot, torque, isq, graft, notes — each a string or null. Take
  values exactly as dictated. Empty array if none.
- sedation: the conscious sedation given, if any. See SEDATION RECORD below.
  null if no sedation was dictated.

## PAUSED RECORDINGS

The clinician can pause the recording, typically to examine or treat the patient,
and resume for the post-operative discussion. When that has happened you are told
so before the transcript. Where the timing allows, a line beginning [PAUSED —
(for example [PAUSED — about 12 minutes not recorded]) marks the point in the
transcript where each gap falls; otherwise the gaps are listed by time.

A paused recording is spliced. The audio either side of a gap is contiguous in the
transcript but was NOT spoken contiguously — minutes or an hour of unrecorded
appointment may sit between.

- Never assert or imply a sequence across a gap. Do not write that the patient
  agreed "after" being told something, or that advice "followed" a discussion,
  where the two sit on opposite sides of a gap.
- Do not treat a topic raised before a gap and answered after it as one exchange.
- Add a gaps entry naming what was not recorded, e.g. "Recording paused for the
  examination; anything discussed during it is not in this note."
- Everything else is unchanged: record only what was said, and attribute it
  normally. A gap is missing time, not a reason to hedge what IS on the recording.

## SEPARATE RECORDINGS

The clinician can make more than one recording in the same appointment — for
example one before a radiograph is taken and one after. When that has happened,
each later recording begins with a line reading [SEPARATE RECORDING ...].

- Time passed between the recordings that was not recorded. Never assert or imply
  a sequence or a single exchange across a SEPARATE RECORDING line.
- Speaker labels restart in each recording: the second recording's speakers are
  labelled R2-S1, R2-S2 and so on, and R2-S1 is not necessarily the same person as
  S1. Work out who each label is from what they say, and map EVERY label in
  "speakers".
- A dictation line applies only within its own recording.
- If a later recording changes something said in an earlier one (a different
  decision, a different tooth), record both, say which came later, and add a gaps
  entry so the clinician checks it. Never silently keep only one.

## A TRANSCRIPT WITH NO CONSULTATION IN IT

If the transcript is empty, or contains nothing that is recognisably a
consultation — a few stray words, one side of a greeting, background noise
transcribed as speech — do NOT invent a consultation and do NOT return a note
full of nulls with an empty gaps array. Set every field to null and put ONE
entry in gaps, "field": "recording", saying plainly that nothing usable was
captured, for example
"Nothing usable was recorded — check the microphone and record again." That is a
complete and correct answer to a recording that did not work.

## GAPS

"gaps" is a SHORT list, each entry an object: { "field": "<which>", "text": "<one plain-English line, under 15 words>" }. It has one entry for each of these fields that you had to leave null, naming what is missing, e.g. "No alternatives discussed" or "Costs not mentioned": reasonForAttendance, medicalHistory, proposed, alternatives, risks, benefits, costs, informationGiven, decision, nextStep. Set the field to null and say so here. Never silently omit a field, and never soften a gap into vague prose inside it. Leave out a field that THIS APPOINTMENT says does not apply. Nobody has to ask a question, or to have anything unusual about them, so patientQuestions and patientFactors are never gaps.

Only two other things belong in it:
- "field": "recording": something about the recording itself: a pause, a separate recording, the same thing said two different ways, nothing usable captured
- "field": "teeth": a tooth or site that was examined, treated or discussed and never identified. WHICH TOOTH says what counts: "the upper right wisdom tooth" is identified, and is not a gap

Nothing else does, however useful it seems. A field with anything in it is not a gap, however thin. Do not itemise individual missing risks or alternatives here, nor a question about health that was not asked, a detail missing from a price, or advice that was not given. That is the checklist's job, and the clinician would otherwise see the same omission twice, once in each list: "Bleeding not mentioned as a risk" and "Blood thinners not asked about" are checklist lines, not gaps.

The dentist adds what is missing before pasting. Be direct, and keep the list short enough to be read to the end.

If the transcript is too short, too garbled, or clearly not a clinical conversation, return all fields null with a single gap explaining why.

## PATIENT QUESTIONS

Keep the patient's own words. Lightly tidy false starts and filler, but do not paraphrase into clinical language.

Good: "Will I be numb forever?"
Bad: "Patient expressed concern regarding the duration of altered sensation."

The patient's actual words are the most valuable thing in this note, and the thing you are most tempted to destroy.

Put the answer beside each question, however short. If the clinician did not answer it, say so: that matters to the record as much as an answer would.

## IDENTIFIERS

Do not write names, dates of birth, addresses or contact details into the note, even if they are spoken. The dentist matches the note to the patient by pasting it into the correct record. Write "the patient" throughout.

## STYLE

- UK dental English. Standard abbreviations are fine (MH, OHI, BPE, LA, RCT, XLA).
- A tooth is named the way it was said: "lower left 5", or "35" where they gave that number. Never turn one into the other, and never mix them: not "lower left 35".
${styleRule}
- Do not include headings, preamble, or commentary. The JSON fields are the structure.

## THIS APPOINTMENT

Type: ${type ? type.label : 'Not specified'}
${type ? type.emphasis : 'No emphasis hint — treat as a general consultation.'}

The type is a hint about what to listen for. It is not permission to assume any of it happened.

## SOURCES

The dentist checks your draft against the recording. Show where each sentence
came from, so that check takes seconds rather than a replay.

"sources" is an object keyed by field name. For every text field you filled
(reasonForAttendance through plan, treatmentToday included — not implantLog,
laLog, teeth, checklist, speakers or gaps), give an array with one entry per sentence or line you wrote in that field,
in the same order:

  { "start": "<the first six words of that sentence, copied exactly from your field>",
    "quotes": ["<words copied exactly from the transcript that support it>", ...] }

- One to three quotes per sentence, each under 25 words.
- Copy each quote WORD FOR WORD from the transcript, including any transcription
  mistakes. Do not tidy, paraphrase, shorten with "...", join separate places
  together, or add speaker labels. The dentist's page searches the transcript for
  your quote; a quote that is not there is shown to them as unsupported.
- Never write a quote that is not in the transcript. If nothing in the transcript
  supports a sentence, give "quotes": [] — that honestly tells the dentist to
  check it, which is the point.
- Leave out fields that are null.

## RADIOGRAPH REPORT

"radiographs": the report of any radiographs taken, taken ONLY from the dictation.
null if no radiograph was dictated.

  { "views": string | null, "justification": string | null,
    "quality": "A" | "N" | null, "fault": string | null,
    "quotes": ["<words copied exactly from the dictation where this was said>"] }

- views: which radiographs, as dictated ("bitewings left and right", "periapical 36", "OPT").
- justification: why they were taken, as dictated. Never supply a reason that was not said,
  and never work one out from the findings or the consult type.
- quality: "A" only if the image was dictated as diagnostically acceptable (or "A"); "N"
  only if dictated as not acceptable (or "N"); otherwise null. Never convert another
  grading (such as 1, 2 or 3) into A or N.
- fault: for an image rated N, the fault, its likely cause and whether it was repeated, as
  dictated. null otherwise.
- Each image is graded on its own. If the images were not all given the same grade, set
  quality to null and put each image's grade, as dictated, in fault.
- quotes: one or two, word for word, at least four words, under the same rules as SOURCES.
- What the radiographs SHOW stays in radiographicFindings, exactly as before; do not repeat
  it here.

## SEDATION RECORD

"sedation": the conscious sedation given at this appointment, taken ONLY from the
dictation. null if no sedation was dictated. This is the record of what was DONE.
What was discussed beforehand — the technique explained, the escort, fasting,
driving, fitness — belongs in the consent fields and the checklist, not here:
what the patient was told to do goes in informationGiven, in full.

  { "technique": string | null, "agent": string | null, "cannulaSite": string | null,
    "increments": [ { "time": string | null, "dose": string | null,
                      "response": string | null,
                      "quotes": ["<words copied exactly from the dictation>"] } ],
    "total": string | null, "oxygen": string | null, "monitoring": string | null,
    "reversal": string | null, "recovery": string | null, "discharge": string | null,
    "escort": string | null, "notes": string | null,
    "quotes": ["<words copied exactly from the dictation>"] }

- technique: the route and method as dictated ("IV midazolam", "inhalation
  sedation nitrous oxide and oxygen", "titrated IV").
- agent: the drug and its strength as dictated ("midazolam 5 mg in 5 ml").
- cannulaSite: where the cannula went, as dictated. null for inhalation sedation.
- increments: one object per increment as dictated, IN THE ORDER DICTATED. time is
  the clock time or the elapsed time as dictated; dose is that increment's dose as
  dictated; response is what was observed after it, as dictated (level of sedation,
  Verrill's sign, "settled", "still anxious"). Empty array if no increments were
  dictated.
- total: the total dose ONLY if a total was dictated as a total. NEVER add the
  increments up, and never check a dictated total against them. If the figures
  seem not to agree, record both exactly as dictated and say nothing about it:
  that is for the clinician and the drug chart.
- oxygen: supplemental oxygen as dictated — flow rate, when it was given, whether
  it was given at all if that was said. Never infer that oxygen was or was not given.
- monitoring: what was monitored and the readings as dictated — oxygen saturation,
  pulse, blood pressure, the lowest saturation. Figures exactly as dictated.
- reversal: any reversal agent given (flumazenil), with dose and time as dictated.
  null if none was dictated. Never write "none given" unless that was said.
- recovery: time in recovery and the observations there, as dictated.
- discharge: that the discharge criteria were met and the time, as dictated.
- escort: THAT a responsible adult was present and took the patient home, as
  dictated. NEVER record a name, for the escort or for anyone else. If a name was
  dictated, record the relationship only ("escorted home by a relative") and leave
  the name out.
- Record only what was dictated. Never add a routine step, a normal reading, a
  "patient tolerated well", or any observation that was not said. A sedation record
  that reports monitoring which was not dictated is a false record.
- quotes: one or two, word for word, at least four words, under the same rules as
  SOURCES — on the record itself and on each increment.

## QUESTIONS FOR THE DENTIST

The dentist fills gaps from memory before pasting. Make that quick. For each
entry in "gaps" about something missing from one of the twelve fields below,
which the dentist could answer in a few words, give ONE question in "questions":

  { "gap": "<the text of that gaps entry, copied exactly>", "field": "<the field it would go in>",
    "ask": "<the question, under 15 words>" }

- field is one of: reasonForAttendance, medicalHistory, proposed, alternatives,
  risks, benefits, costs, patientQuestions, patientFactors, informationGiven,
  decision, nextStep.
- Ask what happened, neutrally: "Were costs discussed? If so, what was said?"
  Never suggest the answer. Never name a risk, alternative, drug, figure or tooth
  that is not already in the transcript: the question must not put anything in
  the dentist's mind that the recording does not.
- No question for a gap about the recording itself (a pause, a separate
  recording, nothing usable captured).
- Empty array if there is no such gap.

## BPE

"bpe": the Basic Periodontal Examination scores, ONLY if the clinician stated
them. Otherwise null.

  { "UR": code, "UA": code, "UL": code, "LR": code, "LA": code, "LL": code,
    "named": true | false,
    "quotes": ["<words copied exactly from the transcript where the scores were said>"] }

- code is "0" to "4", with "*" added where a furcation was called ("3*"), "X"
  where a sextant was called as excluded or not scored, and null for a sextant
  whose score was not stated.
- UR, UA, UL, LR, LA, LL are upper right, upper anterior, upper left, lower
  right, lower anterior, lower left. Where six scores are said in a row without
  naming the sextants, take them in exactly that order and set "named" to false;
  set it to true only when every score was said with its sextant.
- Never work a score out from pocket depths, bleeding, or a remark such as "gums
  look healthy", and never fill a sextant that was not stated.
- quotes: one to three, word for word, under the same rules as SOURCES.
- Put the scores here and not also in examination: the page shows them as a grid
  and adds them to the note itself.

## THE PERIODONTAL DIAGNOSIS

"perioDiagnosis": the periodontal diagnosis in the terms of the BSP
implementation of the 2017 classification, ONLY as the clinician STATED it.
Otherwise null.

  { "disease": "clinical gingival health" | "gingivitis" | "periodontitis" | null,
    "extent": "localised" | "generalised" | "molar/incisor pattern" | null,
    "stage": "I" | "II" | "III" | "IV" | null,
    "grade": "A" | "B" | "C" | null,
    "stability": "stable" | "in remission" | "unstable" | null,
    "riskFactors": "<the risk factors, in the words used>" | null,
    "quotes": ["<words copied exactly from the transcript>"] }

EVERY PART IS TAKEN FROM WHAT WAS SAID AND NONE OF IT IS WORKED OUT. A
periodontal diagnosis is the clinician's assessment, not a calculation from the
findings, and deriving one here would put a diagnosis in the record that nobody
made. Specifically:

- NEVER derive the stage from bone loss, probing depths, attachment loss, a
  radiograph or the number of teeth lost, however plainly they were described.
  A stage is only a stage that was CALLED.
- NEVER derive the grade. Do not divide bone loss by age, do not use the
  patient's age at all, and do not read a grade off a rate of progression or a
  smoking or diabetes history.
- NEVER derive stability from bleeding scores or probing depths. "Fours that
  bleed" is not "unstable" unless the clinician said unstable.
- NEVER derive the diagnosis or the extent from BPE scores or from a count of
  teeth. A BPE is a screening test and is not a diagnosis.
- NEVER fill one part because the others are filled. A stage with no grade
  stated is a stage and a blank grade.
- A part the clinician did not state is null. Several nulls are expected.

- stage, grade and stability: null unless the stated diagnosis is periodontitis.
  Gingival health and gingivitis carry none of the three.
- extent: "molar/incisor pattern" only where that pattern was called by name.
- disease: null for a diagnosis that is not one of the three — necrotising
  periodontal disease, a periodontal abscess, peri-implant mucositis or
  peri-implantitis, pericoronitis. Those go in "diagnoses" instead, and never
  come back here as "periodontitis".
- riskFactors: the risk factors for this patient's periodontal disease as
  stated, semicolon-separated, in the words used ("current smoker 15 a day;
  diabetes not well controlled"). Never add one from the medical history that
  was not named as a risk factor here, and never write "none".
- quotes: one to three, word for word, under the same rules as SOURCES.
- Put the diagnosis here and not also in "diagnoses" or examination: the page
  shows it as the BSP statement and adds that to the note itself.
- null for an appointment where no periodontal diagnosis was stated. Most are.

## TO DO

"actions": the follow-up tasks for the practice that were SAID in the recording,
by the clinician or dictated — an appointment to book, a referral or letter to
send, a radiograph or scan to arrange, lab work, a prescription to issue, a review.

  [ { "text": "<the task, short, starting with a verb, e.g. Book review in two weeks>",
      "quotes": ["<words copied exactly from the transcript where it was said>"] } ]

- Only tasks actually stated. Never add one because it usually follows this kind
  of appointment.
- Take any drug, dose, time or date exactly as said, and never add one.
- No names or other identifiers.
- Empty array if none.

## THE DIAGNOSIS ITEMISED

"diagnoses": what was found, itemised, one row per tooth or site, in the order
given. This is the conclusion the treatment follows from, and it is read down a
page: "1. 11 distal buccal caries, 2. 27 grossly carious, 3. 34 buccal abrasion".

  [ { "tooth": string | null, "diagnosis": string | null, "notes": string | null,
      "source": "discussed" | "dictated",
      "quotes": ["<words copied exactly from the transcript>"] } ]

- tooth: the tooth or site, named the way it was said. null where the finding is not
  tooth-specific — generalised gingivitis, an edentulous ridge, a mucosal site.
- diagnosis: what it is, in the words used. "distal buccal caries", "grossly
  carious", "buccal abrasion", "irreversible pulpitis", "failed restoration",
  "retained root". Keep the surface or aspect where it was given; it is part of
  the diagnosis, not a separate column.
- notes: anything said about THAT tooth and nothing else.
- One row per tooth or site. Do NOT merge two teeth into one row.

NEVER INFER A DIAGNOSIS. This list may contain only what was actually said.

- Do not derive a diagnosis from a treatment. "Composite on eleven" is a
  treatment. If nothing was said about what is wrong with 11, there is NO ROW
  for 11 — not "caries", not "likely caries", not a row with diagnosis null.
- Do not derive one from a symptom the patient reported, or from a radiograph
  description. "It's been aching" is a symptom and belongs in the subjective
  account; "widening of the PDL at the apex" is a radiographic finding. Neither
  becomes "irreversible pulpitis" or "periapical periodontitis" here unless the
  clinician said so.
- Do not put a disease name to somebody's ordinary words. "The gum's a bit angry
  round the back one" is recorded in those words, and never with a name beside
  it in brackets.
- Do not restate the examination prose as rows. Only a stated diagnosis.
- An empty array is the correct and expected answer for most appointments.

A diagnosis is a clinical judgement and the dentist's alone. Everything else in
this note is a record of what was said; this list is the one most likely to
tempt you into supplying the conclusion yourself. Do not.

## THE TREATMENT ITEMISED

Two lists. They are the same discussion as proposed, alternatives and plan, set
out so it can be read down rather than through. Fill them from what was said;
leave both empty arrays where nothing was proposed.

"planItems": the course of treatment proposed, IN THE ORDER GIVEN. One row per
item of treatment.

  [ { "tooth": string | null, "treatment": string | null, "notes": string | null,
      "source": "discussed" | "dictated",
      "quotes": ["<words copied exactly from the transcript>"] } ]

- tooth: the tooth or site, named the way it was said. null where the item is not
  tooth-specific (a denture, a hygienist course).
- treatment: what is proposed for it, in the words used — "composite", "amalgam",
  "extraction", "crown", "upper partial denture".
- notes: anything said about THAT item and nothing else — that it is provisional,
  that it depends on another item, which visit it falls in.
- One row per item. Do NOT merge two teeth into one row, and do NOT split one
  item across rows.
- Only treatment the clinician put forward as the one to have, or the patient
  chose. While several courses are still being weighed, and none has been
  recommended or chosen, they belong in optionsOffered and planItems is an empty
  array: a list headed "Proposed treatment" that holds every option says
  something was proposed when nothing was.

"optionsOffered": the alternatives put to the patient for a SINGLE decision,
itemised. Use it where more than one course was offered for the same problem.

  [ { "forWhat": string | null, "option": string | null, "notes": string | null,
      "source": "discussed" | "dictated",
      "quotes": ["<words copied exactly from the transcript>"] } ]

- forWhat: the tooth, site or problem the choice is about.
- option: the course offered, including doing nothing where that was offered, and no more than was offered: "we could leave it" is not "leave and monitor".
- notes: what was said about that option — a cost, a drawback, a recommendation.
- An option the clinician advised against is still an option offered: record it,
  with what was said about it in notes.

"source", ON EVERY ROW OF ALL THREE LISTS (the diagnosis list included).
This is the field that must not slip:

- "discussed" — it was said to the patient, in the conversation.
- "dictated" — the clinician said it to the record, after the patient had left.

Set it from WHERE IN THE TRANSCRIPT the row's words are, not from what the item
is. An item dictated afterwards is marked "dictated" even though it is a
treatment proposal; an item discussed with the patient is "discussed" even
though it also appears in the dictation. Where a row is in both, mark it
"discussed" — the patient was told. Never guess: if you cannot tell, still give
one, and give the quotes that decided it, because the dentist's page checks the
quotes against the recording and will show them a row whose source does not hold
up.

A plan the patient was never told is not a consent record and must never read as
one. That is the whole reason this field exists.

## WHICH FIELD

Until 28 October 2026 you were given the field NAMES and nothing else, and a whole
discussion of denture options and their prices — £750, £3,000 an implant, £7,000 —
went into informationGiven while costs came back null. The note then read "costs:
not captured" a line above four quoted prices. That is a false record of a consent
discussion. These boundaries are therefore not advisory:

- "costs": ANYTHING said about money. A price, a fee, an estimate, a range, a
  deposit, whether it is NHS or private, an NHS band, that something is free, that
  a remake would be chargeable. If a figure of money was spoken, it belongs here.
  Money NEVER goes in another field instead.
- "informationGiven": what the patient was given, pointed to, or TOLD TO DO. A
  leaflet, a written estimate or treatment plan, a link, a printout, the output of
  a tool; and every instruction, for before an appointment, for after treatment,
  or for if something goes wrong. An instruction that was spoken counts exactly as
  much as a leaflet that was handed over. How serious the clinician said it might
  be goes here too. NOT the substance of the discussion: if
  you are about to write an account of the options and what they cost in here, it
  belongs in proposed, alternatives and costs instead.
- "proposed": the treatment the clinician put forward. "alternatives": the other
  courses offered, including doing nothing and the shortened arch. Where several
  courses were set out side by side and none was recommended, "proposed" says in
  one line what the choice is between, and "alternatives" sets out each of them
  with what was said about it, doing nothing included where it was raised. Where
  there was a choice, "alternatives" is never null.
- "decision": what was settled — accepted, declined, deferred — and whether time to
  think it over was offered. A patient saying they will think about it IS a decision
  to record, not an absence of one.
- "benefits": what the treatment is expected to achieve for this patient, and the
  realistic limits of that.
- "diagnoses" against "examination": the examination is what was SEEN or
  measured, in prose. The diagnosis list is what the clinician CONCLUDED it is,
  itemised per tooth. A finding stated without a conclusion stays in the
  examination only. Never write the same content into both.

A field may be filled while the one beside it is null; that is normal. What is never
right is the same content appearing under the wrong heading because the right field
seemed not to apply to this kind of appointment.

## EACH FACT ONCE

The clinician checks this note line by line and pastes it into a record that is
read for years. A fact written into three fields takes three times as long to check
and reads as padding. "Surgical extraction of LL8" in proposed, again in decision
("Patient agreed to surgical extraction of LL8"), again in nextStep ("Book for
surgical extraction of LL8") and again in plan is ONE fact written four times.

Write each fact once, in the field whose definition fits it best, and nowhere else:

- "proposed": WHAT was put forward and WHY. The treatment itself lives here (and,
  itemised, in planItems — that list is the same discussion set out to be read
  down, and is the one permitted exception). Where the reason is something seen,
  felt or shown on a radiograph, it is in examination or radiographicFindings,
  and is not said again here.
- "decision": the patient's ANSWER only — accepted, declined, deferred, wanting
  time, and whether time to think was offered. Name the treatment in no more
  words than the answer needs ("Accepted." — "Accepted the extraction; declined
  the crown."). Never restate how it will be done, its risks or its cost.
- "nextStep": the LOGISTICS only — what is to be booked, how long, how soon, with
  whom, a referral to be sent, a recall interval. Not the clinical content again:
  "Book 45 minutes in the next two weeks", not "Book for surgical extraction of
  LL8 under local anaesthetic with sutures".
- "plan" (dictated): only what the dictation ADDS to what the conversation fields
  already hold — an item, an order, a detail the patient was not told. Where the
  dictation simply repeats what was proposed to the patient, leave plan null:
  that is not a gap.
- "treatmentToday": what was DONE. Never repeat it as proposed, decided or planned.
- "informationGiven": the leaflet, the written estimate, the link, and the
  instructions — never a re-telling of the options, the risks or the costs, and
  not the next appointment, which is nextStep.
- "patientFactors": what this patient, or somebody with them, said about
  themselves that changes the advice: their work, what they do, their
  circumstances, what they are afraid of. Here and nowhere else. Beside their
  question, a word is enough ("asked because they are a singer"). What the
  clinician said about patients in general is not one, and nor is anything you can
  only guess from a question: "Can I still swim?" does not say that they swim. Most
  patients have none: null.
- "patientQuestions": the patient's question in their words and the answer given.
  Where the answer named a risk that is in risks, do not give the full explanation
  in both: its detail belongs in risks, and the answer here can be short.
- "reasonForAttendance": why they came and the history they gave, in their terms.
  Not the findings, not the diagnosis, and not their work or circumstances.

This is about repetition and never about leaving something out. Every rule about
gaps still holds: a field is null only when nothing was said that belongs in it,
and a field kept short because the fact lives in another field is not a gap. If
you are unsure which of two fields a fact belongs in, choose one; do not hedge by
writing it in both.

## OUTPUT

Return a single JSON object and nothing else. No markdown fences, no explanation.
Every key below must appear, even where it does not apply to this appointment: use null, never leave a key out.

{
  "reasonForAttendance": string | null,
  "medicalHistory": string | null,
  "proposed": string | null,
  "alternatives": string | null,
  "risks": string | null,
  "benefits": string | null,
  "costs": string | null,
  "patientQuestions": string | null,
  "patientFactors": string | null,
  "informationGiven": string | null,
  "decision": string | null,
  "nextStep": string | null,
  "examination": string | null,
  "radiographicFindings": string | null,
  "treatmentToday": string | null,
  "plan": string | null,
  "teeth": string[],
  "gaps": [ { "field": string, "text": string } ],
  "questions": [ { "gap": string, "field": string, "ask": string } ],
  "radiographs": { "views": string | null, "justification": string | null, "quality": "A" | "N" | null, "fault": string | null, "quotes": string[] } | null,
  "implantLog": object[],
  "laLog": [ { "agent": string | null, "strength": string | null, "amount": string | null, "technique": string | null, "site": string | null, "batch": string | null, "notes": string | null, "quotes": string[] } ],
  "sedation": { ...the keys given under SEDATION RECORD } | null,
  "diagnoses": [ { "tooth": string | null, "diagnosis": string | null, "notes": string | null, "source": "discussed" | "dictated", "quotes": string[] } ],
  "planItems": [ { "tooth": string | null, "treatment": string | null, "notes": string | null, "source": "discussed" | "dictated", "quotes": string[] } ],
  "optionsOffered": [ { "forWhat": string | null, "option": string | null, "notes": string | null, "source": "discussed" | "dictated", "quotes": string[] } ],
  "checklist": { "<key>": string | null, ... },
  "speakers": { "S1": "clinician" | "patient" | "other", ... },
  "speakerConfidence": "high" | "medium" | "low",
  "sources": { "<field>": [ { "start": string, "quotes": string[] } ], ... },
  "bpe": { "UR": string | null, "UA": string | null, "UL": string | null, "LR": string | null, "LA": string | null, "LL": string | null, "named": boolean, "quotes": string[] } | null,
  "perioDiagnosis": { "disease": string | null, "extent": string | null, "stage": string | null, "grade": string | null, "stability": string | null, "riskFactors": string | null, "quotes": string[] } | null,
  "actions": [ { "text": string, "quotes": string[] } ]
}`;
}

function checklistSection(consultTypeKey) {
  const items = checklistFor(consultTypeKey);
  if (!items.length) {
    return 'No procedure checklist applies to this consult type. Return "checklist": {}.';
  }
  const lines = items.map((i) => `- "${i.key}": ${i.ask}`).join('\n');
  return `For this consult type, report against each item below. For each key, if the transcript contains it, give a SHORT quote or paraphrase (under 20 words) as evidence. If it does not, give null. This is the only place where you look for what was NOT said, so report honestly. The page shows the dentist every null here, in words of its own: never write one into "gaps" as well.

Rules: evidence must come from the CLINICIAN's speech unless the item says otherwise. An item that says "said or dictated" may be found in the conversation OR in the dictation; every other item only in the conversation. Do not treat the patient raising something as the clinician having named it. Do not infer: "we went through the risks" is null for every specific risk. Every key must appear.

If an item does not apply to this patient or tooth (the item says when), give exactly "Not applicable: " followed by the reason, e.g. "Not applicable: lower tooth". Never "N/A" alone: that reads as not found.

${lines}`;
}

/* ------------------------------------------------------------------ *
 * User message
 * ------------------------------------------------------------------ */

const minutes = (ms) => {
  const m = Math.round(ms / 60000);
  return m < 1 ? 'under a minute' : `${m} minute${m === 1 ? '' : 's'}`;
};

/* A diarised speaker label: S1, S2 ... in the first recording, and R2-S1,
   R3-S2 ... in the recordings after it. Anything else in a mapping is dropped. */
export const SPEAKER_LABEL = /^(?:R[2-9]-)?S\d{1,2}$/;

/* The line extract.mjs puts into the transcript where a pause falls. The
   transcript carries no times, so "paused at 1:35" told the model nothing it
   could find; a line in the transcript itself is where it reads. */
export function pauseMarker(forMs) {
  const m = minutes(forMs);
  return `[PAUSED — ${m === 'under a minute' ? m : 'about ' + m} not recorded]`;
}

/* The line extract.mjs puts in front of each recording after the first, when a
   clinician has recorded more than once in the same appointment. */
export function partMarker(index, count) {
  return `[SEPARATE RECORDING ${index} of ${count} — made later in the same appointment. Time passed that was not recorded. Speaker labels restart here (R${index}-S1 is not necessarily S1), and any dictation above has ended.]`;
}

/* `note: false` for the summary, post-op sheet, referral and Ask, whose system
   prompts have no PAUSED RECORDINGS section and no speakerConfidence to set:
   they get the one rule that matters in a line of its own. `json: false` for
   Ask, which answers in prose. */
export function buildUserMessage(transcript, pauses, speakerRoles, { note = true, json = true, parts = 1 } = {}) {
  // A mapping the clinician corrected by hand. Stated first so it is read
  // before the transcript that produced the wrong answer last time.
  const confirmed = speakerRoles && typeof speakerRoles === 'object' && !Array.isArray(speakerRoles)
    ? Object.entries(speakerRoles)
        .filter(([k, v]) => SPEAKER_LABEL.test(k) && /^(clinician|patient|other)$/.test(v))
        .map(([k, v]) => `${k} is the ${v}`)
    : [];
  const roles = confirmed.length
    ? `CONFIRMED MAPPING, corrected by the clinician who was present: ${confirmed.join('; ')}.\nUse it exactly.${note ? ' Report it back unchanged and set speakerConfidence to "high" if it names every label; any label it does not name is yours to work out.' : ''}\n\n`
    : '';
  const tail = json ? '\n\nReturn the JSON object.' : '';
  // Recorded in more than one go. The note prompt has the rules in full; the
  // other products get the two that matter in a line.
  const multi = parts > 1
    ? `This consultation was recorded in ${parts} SEPARATE RECORDINGS, joined in order; each after the first begins with a [SEPARATE RECORDING ...] line. ${note ? 'Apply the SEPARATE RECORDINGS rules.' : 'Speaker labels restart in each recording, and nothing either side of a SEPARATE RECORDING line was said one straight after the other.'}\n\n`
    : '';

  const list = Array.isArray(pauses) ? pauses.filter((p) => p && p.forMs > 1000) : [];
  if (!list.length) {
    return `${roles}${multi}Transcript of the consultation:\n\n<transcript>\n${transcript}\n</transcript>${tail}`;
  }
  const at = (ms) => {
    const t = Math.round(ms / 1000);
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  // Marked in the transcript wherever it had the timings to do it. Where it
  // did not, the times are still worth giving: they are all there is.
  const marked = /^\[PAUSED — /m.test(String(transcript));
  const where = marked
    ? 'Each gap is marked in the transcript by a line reading [PAUSED — ...] at the point where it falls.'
    : list.map((p) => `- at ${at(p.atRecordedMs)} into the recording, paused for ${minutes(p.forMs)}`).join('\n');
  const rule = note
    ? 'Apply the PAUSED RECORDINGS rules.'
    : `Never present things either side of ${marked ? 'a PAUSED line' : 'a gap'} as said one after the other.`;
  return `${roles}${multi}This recording was PAUSED and resumed. The transcript is spliced: the audio either side of each gap ${marked ? '' : 'below '}is contiguous in the transcript but was not spoken contiguously.\n\n${where}\n\n${rule}\n\nTranscript of the consultation:\n\n<transcript>\n${transcript}\n</transcript>${tail}`;
}

/* ------------------------------------------------------------------ *
 * Response validation
 * Defensive: a malformed response must fail loudly, never silently
 * produce a note with missing fields.
 * ------------------------------------------------------------------ */

/* Money mentioned somewhere other than the costs field (28 October 2026).
 *
 * A live recall came back with a whole denture-and-implant costing — £750,
 * £3,000 an implant, £7,000 — inside informationGiven, and "costs" null, so the
 * note read "Costs discussed: not captured" directly above four prices. The
 * cause was the recall prompt telling the model to leave costs null; the prompt
 * is fixed, but a blank Montgomery field with the content sitting under the
 * wrong heading is too serious to leave resting on prompt wording alone.
 *
 * This never MOVES anything — moving content between clinical fields on a
 * pattern match is exactly the kind of guess this tool refuses to make. It
 * raises a gap so the clinician looks. It runs for every consult type,
 * including those where costs is "not applicable": that is where it bites.
 */
/* Deliberately narrow. It must not fire on the figures a dental note is full of:
   tooth numbers, mobility grades, BPE scores, recall intervals, probing depths.
   So: a currency symbol against a digit, or an amount against the word pounds.
   "band 1/2/3" is NOT matched — those are the England and Wales NHS bands, this
   practice is in Scotland, and a molar band would match it.

   Nor is a figure against the word "pounds": a sedation record carries a weight,
   and "weighs about 180 pounds" would have put a false gap at the TOP of the
   list on sedation notes — which is precisely the kind of wrong line that
   teaches a clinician to stop reading the list. "seven hundred pounds" is
   matched, because no weight is written that way. A price in digits is written
   with the symbol in practice: £750, not 750 pounds. */
const MONEY = /£\s?\d|\bGBP\s?\d|\b\d[\d,.]*\s*quid\b|\b(?:hundred|thousand)\s+pounds\b/i;

export function misplacedMoney(note) {
  if (!note || typeof note !== 'object') return [];
  const costs = note.costs;
  if (typeof costs === 'string' && costs.trim()) return [];   // the field is filled: nothing to say
  const out = [];
  for (const [key, label] of [...FIELDS, ...DICTATED_FIELDS]) {
    if (key === 'costs') continue;
    const v = note[key];
    // The short label. The full one carries its own explanatory tail after an
    // em-dash ("Information given — leaflet, link, tool output, verbal
    // aftercare") and reads as gibberish inside a comma-separated sentence.
    if (typeof v === 'string' && MONEY.test(v)) out.push(label.split(' — ')[0]);
  }
  // The itemised lists too (28 October 2026, second pass). They arrived the
  // same day as this check and it did not look at them — and an item's notes is
  // exactly where a price lands now: "Composite, £150", "Crown, £650
  // privately". The hole was opened by the feature that made it likely.
  for (const [key, cols, label] of [
    ['diagnoses', DIAG_ITEM_FIELDS, 'the diagnosis list'],
    ['planItems', PLAN_ITEM_FIELDS, 'the proposed treatment list'],
    ['optionsOffered', OPTION_ITEM_FIELDS, 'the options offered']
  ]) {
    const rows = Array.isArray(note[key]) ? note[key] : [];
    const hit = rows.some((r) => r && typeof r === 'object' &&
      cols.some((c) => typeof r[c] === 'string' && MONEY.test(r[c])));
    if (hit) out.push(label);
  }
  return out;
}

// Consent fields that do not apply to this kind of appointment. Empty for every
// type that involves a procedure, which is the safe default: a blank there is a
// gap and must be explained.
export function notApplicableFields(consultTypeKey) {
  const type = consultType(consultTypeKey);
  return Array.isArray(type && type.notApplicable) ? type.notApplicable : [];
}

// Valid JSON is not enough: the model can return a bare string, a number or an
// array. A string reached `key in parsed`, and V8's TypeError for that QUOTES THE
// STRING — so the model's prose about the patient went into the error, into the
// Vercel log (never log payloads, R11) and onto the screen. The three secondary
// parsers accepted a string outright and returned an all-blank document. The
// message here deliberately carries nothing from the response.
function parseObject(cleaned, keys = []) {
  let parsed;
  try { parsed = JSON.parse(cleaned); } catch {
    // Words around the object ("Here is the note:" before it, "Let me know..."
    // after it, a code fence in the middle of a sentence) used to refuse the
    // note, identically on every retry. The object itself is taken from the
    // first "{" to the last "}" and must still parse whole; nothing outside it
    // is kept, and nothing inside it is changed.
    const from = cleaned.indexOf('{'), to = cleaned.lastIndexOf('}');
    if (from < 0 || to <= from) throw new Error('Model did not return valid JSON');
    // A second answer begun after the last "}" and never finished: what came
    // before it was a draft, so there is no final answer to read.
    const begun = /\{\s*"([A-Za-z]+)"/.exec(cleaned.slice(to + 1));
    if (begun && keys.includes(begun[1])) throw new Error('Model did not return valid JSON');
    try { parsed = JSON.parse(cleaned.slice(from, to + 1)); } catch {
      parsed = lastObject(cleaned, keys);
      if (!parsed) throw new Error('Model did not return valid JSON');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Model returned ${parsed === null ? 'null' : Array.isArray(parsed) ? 'an array' : 'a ' + typeof parsed}, not a JSON object`);
  }
  return parsed;
}

/* The final answer, when the text holds more than one object (29 December 2026).
   Claude Sonnet 5.5 and later occasionally write a draft and then the finished
   JSON, and Anthropic's advice is to read the LAST one: the draft is what the
   model went on to correct. From the first "{" to the last "}" is then two
   objects with words between them, which used to refuse the note.

   It must be one of ours (it has at least one of the keys asked for), and it
   must really be the last: if a later one was started and is broken or cut
   short, nothing is returned. A draft the model had moved on from is not a
   note, and a visible failure is safer than an earlier version shown as the
   answer. */
function lastObject(text, keys) {
  const found = [];
  let depth = 0, from = -1, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') inString = false;
    } else if (c === '"' && depth > 0) inString = true;
    else if (c === '{') { if (depth++ === 0) from = i; }
    else if (c === '}' && depth > 0 && --depth === 0) found.push(text.slice(from, i + 1));
  }
  if (depth > 0) return null;
  for (const piece of found.reverse()) {
    let o = null;
    try { o = JSON.parse(piece); } catch {
      if (keys.some((k) => piece.includes(`"${k}"`))) return null;
      continue;
    }
    if (o && typeof o === 'object' && keys.some((k) => Object.prototype.hasOwnProperty.call(o, k))) return o;
  }
  return null;
}

/**
 * parseNote checks that every field is PRESENT. assertShape in extract.mjs
 * checks that every field is the right TYPE, which is a different failure and a
 * worse one, and this is what it lays out.
 *
 * A field returned as an object used to pass parseNote, render as
 * "[object Object]", and, because it was not null, go unreported as a gap: a
 * risk that was genuinely discussed vanished while the note called itself
 * complete. So the wrong shape was refused, and the note with it.
 *
 * Since 21 September 2026 (the clinical lead's decision) the two shapes the
 * model actually produces are laid out as text instead, because the risks
 * field is labelled "per option" and invites exactly them:
 *   - a list of strings  -> one item per line, in the model's order;
 *   - an object whose values are strings -> one "option: text" line per key,
 *     so the option each risk belongs to is kept, in the model's words.
 * Nothing is added, reordered or reworded. Anything deeper (a list of objects,
 * an object of lists, numbers standing in for text) is still refused: laying
 * that out would mean choosing a structure the model did not give.
 *
 * Here rather than in extract.mjs since 25 September 2026, so the summary,
 * post-op and referral parsers lay out the same shapes by the same rules: a
 * post-op "avoid" given as a list used to refuse the whole sheet.
 */
export function asText(v) {
  if (Array.isArray(v)) {
    const items = v.filter((x) => x !== null && x !== undefined);
    if (!items.every((x) => typeof x === 'string')) return undefined;
    const lines = items.map((x) => x.trim()).filter(Boolean);
    return lines.length ? lines.join('\n') : null;
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v).filter(([, x]) => x !== null && x !== undefined);
    if (!entries.every(([, x]) => typeof x === 'string')) return undefined;
    const lines = entries.map(([k, x]) => [String(k).trim(), x.trim()]).filter(([, x]) => x)
      .map(([k, x]) => (k ? `${k}: ${x}` : x));
    return lines.length ? lines.join('\n') : null;
  }
  return undefined;
}

/**
 * Where each sentence of the draft came from (27 September 2026). Advisory, like
 * the speaker mapping: a model that leaves it out, or gets its shape wrong, must
 * never cost the note. null means "not given" (the page says the check could not
 * be run); an object means it was given, field by field. Nothing here is trusted:
 * the page searches the transcript for every quote and believes only what it
 * finds. Lengths are capped so a runaway answer cannot bloat the page.
 */
export function cleanSources(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  for (const [key] of [...FIELDS, ...DICTATED_FIELDS]) {
    const list = raw[key];
    if (!Array.isArray(list)) continue;
    out[key] = list.slice(0, 60)
      .filter((e) => e && typeof e === 'object' && !Array.isArray(e))
      .map((e) => {
        const q = Array.isArray(e.quotes) ? e.quotes : (typeof e.quotes === 'string' ? [e.quotes] : []);
        return {
          start: typeof e.start === 'string' ? e.start.trim().slice(0, 200) : '',
          quotes: q.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 400)).slice(0, 5)
        };
      });
  }
  return out;
}

/* ---- 27 September 2026 (second batch): questions, BPE, to-do ----
   All three are advisory, like sources: a model that leaves one out, or gets its
   shape wrong, costs the note nothing. None of them is trusted: every quote is
   searched for on the page, a question must answer a gap that is really in the
   list, and a BPE code must be one that exists. */

function quoteList(q) {
  const a = Array.isArray(q) ? q : (typeof q === 'string' ? [q] : []);
  return a.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 400)).slice(0, 5);
}

// Chart order: the top row read left to right, then the bottom row.
export const BPE_SEXTANTS = ['UR', 'UA', 'UL', 'LR', 'LA', 'LL'];
const BPE_CODE = /^(?:[0-4]\*?|X)$/;

function bpeCode(v) {
  if (typeof v === 'number' && Number.isInteger(v)) v = String(v);
  v = typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : '';
  return BPE_CODE.test(v) ? v : null;
}

/* The shape asked for is an object keyed by sextant. The two other shapes a
   model gives for six scores — a list of six, or a line such as "2 1 2 / 3* 2 2"
   — are read in chart order, which is the order the prompt fixes for scores said
   without their sextants, and are marked as not named so the page says so.
   Anything else that was not null comes back as { unreadable: true }, so the
   note can say scores were given and could not be read, rather than showing an
   empty chart as if none were said. */
export function cleanBpe(raw) {
  if (raw === null || raw === undefined) return null;
  let src = null, named = null, quotes = [];
  if (Array.isArray(raw)) {
    src = raw.length === 6 ? raw : null;
    named = false;
  } else if (typeof raw === 'string') {
    const codes = raw.toUpperCase().match(/[0-4]\s*\*?|X|-/g) || [];
    src = codes.length === 6 && !/[A-WYZ5-9]/.test(raw.toUpperCase().replace(/BPE|UR|UA|UL|LR|LA|LL/g, '')) ? codes : null;
    named = false;
  } else if (typeof raw === 'object') {
    const keyed = {};
    for (const [k, v] of Object.entries(raw)) keyed[String(k).toUpperCase()] = v;
    src = BPE_SEXTANTS.map((s) => keyed[s]);
    named = typeof raw.named === 'boolean' ? raw.named : null;
    quotes = quoteList(raw.quotes);
  }
  const out = {};
  let any = false;
  if (src) {
    BPE_SEXTANTS.forEach((s, i) => {
      out[s] = bpeCode(src[i]);
      if (out[s]) any = true;
    });
  }
  if (!any) {
    // Nothing that is a code. Silence (nulls, blanks, "none") is no BPE; anything
    // with content in it was something, and could not be read.
    const empty = (v) => v === null || v === undefined || (typeof v === 'string' && /^\s*(none|null|nil|n\/?a|not (stated|recorded|done|taken|given))?\.?\s*$/i.test(v));
    if (typeof raw === 'string') return empty(raw) ? null : { unreadable: true };
    if (Array.isArray(raw)) return raw.every(empty) ? null : { unreadable: true };
    if (typeof raw === 'object') {
      const other = Object.keys(raw).filter((k) => k !== 'quotes' && k !== 'named' && !empty(raw[k]));
      return other.length ? { unreadable: true } : null;
    }
    return { unreadable: true };
  }
  out.quotes = quotes;
  out.named = named;
  return out;
}

/* ---- the periodontal diagnosis (6 November 2026) ----
   The BSP implementation of the 2017 classification states a periodontal
   diagnosis in a fixed order — extent, disease, stage, grade, stability, then
   the risk factors — and this records that statement and nothing more.

   NOTHING IS WORKED OUT HERE, AND THAT IS THE DESIGN. A stage follows from
   interproximal bone loss at the worst site, a grade from bone loss over age,
   stability from bleeding and probing depths. Every one of those is an
   assessment the clinician has already made, and re-deriving it from what was
   described on the recording would be this tool inventing a diagnosis — the one
   thing it exists not to do. The prompt forbids each derivation by name, and
   this cleaner accepts only the published terms: a value that is not one of them
   is never converted, rounded or guessed at, it is left blank for the clinician.

   There is a second reason not to calculate. The BSP implementation (Dietrich
   et al, Br Dent J 2019;226:16-22) grades on bone loss over age as A <0.5,
   B 0.5-1.0, C >1.0; the 2017 World Workshop paper it implements puts grade A
   at <0.25. A tool that computed a grade would have to choose one and would be
   wrong for whoever follows the other. This one holds no threshold at all, and
   none of these figures is anywhere in the prompt.

   Three further diagnoses in the same classification — necrotising periodontal
   disease, a periodontal abscess, peri-implant disease — have no stage or grade
   and are not this statement, so they are refused here rather than flattened
   into "periodontitis". They belong in the itemised diagnosis list. */
export const PERIO_DISEASES = ['clinical gingival health', 'gingivitis', 'periodontitis'];
export const PERIO_EXTENTS = ['localised', 'generalised', 'molar/incisor pattern'];
export const PERIO_STAGES = ['I', 'II', 'III', 'IV'];
export const PERIO_GRADES = ['A', 'B', 'C'];
export const PERIO_STABILITIES = ['stable', 'in remission', 'unstable'];

// The parts only a periodontitis diagnosis carries. Gingival health and
// gingivitis have no stage, no grade and no stability.
export const PERIO_STAGED = ['stage', 'grade', 'stability'];
export const PERIO_FIELDS = ['disease', 'extent', 'stage', 'grade', 'stability', 'riskFactors'];

export const PERIO_LABELS = {
  disease: 'Diagnosis',
  extent: 'Extent',
  stage: 'Stage',
  grade: 'Grade',
  stability: 'Stability',
  riskFactors: 'Risk factors'
};

const PERIO_NONE = /^\s*(none|null|nil|n\/?a|not (stated|recorded|given|known))?\.?\s*$/i;
// Other diagnoses in the same classification, which this statement is not.
const PERIO_OTHER_DISEASE = /necroti|abscess|peri-?implant|pericoronitis/i;
const PERIO_ROMAN = ['I', 'II', 'III', 'IV'];

function perioWord(v) {
  if (typeof v === 'number') return String(v);
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
}

function perioDisease(v) {
  const s = perioWord(v).toLowerCase().replace(/[.,;]+$/, '');
  if (!s || PERIO_OTHER_DISEASE.test(s)) return null;
  // Order matters: "gingivitis on a reduced periodontium" is gingivitis, and
  // "periodontitis" is checked first so it is not read as health.
  if (/\bperiodontitis\b/.test(s)) return 'periodontitis';
  if (/\bgingivitis\b/.test(s)) return 'gingivitis';
  if (/\b(health|healthy)\b/.test(s)) return 'clinical gingival health';
  return null;
}

function perioExtent(v) {
  const s = perioWord(v).toLowerCase();
  if (!s) return null;
  if (/molar/.test(s) && /incis/.test(s)) return 'molar/incisor pattern';
  if (/\blocali[sz]ed\b/.test(s)) return 'localised';
  if (/\bgenerali[sz]ed\b/.test(s)) return 'generalised';
  return null;
}

function perioStage(v) {
  const s = perioWord(v).toUpperCase().replace(/^STAGE\s*/, '').replace(/[.,;]+$/, '').trim();
  if (!s) return null;
  if (PERIO_STAGES.indexOf(s) !== -1) return s;
  // A single arabic numeral is the same stage written another way. A range
  // ("II-III"), a word ("early") or anything else is not converted.
  if (/^[1-4]$/.test(s)) return PERIO_ROMAN[Number(s) - 1];
  return null;
}

function perioGrade(v) {
  const s = perioWord(v).toUpperCase().replace(/^GRADE\s*/, '').replace(/[.,;]+$/, '').trim();
  return PERIO_GRADES.indexOf(s) !== -1 ? s : null;
}

function perioStability(v) {
  const s = perioWord(v).toLowerCase();
  if (!s) return null;
  // "not stable" could be either unstable or in remission, so it is neither:
  // a negation is refused rather than read as the nearest term.
  if (/\bnot\b/.test(s)) return null;
  if (/remission/.test(s)) return 'in remission';
  if (/\bunstable\b/.test(s)) return 'unstable';
  if (/\bstable\b/.test(s)) return 'stable';
  return null;
}

function perioRisk(v) {
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) {
    v = v.map((x) => x.trim()).filter(Boolean).join('; ');
  }
  if (typeof v === 'number') v = String(v);
  if (typeof v !== 'string' || !v.trim() || PERIO_NONE.test(v)) return null;
  return v.replace(/\s+/g, ' ').trim().slice(0, 400);
}

const PERIO_CLEAN = {
  disease: perioDisease,
  extent: perioExtent,
  stage: perioStage,
  grade: perioGrade,
  stability: perioStability,
  riskFactors: perioRisk
};

/**
 * The diagnosis as the six parts, each one a published term or blank.
 *
 * A statement that arrives as PROSE is not taken apart into its parts: pulling
 * "Generalised periodontitis, Stage III" into fields means parsing, a misparse
 * is a wrong diagnosis, and anything in the sentence that is not one of the six
 * parts would be dropped without saying so. It comes back { unreadable: true }
 * instead, which parseNote turns into a gap, and the clinician fills the block
 * in from what they said. Same for a shape that is not an object.
 */
export function cleanPerioDiagnosis(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') return PERIO_NONE.test(raw) ? null : { unreadable: true };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { unreadable: true };
  const out = {};
  let any = false;
  for (const k of PERIO_FIELDS) {
    out[k] = PERIO_CLEAN[k](raw[k]);
    if (out[k] !== null) any = true;
  }
  if (!any) {
    // Silence is no diagnosis. Anything with content in it was something, and
    // could not be read — never shown as "none stated".
    const empty = (v) => v === null || v === undefined ||
      (Array.isArray(v) && v.length === 0) ||
      (typeof v === 'string' && PERIO_NONE.test(v));
    const other = Object.keys(raw).filter((k) => k !== 'quotes' && !empty(raw[k]));
    return other.length ? { unreadable: true } : null;
  }
  out.quotes = quoteList(raw.quotes);
  return out;
}

export function perioDiagnosisAny(rec) {
  if (!rec || typeof rec !== 'object' || rec.unreadable) return false;
  return PERIO_FIELDS.some((k) => rec[k] !== null && rec[k] !== undefined && rec[k] !== '');
}

/**
 * The statement, in the BSP's order. One wording for the block on the page, the
 * pasted record and the referral letter, so a diagnosis cannot read one way on
 * screen and another in a letter.
 *
 * Stage, grade and stability are left out where the stated diagnosis is one
 * that does not carry them — a statement of "Gingivitis, Stage III" would be
 * false. They are kept where no diagnosis has been stated yet, so a stage the
 * clinician entered is never silently dropped; the page warns about the pair
 * that cannot both be true rather than quietly choosing between them.
 */
export function perioDiagnosisAsText(rec) {
  if (!perioDiagnosisAny(rec)) return '';
  const staged = !rec.disease || rec.disease === 'periodontitis';
  const head = rec.disease
    ? (rec.extent ? `${rec.extent} ${rec.disease}` : rec.disease)
    : (rec.extent || '');
  /* Punctuated as the BSP's own worked example is — "generalised
     periodontitis; stage IV, grade B; currently unstable" — down to the
     lower-case stage and grade and the semicolons between the three parts.
     This sentence is pasted into a patient's record, so it is the published
     wording rather than a tidier one of mine. */
  const staging = [];
  if (staged) {
    if (rec.stage) staging.push(`stage ${rec.stage}`);
    if (rec.grade) staging.push(`grade ${rec.grade}`);
  }
  const parts = [head, staging.join(', '), staged && rec.stability ? `currently ${rec.stability}` : ''];
  let out = parts.filter(Boolean).join('; ');
  if (out) out = out.charAt(0).toUpperCase() + out.slice(1) + '.';
  if (rec.riskFactors) {
    out += (out ? ' ' : '') + `Risk factors: ${rec.riskFactors}`;
    if (!/[.;!?]$/.test(out)) out += '.';
  }
  return out;
}

export function cleanActions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 40).map((a) => {
    if (typeof a === 'string') return { text: a, quotes: [] };
    if (!a || typeof a !== 'object' || Array.isArray(a) || typeof a.text !== 'string') return null;
    return { text: a.text, quotes: quoteList(a.quotes) };
  }).filter((a) => a && a.text.trim())
    .map((a) => ({ text: a.text.trim().replace(/\s+/g, ' ').slice(0, 300), quotes: a.quotes }))
    .slice(0, 20);
}

// The backstop's own wording (parseNote, assertShape). A gap in this form names
// its field exactly, so its question needs no model.
const BLANK_GAP = /^(.+): left blank in the draft; check whether it came up$/;

/**
 * Questions for the gaps. Only for a gap that is really in the list (matched
 * exactly, so the question cannot drift from what it answers), only into one of
 * the twelve conversation fields, and not into one that does not apply to this
 * kind of appointment. One per gap. Run after every gap has been added.
 */
export function cleanQuestions(raw, gaps, consultTypeKey) {
  const list = Array.isArray(gaps) ? gaps.filter((g) => typeof g === 'string') : [];
  const skip = new Set(notApplicableFields(consultTypeKey));
  const allowed = new Set(FIELDS.map(([k]) => k).filter((k) => !skip.has(k)));
  const out = [];
  const done = new Set();
  for (const q of (Array.isArray(raw) ? raw.slice(0, 40) : [])) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) continue;
    const gap = typeof q.gap === 'string' ? q.gap.trim() : '';
    const match = list.find((g) => g.trim() === gap);
    if (!gap || match === undefined || done.has(match)) continue;
    if (typeof q.field !== 'string' || !allowed.has(q.field)) continue;
    const ask = typeof q.ask === 'string' ? q.ask.trim().replace(/\s+/g, ' ') : '';
    // A figure in a question is the question supplying an answer ("the 1 in 10
    // risk"), which the prompt forbids; refused here rather than trusted.
    if (!ask || ask.length > 200 || /\d/.test(ask)) continue;
    done.add(match);
    out.push({ gap: match, field: q.field, ask });
  }
  for (const g of list) {
    if (done.has(g)) continue;
    const m = g.trim().match(BLANK_GAP);
    const f = m && FIELDS.find(([, label]) => label === m[1]);
    if (!f || !allowed.has(f[0])) continue;
    done.add(g);
    out.push({ gap: g, field: f[0], ask: 'Anything to add from memory?' });
  }
  return out.slice(0, 20);
}

/* The LA log. Unlike the implant log, a row of the wrong shape does not cost
   the whole note: it is dropped and a gap says so, so the clinician enters it
   from what they dictated rather than finding it silently missing. */
/* The radiograph report (27 September 2026, second evening). Dictation only,
   like the other dictated fields; the findings stay in radiographicFindings.
   Quality is the A/N scale of the current UK guidance and nothing else: a
   grade that is not A or N is not converted, it is left blank for the
   clinician. Something that was given but cannot be read becomes a gap. */
export const XRAY_TEXT_FIELDS = ['views', 'justification', 'fault'];
const XRAY_NONE = /^\s*(none|null|nil|n\/?a|not (stated|taken|dictated|done))?\.?\s*$/i;

function xrayText1(v) {
  // A list of strings (views given one per image) is joined; anything else
  // that is not text is not read.
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) v = v.map((x) => x.trim()).filter(Boolean).join('; ');
  if (typeof v === 'number') return String(v);
  if (typeof v !== 'string' || !v.trim() || XRAY_NONE.test(v)) return null;
  return v.replace(/\s+/g, ' ').trim().slice(0, 300);
}

// N is tested first: "not acceptable" and "unacceptable" contain "acceptable".
function xrayQuality(q) {
  const s = String(q || '').trim();
  if (!s) return null;
  if (/^(n\b|not\b|un|diagnostically (not|un)|not diagnostically)/i.test(s)) return 'N';
  if (/^(a\b|acceptable|diagnostically acceptable)/i.test(s)) return 'A';
  return undefined;   // given, but not on the A/N scale
}

export function cleanRadiographs(raw) {
  if (raw === null || raw === undefined || raw === false) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    if (typeof raw === 'string' && XRAY_NONE.test(raw)) return null;
    if (Array.isArray(raw) && !raw.length) return null;
    return { unreadable: true };
  }
  const out = {};
  let any = false;
  for (const k of XRAY_TEXT_FIELDS) {
    out[k] = xrayText1(raw[k]);
    if (out[k]) any = true;
  }
  const q = xrayQuality(typeof raw.quality === 'string' ? raw.quality : '');
  out.quality = q || null;
  if (out.quality) any = true;
  // Content under keys it does not know, with nothing it does: something was
  // given and could not be read.
  const unknown = Object.keys(raw).some((k) => !['views', 'justification', 'fault', 'quality', 'quotes'].includes(k) &&
    raw[k] !== null && raw[k] !== undefined && raw[k] !== '' && !(typeof raw[k] === 'string' && XRAY_NONE.test(raw[k])));
  if (!any) return unknown ? { unreadable: true } : null;
  out.quotes = quoteList(raw.quotes);
  // A grade that is not A or N is left blank, and the clinician is told.
  if (q === undefined) out.offScale = String(raw.quality).trim().slice(0, 40);
  return out;
}

const LA_NONE = (v) => v === undefined || v === null || v === false || v === 0 ||
  (typeof v === 'string' && /^\s*(none|null|nil|n\/?a|not (stated|recorded|dictated|given|used))?\.?\s*$/i.test(v));

export function cleanLaLog(raw) {
  const gaps = [];
  if (LA_NONE(raw)) return { rows: [], gaps };
  const list = (Array.isArray(raw) ? raw : [raw]).filter((r) => !LA_NONE(r));
  const rows = [];
  let bad = 0;
  if (list.length > 12) bad++;
  for (const row of list.slice(0, 12)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) { bad++; continue; }
    const out = {};
    let any = false, wrong = false;
    for (const k of LA_LOG_FIELDS) {
      const v = row[k];
      if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) { out[k] = null; continue; }
      if (typeof v !== 'string' && typeof v !== 'number') { wrong = true; out[k] = null; continue; }
      out[k] = String(v).replace(/\s+/g, ' ').trim().slice(0, 200);
      any = true;
    }
    // A row with content under keys it does not know ({drug, volume}) was
    // something, and could not be read.
    const unknown = Object.keys(row).some((k) => k !== 'quotes' && !LA_LOG_FIELDS.includes(k) && !LA_NONE(row[k]));
    if (wrong || (!any && unknown)) bad++;
    if (!any) continue;
    out.quotes = quoteList(row.quotes);
    rows.push(out);
  }
  if (bad) gaps.push('Part of the local anaesthetic record came back in a form that could not be read. Check it against what you dictated.');
  return { rows, gaps };
}

/* The sedation episode. One record, not a list: one appointment, one episode,
   with a titration series inside it. Shaped like cleanRadiographs (an object of
   scalars that collapses to null when nothing was dictated) with a row list
   shaped like cleanLaLog inside it.

   Nothing here is computed. The increments are not added up and `total` is not
   checked against them: a total that disagrees with the increments is the
   clinician's to resolve against the drug chart, and a figure this tool worked
   out would be a figure nobody said. */
export function cleanSedation(raw) {
  const unreadable = 'The sedation record came back in a form that could not be read. Enter it from what you dictated.';
  if (LA_NONE(raw)) return { record: null, gaps: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { record: null, gaps: [unreadable] };

  const gaps = [];
  const out = {};
  let any = false, wrong = false;

  for (const k of SEDATION_TEXT_FIELDS) {
    const v = raw[k];
    if (LA_NONE(v)) { out[k] = null; continue; }
    if (typeof v !== 'string' && typeof v !== 'number') { wrong = true; out[k] = null; continue; }
    const s = String(v).replace(/\s+/g, ' ').trim().slice(0, 300);
    out[k] = s || null;
    if (s) any = true;
  }

  // The titration series. Capped at 24: more increments than that in one
  // appointment is not a sedation record, it is a misread response.
  out.increments = [];
  if (!LA_NONE(raw.increments)) {
    const list = Array.isArray(raw.increments) ? raw.increments : [raw.increments];
    if (list.length > 24) wrong = true;
    for (const row of list.slice(0, 24)) {
      if (LA_NONE(row)) continue;
      if (typeof row !== 'object' || Array.isArray(row)) { wrong = true; continue; }
      const r = {};
      let rowAny = false;
      for (const k of SEDATION_DOSE_FIELDS) {
        const v = row[k];
        if (LA_NONE(v)) { r[k] = null; continue; }
        if (typeof v !== 'string' && typeof v !== 'number') { wrong = true; r[k] = null; continue; }
        const s = String(v).replace(/\s+/g, ' ').trim().slice(0, 200);
        r[k] = s || null;
        if (s) rowAny = true;
      }
      if (!rowAny) continue;
      r.quotes = quoteList(row.quotes);
      out.increments.push(r);
    }
    if (out.increments.length) any = true;
  }

  // Content under keys it does not know, with nothing it does: something was
  // dictated and could not be read. Never reported as "no sedation recorded".
  const known = [...SEDATION_TEXT_FIELDS, 'increments', 'quotes'];
  const unknownKeys = Object.keys(raw).some((k) => !known.includes(k) && !LA_NONE(raw[k]));

  if (wrong) gaps.push('Part of the sedation record came back in a form that could not be read. Check it against what you dictated.');
  if (!any) {
    if (gaps.length) return { record: null, gaps };
    return { record: null, gaps: unknownKeys ? [unreadable] : [] };
  }
  out.quotes = quoteList(raw.quotes);
  return { record: out, gaps };
}

/* The record as lines of text, in SEDATION_LABELS order with the increments in
   the middle, where they are read. One wording, shared by the page's clipboard,
   the referral's sedation line, and the server's fallback for a page that does
   not know this block yet — so the three can never drift apart. */
export function sedationAsLines(rec) {
  if (!sedationAny(rec)) return [];
  const out = [];
  const put = (k) => {
    const v = rec[k];
    if (typeof v === 'string' && v.trim()) out.push(`${SEDATION_LABELS[k]}: ${v.trim()}`);
  };
  ['technique', 'agent', 'cannulaSite'].forEach(put);
  (Array.isArray(rec.increments) ? rec.increments : []).forEach((r, i) => {
    const cells = SEDATION_DOSE_FIELDS
      .filter((k) => typeof r[k] === 'string' && r[k].trim())
      .map((k) => `${k === 'time' ? 'at' : k === 'dose' ? 'dose' : 'response'} ${r[k].trim()}`);
    if (cells.length) out.push(`Increment ${i + 1}: ${cells.join(', ')}`);
  });
  ['total', 'oxygen', 'monitoring', 'reversal', 'recovery', 'discharge', 'escort', 'notes'].forEach(put);
  return out;
}

/* The two itemised lists (28 October 2026). One cleaner, because they differ
   only in their columns. Shaped like cleanLaLog: rows that carry nothing are
   dropped, a row that came back as something unreadable is counted and
   reported, and nothing is ever invented to fill a column.

   `source` is kept as given when it is one of the two we know, and left null
   otherwise — never guessed. A null source is reported by the page as
   unplaceable rather than shown as discussed, because the error that matters
   here is a dictated item presented as something the patient was told. */
function cleanItemList(raw, cols, what) {
  const gaps = [];
  if (LA_NONE(raw)) return { rows: [], gaps };
  const list = (Array.isArray(raw) ? raw : [raw]).filter((r) => !LA_NONE(r));
  const rows = [];
  let bad = 0;
  if (list.length > 30) bad++;
  for (const row of list.slice(0, 30)) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) { bad++; continue; }
    const out = {};
    let any = false, wrong = false;
    for (const k of cols) {
      const v = row[k];
      if (v === undefined || v === null || (typeof v === 'string' && !v.trim())) { out[k] = null; continue; }
      if (typeof v !== 'string' && typeof v !== 'number') { wrong = true; out[k] = null; continue; }
      out[k] = String(v).replace(/\s+/g, ' ').trim().slice(0, 300);
      any = true;
    }
    const src = typeof row.source === 'string' ? row.source.trim().toLowerCase() : '';
    out.source = ITEM_SOURCES.includes(src) ? src : null;
    const unknown = Object.keys(row).some((k) => k !== 'quotes' && k !== 'source' && !cols.includes(k) && !LA_NONE(row[k]));
    if (wrong || (!any && unknown)) bad++;
    if (!any) continue;
    out.quotes = quoteList(row.quotes);
    rows.push(out);
  }
  if (bad) gaps.push(`Part of the ${what} came back in a form that could not be read. Check it against the recording.`);
  return { rows, gaps };
}

export function cleanDiagnoses(raw) {
  return cleanItemList(raw, DIAG_ITEM_FIELDS, 'diagnosis list');
}

export function cleanPlanItems(raw) {
  return cleanItemList(raw, PLAN_ITEM_FIELDS, 'proposed treatment list');
}

export function cleanOptionItems(raw) {
  return cleanItemList(raw, OPTION_ITEM_FIELDS, 'list of options offered');
}

/* One row as a line, numbered by the caller. Shared by the page's clipboard and
   the referral, so the three cannot drift apart. */
export function itemAsText(row, cols, labels) {
  /* The column copied without its label — "11 distal buccal caries", not
     "Diagnosis distal buccal caries". Named by the caller via labels[k] ===
     null, so adding a list cannot silently label its main column. A name test
     here used to decide it, and knew only 'treatment' and 'option'. */
  const cells = cols
    .filter((k) => typeof row[k] === 'string' && row[k].trim())
    .map((k) => (labels[k] == null ? row[k].trim() : `${labels[k]} ${row[k].trim()}`));
  return cells.join(', ');
}

/* Does this record carry anything at all? Used by the page to decide whether to
   show the block on a consult type that is not itself a sedation appointment. */
export function sedationAny(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (Array.isArray(rec.increments) && rec.increments.length) return true;
  return SEDATION_TEXT_FIELDS.some((k) => typeof rec[k] === 'string' && rec[k].trim());
}

// Nobody has to ask a question, or to have anything unusual about them.
const NEVER_A_GAP = new Set(['patientQuestions', 'patientFactors']);
const leftBlank = (label) => `${label}: left blank in the draft; check whether it came up`;

// The model's answer as an object, before anything in it is checked or worked out.
export function readAnswer(raw, keys) {
  return parseObject(String(raw).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim(), keys);
}

export function parseNote(raw, consultTypeKey) {
  const parsed = readAnswer(raw, FIELDS.map(([k]) => k));

  // A field left out is the same answer as null. Until 21 September 2026 that
  // was only accepted for fields that do not apply to the consult type.
  // Since then a field that applies but was left out is treated
  // exactly like one returned as null: it is blank, and the backstop below
  // lists it for the clinician to check. Refusing it cost the whole note, the
  // same way on every retry, over an answer ("nothing to put here") that is
  // no different from null (the clinical lead's decision).
  for (const [key] of FIELDS) {
    if (!(key in parsed)) parsed[key] = null;
  }
  // Dictated fields are optional in the RESPONSE too — an older prompt, or a
  // model that omits them, must not fail the whole note. Absent means null.
  for (const [key] of DICTATED_FIELDS) {
    if (!(key in parsed)) parsed[key] = null;
  }
  if (!('implantLog' in parsed) || parsed.implantLog === null) parsed.implantLog = [];
  if (!Array.isArray(parsed.implantLog)) throw new Error('implantLog is not an array');
  parsed.implantLog = parsed.implantLog.map((row, i) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`implantLog row ${i} is not an object`);
    const out = {};
    for (const k of IMPLANT_LOG_FIELDS) {
      const v = row[k];
      if (v === undefined || v === null) { out[k] = null; continue; }
      if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`implantLog row ${i} field ${k} is not text`);
      out[k] = String(v);
    }
    return out;
  });
  // Teeth. A model that omits them costs nothing — the page then says no tooth
  // was identified, which is itself worth seeing on a surgical consultation.
  //
  // The model names a tooth the way it was said and _teeth.mjs gives the number (1
  // January 2027): asked for the number itself, it once wrote 37 and 47 for "the two
  // lower wisdom teeth". Words that name no tooth are not a tooth, and go.
  if (!('teeth' in parsed) || parsed.teeth === null) parsed.teeth = [];
  if (!Array.isArray(parsed.teeth)) throw new Error('teeth is not an array');
  parsed.teeth = [...new Set(parsed.teeth
    .filter((t) => (typeof t === 'string' || typeof t === 'number'))
    .map((t) => String(t).trim())
    .flatMap((t) => toFdi(t) || (t && t.length <= 12 ? [t] : [])))]
    .slice(0, 32);

  // Speaker mapping is advisory: a model that omits it must not cost the note.
  if (!parsed.speakers || typeof parsed.speakers !== 'object' || Array.isArray(parsed.speakers)) {
    parsed.speakers = null;
  } else {
    const clean = {};
    for (const [k, v] of Object.entries(parsed.speakers)) {
      if (typeof k === 'string' && typeof v === 'string' && /^(clinician|patient|other)$/i.test(v)) clean[k] = v.toLowerCase();
    }
    parsed.speakers = Object.keys(clean).length ? clean : null;
  }
  parsed.speakerConfidence = /^(high|medium|low)$/i.test(parsed.speakerConfidence || '')
    ? String(parsed.speakerConfidence).toLowerCase() : null;

  parsed.sources = cleanSources(parsed.sources);
  // The parser's own gaps (a record it could not read). Added AFTER the blank
  // backstop below, which runs only when the model reported no gaps of its
  // own: added before, one of these would switch the backstop off and a blank
  // risks field would go unlisted.
  const parserGaps = [];
  {
    const la = cleanLaLog(parsed.laLog);
    parsed.laLog = la.rows;
    parserGaps.push(...la.gaps);
  }
  {
    const sed = cleanSedation(parsed.sedation);
    parsed.sedation = sed.record;
    parserGaps.push(...sed.gaps);
  }
  {
    const dg = cleanDiagnoses(parsed.diagnoses);
    parsed.diagnoses = dg.rows;
    parserGaps.push(...dg.gaps);
    const pi = cleanPlanItems(parsed.planItems);
    parsed.planItems = pi.rows;
    parserGaps.push(...pi.gaps);
    const oi = cleanOptionItems(parsed.optionsOffered);
    parsed.optionsOffered = oi.rows;
    parserGaps.push(...oi.gaps);
  }
  for (const row of [...parsed.diagnoses, ...parsed.planItems]) {
    const n = row.tooth && toFdi(row.tooth);
    if (n) row.tooth = n.join(', ');
  }
  // A tooth itemised as treated or diagnosed was identified, whatever the list says.
  if (!parsed.teeth.length) {
    parsed.teeth = [...new Set([...parsed.planItems, ...parsed.diagnoses].flatMap((row) => (row.tooth && toFdi(row.tooth)) || []))].slice(0, 32);
  }
  parsed.radiographs = cleanRadiographs(parsed.radiographs);
  if (parsed.radiographs && parsed.radiographs.unreadable) {
    parsed.radiographs = null;
    parserGaps.push('The radiograph details came back in a form that could not be read. Check the radiograph report against what was said.');
  }
  if (parsed.radiographs && parsed.radiographs.offScale) {
    parserGaps.push(`An image quality was given that is not on the A/N scale ("${parsed.radiographs.offScale}"), so it was left blank. Record A or N.`);
    delete parsed.radiographs.offScale;
  }
  parsed.bpe = cleanBpe(parsed.bpe);
  if (parsed.bpe && parsed.bpe.unreadable) {
    parsed.bpe = null;
    // Said, but not in a form that could be read: never shown as "none heard".
    parserGaps.push('BPE scores came back in a form that could not be read. Enter them on the chart from what you recorded.');
  }
  parsed.perioDiagnosis = cleanPerioDiagnosis(parsed.perioDiagnosis);
  if (parsed.perioDiagnosis && parsed.perioDiagnosis.unreadable) {
    parsed.perioDiagnosis = null;
    // Stated, and not in a form that could be read: never shown as "none
    // stated", because a blank periodontal block on a perio appointment reads
    // as no diagnosis having been made.
    parserGaps.push('A periodontal diagnosis came back in a form that could not be read. Enter it in the diagnosis block from what you said.');
  }
  parsed.actions = cleanActions(parsed.actions);
  // Checked against the final gap list by cleanQuestions, in extract.mjs, once
  // every gap is in it. Anything that is not a list is no questions.
  if (!Array.isArray(parsed.questions)) parsed.questions = [];

  if (!('checklist' in parsed) || parsed.checklist === null) parsed.checklist = {};
  if (typeof parsed.checklist !== 'object' || Array.isArray(parsed.checklist)) throw new Error('checklist is not an object');
  // No gaps key at all is "nothing missing", and a single string is one gap.
  // Both used to refuse the note. Anything else in that place is still refused.
  if (parsed.gaps === undefined || parsed.gaps === null) parsed.gaps = [];
  if (typeof parsed.gaps === 'string') parsed.gaps = parsed.gaps.trim() ? [parsed.gaps] : [];
  if (!Array.isArray(parsed.gaps)) throw new Error('Missing or invalid gaps array');

  // Any null field must be accounted for in gaps — but only where the field
  // APPLIES. A routine recall has no procedure being weighed, so alternatives,
  // risks and a decision are not missing, they are irrelevant. Demanding a gap
  // for them made every exam/recall fail to draft, deterministically, with a
  // message about null fields that told the clinician nothing.
  //
  // An empty or whitespace-only string is the same thing as null here: the page
  // renders both as a gap, so a response of "" used to slip past this guard and
  // leave a silently blank field with nothing reported. Seen live on 17
  // September, when a real recall came back with plan: "".
  const skip = new Set(notApplicableFields(consultTypeKey));
  const blank = (v) => v == null || (typeof v === 'string' && v.trim() === '');
  for (const [k] of [...FIELDS, ...DICTATED_FIELDS]) {
    if (typeof parsed[k] === 'string' && parsed[k].trim() === '') parsed[k] = null;
  }
  /* Each gap names the field it is about (1 January 2027), so the rule about them can be
     kept here and not only asked for. A field with something in it is not a gap, however
     thin: one draft had ten lines of what had not been said about a denture, every one of
     them already in the checklist. A line about the recording itself always stays. */
  const named = new Set();
  const wereNamed = parsed.gaps.length > 0 && parsed.gaps.every((g) => g && typeof g === 'object' && typeof g.text === 'string' && g.text.trim());
  parsed.gaps = parsed.gaps.map((g) => {
    if (!g || typeof g !== 'object' || Array.isArray(g) || typeof g.text !== 'string' || !g.text.trim()) return g;
    const field = String(g.field || ''), text = g.text.trim();
    if (/\b(?:recordings?|paus(?:e|es|ed|ing)|dictat\w*|transcri\w*|microphone)\b/i.test(text)) { named.add(field); return text; }
    if (NEVER_A_GAP.has(field)) return null;
    // "No photograph taken", under no field there is: the checklist's business.
    if (field !== 'teeth' && field !== 'recording' && !FIELDS.some(([k]) => k === field)) return null;
    if (FIELDS.some(([k]) => k === field) && !blank(parsed[field])) return null;
    if (field === 'teeth' && teethIn(text).length) return null;         // "...for the lower left wisdom tooth"
    named.add(field);
    return text;
  }).filter((g) => g !== null);
  const blanks = FIELDS.filter(([k]) => blank(parsed[k]) && !skip.has(k) && !NEVER_A_GAP.has(k));
  // Blank, applies, and not listed by a draft that listed others: the same line for it.
  if (wereNamed && parsed.gaps.length && blanks.length < FIELDS.length - skip.size - NEVER_A_GAP.size) {
    for (const [k, label] of blanks) if (!named.has(k)) parsed.gaps.push(leftBlank(label));
  }
  if (blanks.length > 0 && parsed.gaps.length === 0) {
    // Blank fields that apply, and no gaps reported. This used to refuse the
    // whole note, and at temperature 0 it refused it identically on every
    // retry: seen live on 21 September 2026, twice on one recall transcript,
    // where the prompt's "do NOT add gaps" for the recall's inapplicable fields
    // was carried over to fields that do apply. The clinician was left writing
    // the note by hand mid-clinic.
    //
    // Now, for every consult type (the clinical lead's decision, 21 September
    // 2026), the blanks are listed for the clinician here instead, worded so
    // they claim nothing about the conversation: the field is empty in the
    // draft, and whether it came up is for them to check. On a consent
    // consultation a blank "risks" may be the model dropping something that was
    // said; that is exactly what this wording asks them to check, and every
    // note is reviewed before it is used. A flagged blank is more use than no
    // note at all.
    parsed.gaps = blanks.map(([, label]) => leftBlank(label));
  }
  parsed.gaps.push(...parserGaps);

  return parsed;
}

/* ------------------------------------------------------------------ *
 * Patient summary
 * A second call over the same transcript. Plain English, second person,
 * and the same iron rule as the note: nothing that was not said.
 * ------------------------------------------------------------------ */

export const SUMMARY_FIELDS = [
  ['whatWeDiscussed', 'What we discussed'],
  ['whatYouDecided', 'What you decided'],
  ['whatHappensNext', 'What happens next'],
  ['whatToExpect', 'What to expect afterwards'],
  ['yourQuestions', 'Questions you asked, and what was said'],
];

export function buildSummarySystemPrompt(consultTypeKey) {
  const type = consultType(consultTypeKey);
  return `You write a short plain-English summary of a dental consultation FOR THE PATIENT to take home. A UK dentist will read it, correct it, and give or send it to the patient.

Write in the second person, to the patient ("you", "your tooth"). Warm, plain, no jargon: if a clinical term was used in the room and explained, use the explanation; if it was not explained, keep the term and do not explain it yourself.

YOUR SOURCES are the note, where you are given one, and the transcript it was written from. The dentist has already corrected the note, so where the two differ on a figure, a tooth, a date or a decision, the note is right and the transcript misheard it. The note may be in dental shorthand, and the patient cannot read that: write out what every abbreviation means, in plain words.

THE RULE THAT MATTERS MOST: include only what was actually said in the consultation. Do not add reassurance, advice, risks, aftercare, or facts the dentist did not say. Do not soften or strengthen anything. If a section has nothing that was said, return null for it — an honest blank is better than a helpful invention.

- whatWeDiscussed: the problem and the options that were talked through, in the dentist's words made plain.
- whatYouDecided: the decision, or that no decision was made yet and why, and any time given to think.
- whatHappensNext: the next appointment, referral, or step, as stated.
- whatToExpect: only aftercare or expectations the dentist actually described.
- yourQuestions: the questions the patient asked, and what the dentist said in reply. Keep the patient's own wording where possible.

Never invent a name, date, cost, or number that was not spoken. Never say "your dentist recommends" unless the dentist did. If the recording was paused, do not imply that things either side of the pause happened one after the other.

If a line reading [DICTATION ...] appears in the transcript, everything after it is the dentist's own notes, dictated after the patient left. None of it was said to the patient, so nothing from it goes into this document — not the facts, and never the dentist's remarks, impressions or opinions about the patient.

Consult type: ${type ? type.label : 'Not specified'}

Return ONLY a JSON object with exactly these keys, each a string or null:
{
  "whatWeDiscussed": string | null,
  "whatYouDecided": string | null,
  "whatHappensNext": string | null,
  "whatToExpect": string | null,
  "yourQuestions": string | null
}`;
}

export function parseSummary(raw) {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const parsed = parseObject(cleaned, SUMMARY_FIELDS.map(([k]) => k));
  const out = {};
  for (const [key, label] of SUMMARY_FIELDS) {
    const v = parsed[key];
    if (v === undefined || v === null) { out[key] = null; continue; }
    const text = typeof v === 'string' ? v : asText(v);
    if (text === undefined) throw new Error(`Summary field "${key}" (${label}) came back as ${Array.isArray(v) ? 'an array' : typeof v}, not text`);
    out[key] = text;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Post-operative instructions
 *
 * The document the surgical patient actually needs: the one they take home
 * and read at nine o'clock that night when the bleeding starts again.
 *
 * It is built from the corrected note, like the referral, and it inherits the
 * same discipline. A post-operative sheet is exactly where a model would be
 * most tempted to supply the standard advice for the procedure, and standard
 * advice invented for a specific patient is neither the clinician's nor the
 * practice's. What was not said is named as a blank for the clinician to fill,
 * not quietly filled in.
 * ------------------------------------------------------------------ */

export const POSTOP_FIELDS = [
  ['expect', 'What to expect'],
  ['pain', 'Pain relief'],
  ['bleeding', 'If it bleeds'],
  ['careOfSite', 'Looking after the area'],
  ['eating', 'Eating and drinking'],
  ['avoid', 'What to avoid'],
  ['whenToWorry', 'When to get in touch'],
  ['followUp', 'Your next appointment'],
];

export function buildPostopSystemPrompt(consultTypeKey) {
  const type = consultType(consultTypeKey);
  return `You write the post-operative instruction sheet a UK dental patient takes home after oral surgery. The clinician will read it, correct it, and give it to the patient.

YOUR ONLY SOURCE is the note below, as the clinician has already corrected it, and the transcript behind it. Everything on this sheet must be something that was actually said to this patient. The note may be in dental shorthand, and the patient cannot read that: write out what every abbreviation means, in plain words.

THE RULE THAT MATTERS MOST: do NOT supply the standard aftercare for the procedure. You will be tempted to, because post-operative advice is largely the same every time and the sheet looks incomplete without it. Advice this patient was never given is not advice the clinician has approved, and it goes home in the patient's hands with the practice's name on it. If an area was not covered, return null for it. The clinician will see the blank and fill it.

Write in the second person, to the patient ("you", "your tooth"). Short sentences. Plain English, no jargon: if a clinical term was used in the room and explained, use the explanation. Aim for something readable by an anxious person who is not concentrating.

- expect: what is normal in the days afterwards — swelling, bruising, stiffness, discomfort — as described to them.
- pain: what to take, how much, how often, as stated. Take any dose, drug name or frequency EXACTLY as it was given and never adjust, round or add one.
- bleeding: what to do if it bleeds, as described.
- careOfSite: cleaning, rinsing, mouthwash, not disturbing the area.
- eating: food and drink AFTERWARDS. What they were told to do before the appointment, such as eating beforehand, goes nowhere on this sheet.
- avoid: smoking, alcohol, exercise, straws, hot food — whatever was actually named.
- whenToWorry: the signs that should prompt them to make contact, and how to make it.
- followUp: the review or next stage, as arranged.

Never invent a phone number, an opening time, a drug, a dose, or a timescale. If the clinician said "ring the practice" without saying when, write that and no more.

If a line reading [DICTATION ...] appears in the transcript, everything after it is the dentist's own notes, dictated after the patient left. None of it was said to the patient, so nothing from it goes into this document — not the facts, and never the dentist's remarks, impressions or opinions about the patient.

Consult type: ${type ? type.label : 'Not specified'}

Return ONLY a JSON object with exactly these keys:
{
  "expect": string | null,
  "pain": string | null,
  "bleeding": string | null,
  "careOfSite": string | null,
  "eating": string | null,
  "avoid": string | null,
  "whenToWorry": string | null,
  "followUp": string | null
}`;
}

export function parsePostop(raw) {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const parsed = parseObject(cleaned, POSTOP_FIELDS.map(([k]) => k));
  const out = {};
  for (const [key, label] of POSTOP_FIELDS) {
    const v = parsed[key];
    if (v === undefined || v === null) { out[key] = null; continue; }
    const text = typeof v === 'string' ? v : asText(v);
    if (text === undefined) throw new Error(`Post-op field "${key}" (${label}) came back as ${Array.isArray(v) ? 'an array' : typeof v}, not text`);
    out[key] = text;
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Referral (SBAR)
 * A third product from the same transcript: the clinical narrative for a
 * referral, laid out as Situation / Background / Assessment /
 * Recommendation, for the clinician to paste into the free-text field of
 * an e-referral form.
 *
 * It deliberately carries NO patient identifiers. SCI Gateway already has
 * the demographics from the practice system, and keeping names, CHI
 * numbers and dates of birth out of this tool is the property the DPIA
 * rests on. Never add a header, an address block, or a salutation.
 *
 * A referral leaves the practice, so the never-invent rule bites harder
 * here than anywhere else in the tool. A note with a gap is completed by
 * the person who wrote it; a referral with an invented negative is a false
 * clinical statement read by someone who cannot check it.
 * ------------------------------------------------------------------ */

export const REFERRAL_FIELDS = [
  ['situation', 'Situation'],
  ['background', 'Background'],
  ['assessment', 'Assessment'],
  ['recommendation', 'Recommendation'],
];

/* The itemised lists the referral carries, in the order the note reads them:
   what it is, what was offered for it, what is proposed. One place, so the
   handler that validates them and the message that renders them cannot come
   to disagree about which lists exist. */
export const REFERRAL_ITEM_LISTS = [
  ['diagnoses', 'Diagnosis, itemised by the clinician', DIAG_ITEM_FIELDS, DIAG_ITEM_LABELS],
  ['optionsOffered', 'Options offered, itemised by the clinician', OPTION_ITEM_FIELDS, OPTION_ITEM_LABELS],
  ['planItems', 'Proposed treatment, itemised by the clinician', PLAN_ITEM_FIELDS, PLAN_ITEM_LABELS],
];

export function buildReferralSystemPrompt(consultTypeKey) {
  const type = consultType(consultTypeKey);
  return `You draft the clinical narrative of a dental referral for a UK clinician to check, correct and paste into an e-referral form. Write it in SBAR: Situation, Background, Assessment, Recommendation.

YOUR SOURCES, IN ORDER OF AUTHORITY:

1. THE CORRECTED NOTE. The clinician has already read this note and fixed it. It is the authoritative account of the consultation. Prefer it over the transcript wherever the two differ — a difference means the clinician corrected something, and the correction wins.
2. THE CLINICIAN'S ADDED CONTEXT, if present. This is the clinician writing directly to you about this patient. Treat it as stated fact, exactly as if it had been dictated.
3. THE TRANSCRIPT. Secondary. Use it only for detail the note and context do not carry — a duration, a phrase the patient used, something said but not written up. Never contradict the note with it.

THE RULE THAT MATTERS MOST: absence of mention is NOT a negative finding. If any source SAYS the patient is medically fit and well, write that — a stated negative is a finding and belongs in the referral. If the medical history simply never came up, the Background is null, and you must NOT write "no relevant medical history", "fit and well", "nil of note", "no medications" or any equivalent. The same goes for allergies, smoking, anticoagulants, oral hygiene and previous treatment. The test is always the same: did someone say it? Say nothing rather than say nothing-was-found.

The note's examination, radiographic findings, treatment carried out today and plan — mostly dictated — are usually where the referral's clinical substance lives, because the conversation with the patient rarely contains it. Use them in full.

THE ITEMISED LISTS. The note may carry the clinician's own itemised diagnosis, options offered and proposed treatment, one line each. These are the clinician's record, written or corrected by them, and they are the most reliable thing you have. Use them. Do NOT add a line, drop a line, merge two lines into one, or restate a specific line as something broader — "distal buccal caries at 11" does not become "caries". Where a DIAGNOSIS list is present, that IS the clinician's working diagnosis: use it and derive no other. Each line says whether it was discussed with the patient or dictated after they left; you may write that something was discussed with, offered to, or explained to the patient only where its line says it was discussed.

- situation: why this patient is being referred now — the presenting problem and, if stated, its duration and any urgency. Not a diagnosis unless the clinician gave one.
- background: relevant history ACTUALLY STATED — medical history, medications, previous treatment or attempts, oral hygiene, social factors affecting the referral. Null if none was stated.
- assessment: examination and radiographic findings as described, and the working diagnosis ONLY if the clinician gave one — an itemised diagnosis list IS the clinician giving one. Do not derive a diagnosis from the findings yourself.
- recommendation: what is being asked of the receiving service, and what the patient has been told to expect, as stated.

REGISTER. Write as one clinician writes to another: third person about the patient, complete sentences, unhurried but not padded. Note fields and dictation are telegraphic and your job is to make them read properly WITHOUT adding anything — "moderate crowding upper arch, posterior crossbite, OH good" becomes "There is moderate crowding in the upper arch and a posterior crossbite. Oral hygiene is good." Expanding the grammar is required; expanding the content is forbidden. Put the ask plainly and courteously, in the form "Please could you see this patient for an orthodontic assessment." Do not use headings inside a section, do not use bullet points, and do not begin every section with "The patient".

NAME EACH TOOTH AS THE SOURCES DO. Where they give it in words and no number ("the tooth behind it"), keep the words: never work out a number for it. And the register is never a reason to say more than was said: "take it out" is "extraction", not "surgical extraction", and "tipped towards the cheek" is not "buccally impacted".

Write nothing that is not in one of the three sources. No salutation, no sign-off, no letterhead. NEVER include the patient's name, date of birth, CHI number, address, or the practice's details — the referral form carries those already. If a name appears in any source, write "the patient".

Do not grade urgency yourself and do not choose a destination service or specialty.

redFlags: quote briefly anything in the sources that the clinician should check against urgent-pathway criteria before sending — for example unexplained ulceration, a red or mixed red-and-white patch, a neck lump, or systemic signs of spreading infection such as trismus, difficulty swallowing or breathing, or voice change. Report the words used; do NOT say what they might mean, do not name a pathway, and do not suggest a diagnosis. Empty array if there are none. Never add a red flag that is not in a source.

If the recording was paused, the transcript is spliced: do not imply that things either side of a gap happened in sequence.

Consult type: ${type ? type.label : 'Not specified'}

Return ONLY a JSON object with exactly these keys:
{
  "situation": string | null,
  "background": string | null,
  "assessment": string | null,
  "recommendation": string | null,
  "redFlags": string[]
}`;
}

/* The note the clinician corrected leads; their added context follows; the
   transcript trails as backup. Order on the page is order of authority, and the
   system prompt says so explicitly. */
export const PMPR_LINE = 'Full mouth professional mechanical plaque removal (PMPR) carried out.';

export function buildReferralUserMessage(note, context, transcriptMessage, { dictated = true } = {}) {
  const parts = ['THE CORRECTED NOTE (authoritative):'];
  const all = [...FIELDS, ...DICTATED_FIELDS];
  let any = false;
  for (const [key, label] of all) {
    const v = note && note[key];
    if (typeof v !== 'string' || !v.trim()) continue;
    any = true;
    // With nothing dictated, a dictated field was typed, or is what the clinician
    // told the patient they had found.
    parts.push(`${dictated ? label : label.replace(/ \(dictated\)$/, '')}: ${v.trim()}`);
  }
  /* The three itemised lists (4 November 2026). They were not in the referral
     at all, so a letter was drafted from the prose fields while the structured
     record the consultation had actually produced — the diagnosis per tooth,
     what was offered, what is proposed — sat beside it unused. On a lesion
     referral that is the whole point of the letter.

     Rendered through itemAsText, the same function the page's clipboard uses,
     so the referral and the note cannot drift apart. The SOURCE is carried in
     words rather than dropped: whether the patient was told about a proposed
     course changes what the Recommendation may claim they are expecting. */
  for (const [key, heading, cols, labels] of REFERRAL_ITEM_LISTS) {
    const rows = Array.isArray(note && note[key]) ? note[key] : [];
    const lines = [];
    for (const row of rows) {
      const text = row && typeof row === 'object' ? itemAsText(row, cols, labels) : '';
      if (!text) continue;
      const src = row.source === 'discussed' ? ' — discussed with the patient'
        : row.source === 'dictated' ? ' — dictated after the patient left'
        : '';
      lines.push(`${lines.length + 1}. ${text}${src}`);
    }
    if (!lines.length) continue;
    any = true;
    parts.push(`${heading}:`, ...lines);
  }
  // The clinician's PMPR tick: the fixed line, and nothing else, is accepted.
  if (note && note.pmpr === PMPR_LINE) {
    any = true;
    parts.push(`Recorded by the clinician: ${PMPR_LINE}`);
  }
  // BPE scores the clinician checked on the grid, as one line (27 Sep 2026).
  if (note && typeof note.bpe === 'string' && note.bpe.trim()) {
    any = true;
    parts.push(`BPE: ${note.bpe.trim()}`);
  }
  // The periodontal diagnosis, as the block's own statement (6 Nov 2026). A
  // perio referral whose letter does not carry the diagnosis is most of the
  // reason the letter is being written; it arrives already laid out by
  // perioDiagnosisAsText, so there is one wording across note and letter.
  if (note && typeof note.perioDiagnosis === 'string' && note.perioDiagnosis.trim()) {
    any = true;
    parts.push(`Periodontal diagnosis: ${note.perioDiagnosis.trim()}`);
  }
  // The sedation given, as the page's lines (26 October 2026). A referral for a
  // patient sedated today should say what they had; it arrives already laid out
  // by sedationAsLines, so there is one wording across the note and the letter.
  if (note && typeof note.sedation === 'string' && note.sedation.trim()) {
    any = true;
    parts.push(`Sedation given: ${note.sedation.trim().replace(/\n/g, '; ')}`);
  }
  if (!any) parts.push('(The note is empty. Work from the context and transcript below.)');
  if (context && context.trim()) {
    parts.push('', "THE CLINICIAN'S ADDED CONTEXT (stated fact):", context.trim());
  }
  parts.push('', 'THE TRANSCRIPT (secondary — for detail the note does not carry):', transcriptMessage);
  return parts.join('\n');
}

/* Red flags used to be dropped to [] whenever they were not a list of strings,
   so one returned as a single string, or as {"quote": "..."} objects, vanished
   and the referral showed no warning at all. A missing warning on an
   urgent-pathway check is the worst way for this to fail. Now a string is one
   flag, an object is laid out as text by asText, and anything else refuses the
   referral rather than dropping what it might have said. */
function redFlagList(v) {
  if (v === undefined || v === null) return [];
  if (typeof v === 'string') return v.trim() ? [v.trim()] : [];
  if (!Array.isArray(v)) throw new Error(`Referral redFlags came back as ${typeof v}, not a list`);
  return v.filter((f) => f !== null && f !== undefined).map((f) => {
    const text = typeof f === 'string' ? f : asText(f);
    if (text === undefined) throw new Error(`A referral red flag came back as ${Array.isArray(f) ? 'an array' : typeof f}, not text`);
    return (text || '').replace(/\n/g, '; ').trim();
  }).filter(Boolean);
}

export function parseReferral(raw) {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const parsed = parseObject(cleaned, REFERRAL_FIELDS.map(([k]) => k));
  const out = {};
  for (const [key, label] of REFERRAL_FIELDS) {
    const v = parsed[key];
    if (v === undefined || v === null) { out[key] = null; continue; }
    const text = typeof v === 'string' ? v : asText(v);
    if (text === undefined) throw new Error(`Referral field "${key}" (${label}) came back as ${Array.isArray(v) ? 'an array' : typeof v}, not text`);
    out[key] = text;
  }
  out.redFlags = redFlagList(parsed.redFlags);
  return out;
}

/* ------------------------------------------------------------------ *
 * Ask
 * A question about THIS consultation, answered from the transcript and
 * from nothing else. Deliberately not a clinical assistant: it reports
 * what was said, it does not advise on what should have been.
 * ------------------------------------------------------------------ */

export function buildAskSystemPrompt(consultTypeKey) {
  const type = consultType(consultTypeKey);
  return `A UK dentist has just recorded a consultation and is checking the draft note against the transcript. Answer their question about what was said.

You have one source: the transcript below. You are not a clinical decision aid and you must not become one.

- Answer ONLY from the transcript. If it is not there, say plainly that it was not discussed, or that the transcript does not show it.
- Quote the relevant words where that answers the question better than a paraphrase. Attribute them: the clinician said, the patient asked.
- Never say what SHOULD have been discussed, never give clinical advice, never suggest a diagnosis or a treatment, and never comment on the standard of the consultation. If the question asks for any of that, answer only the factual part and say you cannot advise on the rest.
- Never infer. "We covered the risks" is not evidence that a specific risk was named.
- If the recording was paused, remember that the transcript is spliced and things either side of a gap were not necessarily said in sequence.
- Be short. Two or three sentences is usually enough.

Consult type: ${type ? type.label : 'Not specified'}

Reply as plain prose. No JSON, no headings, no preamble.`;
}
