# Third molar tool — source

`bundle_entry.jsx` is the source for `/third-molar/index.html`, and `pdf.js`
here is the source for `/third-molar/pdf.js`, the PDF summary. Until 21 Aug 2026
only the built page was in the repo, which is how `html_head.txt` was able to
drift three commits out of date without anyone noticing.

## Build

```
npm install react@19.2.5 react-dom@19.2.5 pdf-lib@1.17.1 esbuild@0.28.2 --no-save
node third-molar/src/build.mjs
```

That writes `../index.html` (`html_head.txt` + the bundle + `html_tail.txt`) and
`../pdf.js`. For a new version, change `APP_VERSION` here and, in `../sw.js`,
both `CACHE` and the `pdf.js?v=` address. `site-check.js` fails if they differ.

The drawings live in `../img/`: the PNG artwork, and the `.webp` the page shows,
made by `pictures.mjs`. A new drawing also has to be named in `PICTURES` in
`../sw.js`, or it is missing without a connection; `site-check.js` checks that.

React 19.2.5 is not a guess — it is the version embedded in the deployed bundle.
Building against a different major will produce a different runtime.

## Provenance

The file recovered from Aiden's machine was **v1.4.19**, six versions behind the
then-deployed **v1.4.25**. The difference was one behaviour change, ported back
in on 21 Aug 2026 and verified against the live bundle:

- **1.4.19** restored saved progress automatically on load, dropping the user
  back mid-assessment, with a banner offering "Start again instead".
- **1.4.25** always shows the cover page. If saved progress exists, the cover
  offers "An unfinished assessment was found on this device." with a **Resume**
  button, and the main button reads "Start a new assessment" instead of
  "Begin assessment".

Three edits carried that across: `started` now initialises to `false` rather than
from the saved state, the cover page gained the resume prompt, and the main
button's label and handler became conditional.

## This source was first deployed on 29 November 2026

Before that date `/third-molar/index.html` was still the original 1.4.25 build
and this file had never been built into the live page. Equivalence was
established before any change was made, and it is worth knowing how, because
"zero differences in human-readable content" had been claimed once before on a
weaker check:

- **Behaviour.** `tests/third-molar.cjs` and `tests/third-molar-print.cjs` were
  written against the **deployed** bundle first, then run against a build of the
  unmodified source. Both gave identical results — 39 behaviour assertions,
  including the cover page with and without saved progress, the Resume path, a
  full assessment at each end of the score, medical escalation, A4 print and the
  downloaded PDF.
- **Content.** Every run of readable text of 40 characters or more and six words
  or more was extracted from both builds and compared in both directions. The
  only asymmetric items were minified React and pdf-lib internals with renamed
  identifiers. No clinician-facing string differed.
- **Size.** 1,731,384 bytes rebuilt against 1,733,184 deployed, a 1,800-byte
  difference from esbuild's identifier naming.

An earlier note in this file claimed the same thing on the strength of a
tokenising string diff. That diff had a bug — it reported four content strings as
missing from the rebuild when a direct search found all four present in both. If
you check equivalence again, compare by substring against the whole other file,
not by tokenising quoted literals out of a minified bundle.

**Before replacing `index.html` again:** run both test files against a build of
the source, and bump `CACHE` in `../sw.js`. CI fails a page change without a
cache bump, because the tool is installable and browsers otherwise keep serving
the old copy indefinitely.

## What changed on 29 November 2026 (v1.5.0)

Prompted by a review of the upper-arch evidence. The mandibular path is
untouched; every change below is maxillary or medical.

**Referral advice and the suggested provider can no longer disagree.** Each
medical finding used to carry its own hand-written referral sentence, separate
from `MEDICAL_REFERRAL_FLOOR`, and two had drifted: the cancer-dose
antiresorptive item advised a Specialist Oral Surgeon while the ladder put it at
DWSI, and the oral bisphosphonate item escalated to DWSI while its advice never
mentioned referral at all. The sentence is now derived from the floor map in
`medicalAdvice()`. Haemophilia's "a hospital setting is preferred" moved to a
separate `setting` field so it survives that change.

**`cancerBisphosphonates` floor raised from 1 to 2.** At 1 it sat level with
low-dose oral bisphosphonates while carrying the tool's highest severity
grading. Aiden chose tier 2 over tier 3; SDCEP does not mandate specialist
referral for higher-risk MRONJ.

**The third scored factor in the maxilla is now the relationship to the second
molar, not sinus proximity.** In Sanchez-Torres 2024 — the only prospective
cohort of upper third molar removals — impaction against the second molar was
the one anatomical factor that survived multivariate adjustment (operative time
+2.76 min, p=.010; surgeon-rated difficulty +0.65, p=.003). Angulation, depth,
available distal space and sinus proximity were each significant bivariately and
none of them held. Sinus proximity is still asked and still reported, and roots
projecting into the antrum now set a **referral floor** of tier 2 instead of
carrying points, so an otherwise easy tooth with roots in the antrum does not
fall to the GDP tier.

**Maxillary score bands raised one point at every break**, to 3–5 minimal, 6–7
moderate, 8–9 DWSI-or-Specialist, 10 Specialist. The mandibular bands were being
applied to the maxilla, where 86% of extractions in that cohort were completed
with forceps and elevators alone at a mean of 10.4 minutes. The category bands
and the referral bands move together, so the two scales on the summary cannot
disagree.

**New question: tuberosity fracture risk factors** (over-eruption, ankylosis or
hypercementosis, chronic periapical infection). Tuberosity fracture complicated
18.1% of 403 non-surgical upper third molar extractions in Shmuly 2022 — not the
0.15% sometimes quoted, which is the rate across all routine extractions. The
finding also reads root morphology and age, which are reported risk factors
already recorded on their own steps, so a patient with curved roots and no box
ticked still gets the warning. None of it carries points: these predict a
complication, not the difficulty of the extraction.

**Evidence map corrected.** The maxillary angulation order is now stated as
clinical reasoning rather than attributed to Sanchez-Torres, which never ranked
the categories. Baus-Dominguez 2024 is marked as not used by the tool: its
regression takes ostectomy, odontosection and suturing as inputs, which are
known only after the operation.

**A row label can no longer wrap into its own value.** `Row` gave the label and
the value equal claim on the width, so a long value squeezed the label onto two
lines and the printed table interleaved them — "Relevant medical | Haemophilia…
| history". This predated the changes above; the new tuberosity row, whose value
is longer still, is what made it obvious.

## What changed later the same day (v1.6.0)

A check of every guidance document the tool cites against its current version.
Each item below was read at source, not from memory.

**The antithrombotic item is now four, by drug class.** A surgical third molar
removal is a **higher bleeding risk** procedure in SDCEP's classification —
flap procedures and elective surgical extractions are named — and the tool
never said so. Worse, it said *"Do not stop the medication without advice from
the prescribing clinician"*, where SDCEP has the dentist advise the patient
directly and does not require contacting the prescriber: miss the morning dose
of apixaban or dabigatran, delay a morning dose of rivaroxaban or edoxaban until
four hours after haemostasis. One tick could not carry advice that differs that
much between drugs, so `anticoag` became `warfarin`, `doac`, `aspirin` and
`antiplatelet`. Warfarin now carries the INR threshold the tool omitted
entirely (check within 24 hours, or 72 if stable; treat below 4; delay and refer
at 4 or above). Aspirin alone is treated through; the other antiplatelets send
you to the prescriber. SDCEP's four absolute exceptions — mechanical valve,
coronary stent, PE or DVT within three months, anticoagulation for cardioversion
— are stated as their own finding, because they override the per-drug advice.

**Endocarditis is now two items, high risk and moderate.** After a 2024
surveillance review NICE's CG64 recommendation directs dental teams to SDCEP's
implementation advice, now in its **2nd edition (March 2026)**, NICE-endorsed
and endorsed UK-wide by the Chief Dental Officers. For the high-risk group
prophylaxis **is** recommended before extractions and oral surgery — amoxicillin
2 g or 3 g, or clarithromycin or azithromycin 500 mg, 30–60 minutes beforehand.
The tool had one item whose advice was "confirm with the cardiology team", which
is the moderate-risk pathway, given to everyone including the patients for whom
prophylaxis is now recommended.

**Coronectomy no longer recommends itself without its contraindications.** RCS
lists patient-related contraindications including diabetes, radiotherapy and
immunocompromise — three of which the tool already records on the medical
history step — and tooth-related ones it does not record at all. The advice now
names whichever of the three apply, and says plainly that the tooth-related ones
are not asked anywhere, rather than leaving a reader to assume they were ruled
out.

**IAN escalation keys off the three signs RCS endorses.** RCS names darkening of
the root, interruption of the canal's white lines, and diversion of the canal as
the plain-film signs associated with nerve injury. All seven Rood and Shehab
signs are still recorded and still reported, but two of the four RCS does not
endorse can no longer raise the highest-level warning or prompt a coronectomy.

**The indications box gained the two RCS categories it was missing** — "high
risk of disease" (partially erupted, 30–90° mesial or horizontal) and "access"
— and the first is now surfaced automatically for a lower tooth from the
angulation and depth already recorded, worded to keep it apart from the
difficulty score. Its citation named a document that does not exist, *The
Management of Patients with Third Molar Teeth, April 2021*, apparently taken
from the PDF's filename; it duplicated, under that invented title, the
*Parameters of care* already in the references list.

**Retired ids survive a reload.** `keepKnownIds` validates against the offered
list, so retiring `anticoag` and `ie` would have silently dropped a recorded
anticoagulant from a restored assessment. `RETIRED_MEDICAL_ITEMS` keeps them
validated, labelled and reported, never offered, with advice telling the
clinician to re-record so they get the current guidance.

**Verified as current, and left alone:** NICE TA1 as the basis even in Scotland
(SIGN 43 is from 2000, is Scotland's only third molar guideline, has no
replacement, and the NHS Scotland dental library points to TA1 alongside it);
SDCEP MRONJ (2017, reviewed and extant March 2024, with a March 2024
supplement); SDCEP anticoagulants 2nd edition; and the CBCT position, which
already matched RCS's grade A "not routinely" and grade B2 "may be useful where
it would change management".

## What changed on 22 December 2026 (v1.7.0)

**New question: condition of the crown**, designed and approved on 13 December
2026. That build was delivered as a zip but never committed, so this is a
rebuild of the same design onto the committed v1.6.1 source (which had first
been confirmed to rebuild byte-for-byte to the live bundle).

- Six states of the third molar itself: carious or unrestorable, non-vital or
  root-filled, mobile, apical disease, an associated cyst or tumour, and a
  heavily restored or structurally weakened crown. Multi-select, last of the
  clinical questions, deliberately outside `RADIOGRAPHIC_KEYS` so the
  provisional path asks it too.
- No points and no referral floor (an associated cyst or tumour was considered
  for a floor and left out on purpose).
- **The coronectomy finding checks its own contraindications.** A recorded RCS
  tooth-related contraindication inverts the finding: it names the
  contraindication, says complete extraction is likely to be the appropriate
  option, and withholds the efficacy figures. With none recorded it says so.
- **Crown fracture finding** for a carious, unrestorable or heavily restored
  crown: plan a flap and sectioning, consent for surgical removal.
- **Labels and sentences are separate.** Each item carries `noun` (RCS's
  wording) and `adj` for sentences, joined by `asList`, so nothing reads
  "recorded as carious or unrestorable crown".
- **Older saved records.** A record from before v1.7.0 has no `crownState`.
  `sanitizeAnswers` sets `crownStateUnasked`, so the summary row reads "Not
  asked (recorded before this question existed)" and the coronectomy finding
  hands the contraindication check back, instead of claiming none was found.
  Toggling an item on the step retires the flag; `hasWorkInProgress` ignores it.

Tests: every walk gained the new step; `third-molar.cjs` has 80 checks (was 70),
covering the inversion, singular and plural wording, the withheld figures, a
weakened-but-not-contraindicating crown, and the pre-v1.7.0 record.

## What changed on 24 December 2026 (v1.9.0): opening speed

Measured on a phone-speed processor with the site's real files, compressed as
Vercel compresses them:

| | v1.8.0 | v1.9.0 |
| --- | --- | --- |
| First open, slow 4G (1.6 Mbps) | 6.2 s | 1.0 s |
| First open, weak Wi-Fi (5 Mbps) | 2.3 s | 0.5 s |
| Next open, slow 4G | 0.8 s | 0.5 s |
| Saved copy on the device, Wi-Fi connected but not answering | never (over 45 s) | 2.6 s |

Four causes, four fixes. No clinical wording, question or score changed.

- **The 23 drawings were embedded in the page**, over half of its 1.7 MB. They
  are files now, fetched once a tooth is picked.
- **The PDF maker loaded before the first question.** It is `pdf.js` now, fetched
  when a summary opens.
- **The page was downloaded twice on a first visit**, once to show it and once,
  as `./index.html`, to save it.
- **The saved copy was only used when the browser knew it was offline.** A
  connection that is up but silent is not "offline", so the page waited on it.
  `sw.js` now waits two and a half seconds, then opens the saved copy; the late
  answer still replaces it for next time.

`tests/third-molar-load.cjs` covers all of it, and `site-check.js` fails if the
page grows past 400 KB or the offline list names a file that is not there.

## What changed on 24 December 2026 (v1.10.0): fewer taps

Counted by script on a phone and an iPad, answering the same cases the same way:

| | v1.8.0 | v1.10.0 |
| --- | --- | --- |
| Lower third molar, healthy patient | 26 taps | 14 |
| Upper third molar, healthy patient | 30 | 16 |
| Lower, two medical items and two nerve signs | 31 | 20 |
| All four third molars, one patient | 100 | 45 |
| Scrolling on a phone, healthy patient | 732 px | none |

No score, threshold or finding changed. What did:

- **An answer moves on by itself.** Half the taps were Continue. The tapped answer
  shows for 180 ms, then the next question opens.
- **The first question is on the cover**, and the indications list sits under the
  justification question instead of pushing Yes and No off a phone screen.
- **One set of choices on the picture steps.** Each option was there twice, as a
  drawing and again in a list below.
- **Change, beside every recorded response on the summary**, goes to that question
  and straight back.
- **Another tooth for the same patient** can be any of the other three, and the
  questions about the patient are passed over rather than stepped through.
- **The radiograph image is added on the summary**, the only place it is used.

What stops that recording something by accident:

- An answer that stops the assessment or opens more to fill in (no justification,
  no radiograph, medical history: Yes) waits for Continue. So do the checklists,
  where the button reads "None of these" until something is ticked and says how
  many options are still out of sight.
- Taps are ignored for 400 ms from the last one that moved on, so a double tap
  cannot answer the next question.
- The next screen shows the answer that was recorded, above the question.
- It moves on only the first time a question is answered. Going back to one, to
  look or to change it, needs Continue.
- The summary cannot open while a question that applies is unanswered. If a change
  brings up new ones - the other arch, or a radiograph that is now available - they
  are all asked, checklists included.

An unanswered medical history also used to be worded "No" on the summary; it is a
dash now. Only a damaged saved record could have shown it.

`tests/third-molar-flow.cjs` covers all of this in real time. The other suites step
through with `tests/third-molar-steps.cjs`, which moves the page's clock on instead
of waiting.

## What changed on 24 December 2026 (v1.11.0): advice corrected

Found by reading every sentence the tool can produce (123 cases, 110 texts) against
SDCEP's guidance on anticoagulants and antiplatelets (2nd edition, 2022) and on MRONJ
(2017, extant 2024, with its 2024 supplement).

- **Clopidogrel, prasugrel, ticagrelor and dipyridamole: treat without
  interrupting.** The tool said to consult the prescriber, which is SDCEP's advice
  for an anticoagulant *with* an antiplatelet. Treating through single or dual
  antiplatelet therapy is a strong recommendation. A test had pinned the mistake.
- **That combination now has its own finding**, which replaces the advice for each
  drug. Before, both were shown, and they contradicted each other.
- **Direct oral anticoagulants**: a simple extraction does not interrupt the drug,
  and every next dose waits four hours after haemostasis, including the evening dose
  of apixaban or dabigatran.
- **Low molecular weight heparin and denosumab for osteoporosis (Prolia)** can be
  recorded. Neither sets a referral minimum.
- **A single nerve sign that is not one of the three RCS England names was reported
  as being among them.** Only pairs had been tested.
- The coronectomy entry on the evidence page still said the tool asked about none of
  the tooth factors. It has since v1.7.0.

Left alone then, because it was Aiden's decision: the referral levels and risk groups
for bisphosphonates. He decided on 25 December; see v1.12.0.

**1.11.1, the same day.** On consecutive Yes/No questions the browser reused the button
just pressed, so the next question's Yes faded out of its chosen colour for about a tenth
of a second, as if already answered. Nothing was recorded. `QuestionBody` is keyed by step
now, and `third-molar-flow.cjs` checks it frame by frame. Seen on the live site straight
after the release, not by any test.

## What changed on 25 December 2026 (v1.12.0): MRONJ drugs follow SDCEP

Aiden's decision. This tool referred patients that the MRONJ tool kept in primary care.

- **No referral minimum for the drug.** A long course or an infusion for osteoporosis
  used to set a DWSI, and a drug for cancer a DWSI or Specialist. SDCEP finds no benefit
  in referring for exposure alone (guidance, section 4, page 13), so the difficulty of the
  extraction decides.
- **SDCEP's risk groups.** `bisphosphonatesUnder5` and `bisphosphonates5plus` replace
  `bisphosphonates`, which had put every infusion for osteoporosis at raised risk. Long-term
  steroids (the `adrenal` item) move a short course, or denosumab, to higher risk. SDCEP
  gives "less than" and "more than" five years; exactly five counts as higher here, as in
  the MRONJ tool.
- **One finding per patient** (`mronjFinding`), because a patient has one risk group. A
  finding per drug would have said higher and low together for a long course followed by
  denosumab.
- **A drug for cancer**: SDCEP says to consider consulting an oral surgery or special care
  dentistry specialist on assessment and treatment planning (pages 14 and 16). That is
  advice, not a referral, so it stands beside the suggested provider on the summary and in
  the PDF, and goes when the difficulty already sends the patient to a specialist. The
  MRONJ tool had never said it either; it does from 0.3.2.
- `tests/third-molar.cjs` compares the two tools on 20 patients: same risk group, same word
  on specialists.

Two faults found on the way, both older:

- An entry recorded by an earlier version asks to be recorded again, and doing so left the
  old entry and its request on the summary for good. `CLEARS` removes it.
- With both endocarditis groups ticked the summary said that prophylaxis is recommended and
  that it is not. The high-risk advice now stands alone.
