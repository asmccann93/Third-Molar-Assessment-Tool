# oralsurgeryassess.com

Clinical decision-support tools for UK dentists, plus one private tool. Static
HTML, no build step, no dependencies, deployed on Vercel.

Developed by Aiden McCann.

---

## Layout

```
/                       Overview (hub)          index.html + sw.js
/third-molar/           Third Molar assessment  index.html + sw.js
/sedation/              Sedation                index.html + sw.js
/local-anaesthetic/     Local Anaesthetic       index.html + sw.js
/asa-assessment/        ASA Assessment          index.html + sw.js
/anticoagulants/        Anticoagulants          index.html + sw.js
/mronj/                 MRONJ Risk              index.html + sw.js
/endocarditis/          Endocarditis            index.html + sw.js
/extraction-problems/   Problems after an extraction  index.html + sw.js
/aftercare/             Patient leaflets        index.html
/videos/                Patient information videos  index.html + seven .mp4 and .jpg files
/videos/<id>/           One video on a page of its own (seven)  index.html
/implant/               Implant Case Assessment — its author's own, gated to him
/audit/                 Complication Audit — sign-in gated, admins only
/ai-notes/              AI Notes  — PRIVATE, sign-in gated
/ai-notes/admin/        Staff accounts — admins only (add, new setup link, disable, delete)
/ai-notes/setup/        One-time account setup from a setup link — open, no session
/api/                   Serverless routes on Vercel: sign-in, accounts and settings
                        (_-prefixed files are helpers). Nothing about a patient is
                        sent to any of them
/aws/                   The server on AWS, in London: AI Notes' recordings, transcripts
                        and notes, and the audit's cases, go there and nowhere else.
                        See aws/README.md
/fonts/                 Self-hosted IBM Plex + Source Serif
middleware.js           Edge gate for /ai-notes/, /implant/ and /api/
vercel.json             Headers and function limits, path-scoped
site-check.js           Pre-deploy checks
```

Each public tool is a self-contained `index.html` with its own service worker and
its own cache prefix. They share an origin but nothing else — no shared
stylesheet, no shared JS. Design tokens are duplicated per page on purpose:
copying a token block is cheaper than a build step.

### No build step, deliberately

There is no `package.json` and no bundler. Two consequences worth knowing:

- API routes use the **`.mjs`** extension. Without a `package.json` declaring
  `"type": "module"`, Node treats `.js` as CommonJS and `export` fails.
- A root `package.json` with `"type": "module"` **would break CI**, because
  `site-check.js` is CommonJS and uses `require`. If you ever add one, convert
  or rename that file in the same commit.

---

## Deploying

Files are uploaded through the GitHub web UI; there is no local clone. Every push
to `main` triggers a Vercel production deploy.

The uploader commits into whichever directory you are viewing, and it cannot
create directories. To add a file to a new folder, use **Add file → Create new
file** and type the path with a slash (`api/example.mjs`) — that creates the
folder — then upload the rest to `/upload/main/<folder>`.

**The copy on GitHub.** GitHub Pages is switched on for this repository. While the
project is public, GitHub also publishes every push at github.io, with no sign-in in
front of anything. `_config.yml` leaves every file out of that copy, so it is empty.
Keep the file, private or not: it is what makes the project safe to open up again.
Vercel takes no notice of it.

**If the project is private.** Two things then matter on the free plans.

- *Whose name a commit is in.* Vercel puts a private project's commit live only if its
  author is the GitHub account connected to the owner's Vercel account (Account
  settings, Authentication). So every commit is in Aiden McCann's name, and its message
  says where Claude wrote it. It says so in a sentence, not in a `Co-Authored-By` line:
  Vercel does not count Claude as a second person, but people have reported that the
  line can stop a commit. One that Vercel refuses leaves the live site as it was.
- *How long the checks take.* GitHub gives the owner of private projects $12 of computer
  time a month, which is 2,000 minutes of these checks. Once it is used up nothing runs
  until the next month, unless a card is on the account, and that includes putting a new
  version of the AI Notes server on AWS. So a push runs the checks for what it changed,
  and everything runs once a week. `tests/changed.mjs` decides, and a new test or a new
  tool has to be added to its list.

**Ordering matters.** `vercel.json` declares a `functions` block naming specific
files. Vercel fails the build when a `functions` pattern matches nothing, so
config and the files it references must land together or config must land last.
A failed build does not break the site — Vercel keeps serving the previous
deployment — but it silently blocks every subsequent deploy until fixed.

After uploading, run:

```
node site-check.js .            # verify
node site-check.js . --record   # accept current state as the baseline
```

---

## Patient information videos

Seven short videos with captions, at `/videos/`: four added on 27 December 2026, on IV sedation
and lower wisdom tooth surgery, and three on 28 December, on dental implants. They are made
outside this repository; only the finished files are here.

- Each file is named after its contents (`sedation-escort.1a2b3c4d.mp4`), because browsers
  keep them for a year. A changed video gets a new name, and the old file is deleted.
- Keep each video under 15 MB, and make it with `-movflags +faststart`, so that it starts
  at once on a phone. Keep the folder under 80 MB, because the whole site should stay under
  100 MB on the free hosting plan. `site-check.js` checks all of this.
- Each has a watermark, the tooth and oralsurgeryassess.com, and ends with who made it.
- The words of each video are written out on the page. Change them when a video changes.
- Each video also has a page of its own, `/videos/<id>/`, added on 31 December 2026 because
  Google shows a video only from a page that is there for that video. On it the video is near
  the top, with nothing over it but the play button. "Jump to a part" plays from there, and so
  does an address ending in `?t=` and a number of seconds, which is how Google links to a part.
  Its words are in a box that opens when it is pressed. They are in the page either way, so a
  search engine reads them, and the box opens by itself to print.
- The title, description, picture, length, date and parts of each video are told to search
  engines twice: in its page (`#page-data`) and in `sitemap.xml`. `tests/search.mjs` fails if
  the two differ, and `tests/videos.cjs` if the page says something else. When a video changes,
  change all three. The parts' start times come from the video's timing list.
- "Share this video" opens the share sheet on a phone or tablet, and copies the address on a
  computer. It gives the video's own page, and so does "Code to scan". The codes printed on
  leaflets, and links sent before 31 December 2026, open `/videos/#<id>` instead. Both have
  been given to patients, so never change an id, and never take a video off `/videos/`.
- The videos follow the patient leaflets, and the risk figures on the developer's consent
  forms. The implant figures come from the reviews listed on the About page. If one of
  those changes, check the video.

---

## Working without a connection

Overview and the eight public tools each keep a copy of themselves on the device,
through the `sw.js` beside their `index.html`. The hub's worker also looks after
the leaflets, the videos' pages, About, Terms and Privacy. It never saves a video: they need a
connection to play.

A page always tries the network first, so a working connection gets the latest
version. The saved copy opens instead when:

- there is no connection;
- the server is in trouble (a 5xx);
- the whole page has not arrived after **two and a half seconds**. This is the one
  that matters in a practice: Wi-Fi that is connected but not answering is not
  "offline" to a browser. Until 24 December 2026 it left a blank page, for over 45
  seconds when measured. A late answer still replaces the saved copy for next time.

Only the page itself is ever saved as the page. Opening an icon or a drawing in its
own tab, or mistyping an address, used to replace the saved copy of some tools.

The code for this is the same in all seven workers, between the "shared code"
comments; `site-check.js` fails if one differs. `tests/offline.cjs` opens every page
on every kind of bad connection.

**The sign-in tools keep nothing, on purpose.** A saved copy would open without the
sign-in. Without an answer from the network they stay shut.

A device picks up a new worker about three seconds into its next visit on a working
connection, tool by tool.

---

## The checks

`site-check.js` exists because four failure modes here are silent — the site
looks fine and the damage appears later on someone else's device.

1. **`index.html` changed, cache name didn't.** Installed browsers keep serving
   the old page indefinitely. Bump the `CACHE` constant in that tool's `sw.js`.
2. **A page deployed with a stale switcher.** One tool vanishes from the bar on
   that page only.
3. **AI Notes leaking into a public switcher, or starting to persist data.**
   Checked in the inverse direction from the others — see below.
4. **What is typed about a patient going to an online spell checker.** Microsoft
   Edge sends typed text to Microsoft by default, and Chrome sends it to Google if
   asked. AI Notes, its accounts page, Sedation and Third Molar switch this off on
   the opening `<html>` tag (`spellcheck="false" writingsuggestions="false"`), which
   every box on the page follows. Give any new page that takes patient details the
   same tag, and add it to the list in check 7.

CI runs the same script on every push, plus a git-history cache comparison and the
tests for whatever changed (`node tests/changed.mjs BEFORE` says which those are).
Every test runs on a Sunday, or when **Site check** is run by hand with "Run every
check" ticked. A daily canary job hits production and asserts that the public pages
return 200 and that AI Notes, the implant tool and the audit return 401.

---

## AI Notes

A private tool that records a consent conversation, transcribes it, and drafts a
structured clinical note for the dentist to correct and paste into the record.
Opened from its card on the hub, and behind the sign-in. Governed by `DPIA-AI-Notes.md`.

### Drafting aids (built 27 September 2026)

- **Sources.** Each sentence of a drafted field comes back with 1–3 word-for-word
  quotes. The page (not the server) checks each quote against the transcript it
  already holds: a quote counts only if it is at least three words, has no
  ellipsis and sits inside one stretch of one speaker's turn (turns are cut at
  pauses and at the Dictate press). Dictated words never count as evidence for a
  conversation field. Unmatched sentences are listed as "Not found in the
  recording". A fourth, separate list — it never merges with `gaps` or `notSaid`.
- **Covered elsewhere.** A `notSaid` item can be marked as covered by a named
  source (medical history form, sedation assessment, written information, an
  earlier appointment). It leaves the `notSaid` list and appears in its own
  "Covered elsewhere" block and section of the copied note; nothing is written
  into the note fields. Undo is one click.
- **Checklist while recording.** The recording screen lists the topics the
  checklist will look for, from `/api/checklist`.
- **Record more.** Up to three recordings per consultation (`CFG.MAX_PARTS`).
  `/extract` accepts `{ parts: [...] }`; later recordings get speaker labels
  `R2-S1`, `R3-S1`… and a `[SEPARATE RECORDING n of m]` line so dictation and
  speaker identity never carry across. A failed extra recording can be retried
  or dropped without losing the existing note.

### Drafting aids, second batch (built 27 September 2026)

- **Answer a gap.** The model returns one neutral question per fillable gap
  (`questions: [{gap, field, ask}]`). The server keeps a question only if its gap
  is exactly in the list, its field is one of the twelve conversation fields and
  applies to the consult type, and it contains no figure. The page offers
  Answer on those gaps only — never on "Not said" — and appends what the
  clinician types to that field word for word. Undo takes out exactly that line.
- **Checklists for every consult type.** Exam/recall and emergency get
  record-keeping lists (CGDent headings; "Not recorded:" items, found in the
  conversation or the dictation, shown under their own heading); perio,
  restorative, endo and treatment-plan get consent lists. All six are
  `reviewed: false` drafts and the page says so until the clinical lead has
  reviewed them.
- **BPE.** `bpe: {UR, UA, UL, LR, LA, LL, named, quotes}` only as stated;
  invalid codes dropped; a BPE given in a shape that cannot be read becomes a
  gap. Editable chart on the page, quote checked against the transcript, one
  line in the copied note and in the referral (server accepts only the chart's
  exact format). Scores said without sextants are flagged.
- **To do.** `actions: [{text, quotes}]` — tasks said in the recording, in their
  own panel with tick boxes and Copy list. Never part of the copied note.

### Treatment carried out today, and the LA given (built 27 September 2026)

- `treatmentToday` was a dictated field until 13 December 2026: taken from the
  dictation only, and only treatment described as done. **Superseded** — see
  "Treatment, repetition and SOAP headings" below: it now comes from the
  conversation too and is offered on every appointment. Own "Treatment" section
  in the Clinical and Consent layouts; first under Plan in SOAP.
- `laLog`: local anaesthetic only, one row per dictated statement (agent,
  strength, amount, technique, site, batch, notes, quotes). Nothing converted
  or calculated. Editable table; rows and batch numbers checked against the
  dictation; rows can be added by hand.
- Neither reaches the patient summary or the post-op sheet (the post-op
  request now carries no dictated field at all); the referral gets the
  treatment. A page that does not send `features: ['treatment']` (a tab open
  over a deploy) receives both folded into `plan`, labelled.

### PMPR and the radiograph report (built 27 September 2026, evening)

- **PMPR tick** on exam/recall and perio: "Full mouth professional mechanical
  plaque removal (PMPR) carried out today". The clinician's own record, not
  model output: when ticked, that fixed line goes into the note where the
  treatment sits (and its Copy), and to a referral as "Recorded by the
  clinician" (the server accepts that exact line and nothing else). Kept
  through a redraft; cleared with the consultation.
- **Radiograph report** on every consult type: `radiographs: {views,
  justification, quality: 'A'|'N'|null, fault, quotes}`, dictation only
  (cleared on the server and the page when nothing was dictated). A/N is the
  UK image quality scale; any other grade is left blank with a gap. The
  findings stay in `radiographicFindings`, shown as "Report". Each part is
  checked against the dictation on its own; missing justification or grade is
  pointed out. Offered empty on exam/recall for hand entry. Older pages get it
  folded into `radiographicFindings`.
- "(dictated)" and the Dictated tag now appear only when the recordings the
  note was drafted from include a dictation.

### Phrases, note style, F8 and the floating recorder (built 13 December 2026)

- **Your phrases.** Each clinician keeps up to 20 pieces of their own
  standard wording (30-character button name, 400 characters of text, 4 KB in
  all) on their account, set to a note section or to "wherever my cursor is".
  A tap on the phrase bar over the draft inserts it through the same input
  path as typing, so the field is marked edited, gaps and the consent text
  follow it, and Ctrl+Z takes it back out. The server refuses a phrase holding
  a CHI/NHS-shaped number or a full date (dental periods such as 3/12 are
  fine). Nothing about a phrase is sent to the model.
- **Note style.** `sentences` (the prompt exactly as before, byte for byte) or
  `shorthand` (C/O, O/E, MH, LA …), per clinician. `/extract` takes
  `style`; anything unknown drafts in sentences. Shorthand replaces one line
  of the STYLE section and states that it changes wording, never content: no
  dropped negatives, NAD only where said, patient questions verbatim. Patient
  sheets and the referral are always in full; the consent text warns when it
  came from a shorthand note. The shorthand wording is Claude's, to Aiden's
  brief, not yet reviewed against real notes.
- **F8** pauses and resumes while recording — from the keyboard, or a USB foot
  switch set to send F8. Never Start or Stop. Held = once; presses within
  500 ms = once. Works while the page or its floating window has the keyboard.
- **Floating recorder** (Chrome and Edge): a Document Picture-in-Picture
  window with the timer, level, state, Pause, Dictate and Stop, on top of
  EXACT/SOE. Opened by its button or, if set, by Start. Closes on Stop,
  Discard, Clear, Lock and the idle wipe. While open it also runs the level
  meter and the limit checks, which the browser may slow on a page that is
  not being drawn.
- Phrases, style and the float setting are saved by `POST /api/prefs` as
  `prefs` on the account record, and come back with `GET /api/auth`
  (`null` = could not read, `{}` = none). Layouts and prefs now stop at
  `PERSONAL_SAFE_BYTES` (48 KB), 16 KB under the ceiling account changes work
  to, so a colleague can always be added.

### Treatment, repetition and SOAP headings (built 13 December 2026, later)

- **Treatment carried out today** is offered on every appointment, and filled
  from the conversation as well as the dictation — only what is said as DONE
  ("that's the tooth out"), never what is proposed or about to happen ("we'll
  take it out today"). The server no longer clears it when nothing was
  dictated (the LA log still is dictation only). It is listed in
  `EITHER_SOURCE_FIELDS` (`api/_prompt.mjs`, mirrored on the page): no
  "Dictated" tag, no "(dictated)" in the record or the referral, and its
  sources may be found in either. A sentence resting on the conversation alone
  counts as found, with a reminder to check it says done rather than planned.
  Empty, it reads "Nothing recorded as done today", is not a gap or a stop, and
  is left off the paper along with a heading that would stand over nothing.
- **Each fact once.** The drafting prompt's EACH FACT ONCE section: the
  treatment lives in `proposed` (and `planItems`, the one stated exception);
  `decision` is the patient's answer only; `nextStep` the logistics only; the
  dictated `plan` only what the dictation adds; and so on. Repetition only —
  every gap rule still holds. Wording is Claude's, to Aiden's brief.
- **SOAP without "Subjective" and "Objective".** Same order; those two sections
  have no heading, on screen, on paper or in the copy. Assessment and Plan keep
  theirs. A layout section may now have an empty heading (`_layouts.mjs` and
  the builder accept it), so a layout rearranged from SOAP can be saved.
- Three new fixtures in `tests/fixtures/transcripts.json`
  (`treatment-said-as-done`, `treatment-only-planned`, `one-fact-once`) for
  the console evaluator, each proved able to fail by `tests/build-eval.mjs`.

### Routes

Recordings, transcripts, notes and the audit's cases go to the server on AWS
(`aws/README.md`), whose agreement covers health data. None of it may be sent to Vercel.
The two pages show the server a pass, which they get from `/api/pass` and which lasts ten
minutes. `site-check.js` fails if either asks this site for anything outside a short list,
or if any of the work comes back to `api/`.

| On AWS | Purpose |
|---|---|
| `/transcribe` | Speechmatics batch proxy, diarised. Submits, polls, returns turns, deletes the job. |
| `/extract` | Bedrock, signed by hand. Transcript in, structured note out. An admin's `check` picks a model for the model check page; nothing else can. |
| `/forget` | Deletes a job at Speechmatics as the page closes. |
| `/audit` | The complication audit's cases, for an admin: reads them and saves them. |
| `/health` | Which version is running, and whether AWS is keeping copies. |

| On Vercel | Runtime | Purpose |
|---|---|---|
| `/api/auth` | Node | Email + password (or, while `APP_USERS` is set, a passcode) in, signed session cookie out. **Ungated** — otherwise there is no way to log in. Same-origin JSON only. |
| `/api/account` | Node | Account setup from a one-time setup link. **Ungated**; the invite token is the key. |
| `/api/users` | Node | The admin page's API: list, add, new setup link, disable, enable, role, delete. Admins only. |
| `/api/pass` | Node | GET: the public key passes are checked with (**ungated**, not a secret). POST: a ten-minute pass for whoever is signed in. |
| `/api/audit`, `/api/keepalive` | Node | The audit's old store, read only, and what keeps it from being deleted. Both go when it is closed: `aws/README.md`. |
| `/api/checklist` | Node | GET only. The "not said" checklist topics for a consult type, shown on screen while recording. No patient data in or out. |
| `/api/layouts` | Node | POST only. Saves one note layout for one consult type onto the signed-in clinician's account. Read back with `/api/auth`. |
| `/api/prefs` | Node | POST only. Saves the clinician's phrases, note style and floating-recorder setting onto their account. Read back with `/api/auth`. |
| `api/_session.mjs` | shared | HMAC session tokens. Underscore prefix keeps it off the route table. |
| `api/_store.mjs` | shared | Staff accounts, read side (Edge-safe): the store, its cache, and `resolveSession`, the one "is this session still good?" check. |
| `api/_accounts.mjs` | Node | Passwords (scrypt), epochs, invites, in-memory throttles, store writes. |
| `api/_pass.mjs` | shared | Makes and checks passes. Packed with the AWS server too. |
| `api/_prompt.mjs` | shared | The extraction prompt. The file that gets iterated. Packed with the AWS server too. |

`middleware.js` gates `/ai-notes/` and `/api/` and nothing else. It returns 401
with an inline passcode form for navigations and 401 JSON for API requests.
`/api/auth`, `/api/pass` and `/ai-notes/sw.js` are explicitly open.

### Staff accounts

Sign-in is email + password. Accounts live in a Vercel Global Config store, one
small item per person, managed at `/ai-notes/admin/`; a colleague sets their
own password once, from a setup link the admin hands them (`/ai-notes/setup/`).
The store holds sign-in details only, nothing about any patient. Setup steps
and every variable are in `.env.example`.

**There is no second factor**, by the owner's decision (26 September 2026). The
password is the only thing between a guesser and a colleague's account, so each
password should be long (12 characters minimum is enforced) and unique to this
site, never one reused from elsewhere. To make up some of the difference, five
failed sign-ins on one account lock it for fifteen minutes (in memory, per
instance; nothing is written).

**The Hobby allowances are small, and going over one blocks the store for 30
days**, which would stop everyone signing in: 100 writes and 100,000 reads a
month, store size 1 MB (8 KB on older Vercel pages). So sign-in never writes;
the admin page allows 5 changes an hour and 10 a day per instance and refuses
to add anyone past 7 KB (about twenty staff); and nothing an outsider sends
forces a store read (junk setup links, unknown emails and wrong passwords are
answered from a list cached for 30 s). Check Usage now and then.

**Known races** (the store has no compare-and-swap and takes up to 10 s to show
a write everywhere):

- A disabled colleague stays signed in for up to about 40 s.
- A setup link replaced by "New setup link" can still be completed on another
  server for about 10 s afterwards; the admin page then shows that person
  Active, not Invited. Issue another link.
- One link completed twice at once: the last write wins, and only its session
  survives (each completion moves the epoch by its own random amount).
- Two admins disabling, deleting or demoting each other at the same moment: each
  change re-checks after ~11 s and undoes itself if no active admin is left.
- The throttles and the sign-in lock (sign-in, setup, admin writes) are per
  warm instance.

### Environment variables

Set in the Vercel dashboard, **Production scope only**. A preview deployment
otherwise runs the same code against the same keys on a URL nobody is watching.

| Variable | Notes |
|---|---|
| `APP_USERS` | Per-user passcodes as `AM:passcode,SM:passcode,NOC:passcode`. The initials are how the tool identifies who is signed in. Each passcode a passphrase, not four digits — the throttle is per warm instance and will not stop a determined guesser. |
| `IMPLANT_USERS` | Who may open `/implant/`, on top of a valid passcode: initials from `APP_USERS`, commas between (`AM`). **Unset means closed to everyone.** Anyone else signed in gets a 403 page saying it is not available to them. |
| `APP_PASSCODE` | **Do not set.** The old shared code. No longer honoured by `api/auth.mjs` (since 19 September 2026); if it is set, it is ignored and the function log says so. Deleted from Vercel on 17 September 2026. |
| `SESSION_SECRET` | Signs the session cookie, and makes the key that signs passes. `openssl rand -hex 32`. |

The Speechmatics key is on AWS, not here, and there are no AWS keys anywhere: the
server is given its own by AWS (`aws/README.md`). `SPEECHMATICS_API_KEY`,
`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, `BEDROCK_MODEL_ID` and
`DATA_RESIDENCY` are not used here any more, and should be deleted if they are still in
Vercel.

`.env.example` lists these with no values. Never put a real `.env` in an upload
folder, whether the project is public or private: `.gitignore` protects `git add`, not
the web uploader, and what has once been uploaded stays in the history.

### Changing the AI model

See `aws/README.md`, "Another model". It has been Claude Sonnet 4.6, in London, since
1 January 2027.

### Rotating a key

1. Create the replacement at the provider first.
2. Update the variable in Vercel, Production scope.
3. Redeploy — environment changes do not take effect until the next deployment.
4. Confirm `/ai-notes/` still unlocks and a test recording still completes.
5. Only then revoke the old key.

The Speechmatics key is changed in AWS instead: see `aws/README.md`.

Rotating `SESSION_SECRET` invalidates every live session immediately, which is
the intended behaviour if a device is lost.

### Two things that look like bugs and are not

**AI Notes has a card on the hub, and no other public page mentions it.** It is its
owner's own tool. On 31 December 2026 he asked for every mention of it to go, and on
1 January 2027 for its card to come back to the Sign-in required section, beside the
audit's and the implant tool's, so that he can see it. Not in the notice at the
foot of the hub, and not on the About page. The gate is the control, not the link.
All three cards give a name and no description, and the About page does not describe
them (2 January 2027): he is the only one who uses them.
`site-check.js` fails if the card goes, or if a public page names it anywhere else. The
privacy page is the exception: it says what happens to a recording. It is still kept
out of `sitemap.xml`.

**`ai-notes/sw.js` has no `CACHE` constant and caches nothing.** Every other
service worker here is offline-first. This one is network-only, and
`site-check.js` asserts the *absence* of a cache for that path, along with the
absence of `localStorage`, `sessionStorage` and `indexedDB` in the page. The
tool must persist nothing; an offline cache would defeat it entirely. For the
same reason `ai-notes` is deliberately excluded from the cache-bump loop in CI —
adding it there would fail every time the page is edited.

### Testing

```
node tests/integration.mjs      # the handlers: sign-in, transcription, drafting
node tests/aws.mjs              # the server on AWS: passes, tickets, its set-up file
node tests/audit-api.mjs        # where the audit's cases are kept
node tests/page.mjs             # the page (needs: npm i jsdom)
node tests/build-eval.mjs       # rebuilds the prompt evaluator and the model check page
node tests/aws-browser.cjs      # a whole appointment, and the audit, in Chrome, with
                                # stand-ins for Vercel and AWS; asks whether anything
                                # about a patient reached Vercel
node tests/model-check.cjs      # the model check page, in a browser, on the real server code
```

The third molar tool is checked separately, and by browser rather than jsdom,
because it is the one page here that is a minified React build — there is no DOM
for jsdom to drive that would tell you what it does. These need Chromium and are
run by hand:

```
npm install playwright --no-save
node tests/third-molar.cjs                        # 70 assertions — behaviour
TM_ARCH=lower node tests/third-molar-print.cjs    # 10 — A4 print, lower arch
TM_ARCH=upper node tests/third-molar-print.cjs    # 13 — A4 print, upper arch
node tests/third-molar-pdf.cjs                    # 10 — the downloaded PDF
node tests/third-molar-mobile.cjs                 #  2 — summary at 390px
node tests/phrases-browser.cjs                    # 31 — phrases, F8, style, float, treatment, SOAP
node -r ./tests/browser-shim.cjs tests/every-button.cjs  # presses everything on every public page
```

`tests/every-button.cjs` presses every button and link on every public page, and on
every step of every tool, and fails if a press shows nothing. A button with nothing
to do should be greyed out; a copy button has to say it copied.

They were written against the deployed bundle, then used to establish that a
build of `third-molar/src/bundle_entry.jsx` behaved identically before that
source was deployed for the first time on 29 Nov 2026. Set `TM_PAGE` to check a
rebuild before it replaces the live page — see `third-molar/src/README.md`.

No network, no credentials, safe to run anywhere. Speechmatics and Bedrock are
stubbed.

`integration.mjs` covers what is expensive or dangerous to get wrong server-side:
the Speechmatics job being deleted on every path, a malformed model response
failing loudly rather than yielding a partial note, a forged or expired cookie
being refused, and the residency guard rejecting a widening model id before any
request is signed.

`page.mjs` drives the real page in jsdom through its own controls — consent,
record, stop, draft, clear — with no test hooks in the production file. Three of
its assertions are DPIA claims rather than conveniences:

- recording is impossible before consent is ticked **and** a consult type chosen
- after Clear, no patient text survives anywhere in the DOM, consent is reset,
  and an abandoned transcription job is deleted server-side
- model output is rendered as text and never as markup — hostile content
  returned by the API creates no elements and executes nothing

Note that `S` and the other internals are not reachable from outside the page's
IIFE, deliberately. Tests must go through observable behaviour, which is the
right constraint: it means they exercise what actually happens rather than what
the code looks like.

No real patient audio until every box in DPIA Step 7 is ticked.
