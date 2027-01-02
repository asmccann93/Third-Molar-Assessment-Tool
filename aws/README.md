# The server on AWS

Everything about a patient goes from the page straight to this server, which is one AWS
Lambda function in London, and never through the rest of the site:

- **AI Notes.** Recordings, transcripts and notes. It sends the recording to Speechmatics
  for transcription and the transcript to Claude on Amazon Bedrock for drafting, and
  stores nothing.
- **The complication audit.** Its cases: a date, a tooth or site, a procedure and what
  happened, with no name and no number. They are kept in a DynamoDB table in London.

It is on AWS because AWS's agreement covers health data. Vercel, which serves the rest of
the site, may not be sent any of it, and `site-check.js` fails if either page would.

```
 AI Notes ─── recording, transcript, note ──►  this server ──► Speechmatics (EU1)
 The audit ── cases ────────────────────────►       │   ├────► Amazon Bedrock (London)
    │                                               │   └────► the table (London)
    └── sign-in, a pass, settings ──► Vercel ◄──────┘ the key to check passes with
```

| File | What it is |
|---|---|
| `template.yaml` | Everything there is in AWS. Uploaded once, by hand, in the console. |
| `index.mjs` | The front door: who is asking, and what for. |
| `transcribe.mjs`, `extract.mjs` | AI Notes' two steps. |
| `audit.mjs`, `_cases.mjs` | The audit's cases: reading and saving them, and the table they are in. |
| `_models.mjs` | Which AI model drafts, what each one accepts, and what AWS's refusals mean in plain words. |
| `_ticket.mjs` | Whose transcription job is whose. |
| `_logging.mjs` | Refuses to draft if AWS is set to keep copies. |
| `_ask.mjs` | How it asks anyone else for anything: a new connection each time. |
| `_sign.mjs` | Signs requests to AWS. |
| `address.json` | The server's address, and the role GitHub uses. Not secrets. |
| `connect.mjs` | Writes the address into the two pages and their security headers. |
| `pack.sh` | Makes the zip. |

It also uses `api/_pass.mjs`, `api/_prompt.mjs`, `api/_checklists.mjs`, `api/_teeth.mjs`,
`api/_wording.mjs`, `api/_second.mjs` and `api/_audit.mjs`, which are packed with it.

## Setting it up

Once, by the owner of the AWS account, signed in as an administrator.

1. AWS console. Region, top right: **Europe (London)**.
2. **CloudFormation**, **Create stack**, **With new resources**. **Upload a template
   file**: `template.yaml`.
3. Name: `oral-surgery-assess`. Paste a Speechmatics key where it asks for one.
4. **Next**, tick the box about IAM resources at the bottom, **Next**, **Submit**.
5. Wait for **CREATE_COMPLETE**, a minute or two. The **Outputs** tab has an address
   and a role.

If it stops with **Unable to get mapping for OnlyInLondon**, the region was not London.
If it says the GitHub provider **already exists**, this AWS account already lets GitHub
in for something else: take the `GitHub` block out of a copy of the template and put
that provider's ARN in place of `!Ref GitHub`.

## Switching it on

Until this is done `address.json` is empty, `site-check.js` fails on purpose, and this
version must not go to `main`: AI Notes would have no server.

1. Here: `node aws/connect.mjs <address> <role>`. Put the day's date on the privacy page
   and beside it in `sitemap.xml`, and a new `BUILD` in `ai-notes/index.html`. Then
   `node site-check.js . --skip-cache` and every test.
2. Push to `main`. Vercel takes a minute. The **Server on AWS** workflow puts the code on
   AWS and waits until the server says it is running it: about three. Until then AI Notes
   says that its server is not working, and the audit saves on the device and tries again.
3. Run **Site check** by hand on GitHub: it asks the server how it is, and that it lets
   nobody in without a pass.
4. Sign in and open the audit, which should say "Saved to your account" and how many
   cases it brought over. Record one made-up appointment in AI Notes, start to finish. If
   that says the AI model is not available, AWS has closed the model to the account: see
   "Another model" below.
5. Delete what is no longer used: the variables named in the main README, in Vercel; the
   old Speechmatics key, at Speechmatics; the old AWS access key, in IAM.
6. Bring the DPIA up to date with where things go now, and write the audit's own.
7. Close the old store.

If GitHub is not let in at step 2, the owner can put the code there by hand: make the zip
with `aws/pack.sh`, then Lambda, `oral-surgery-assess`, **Code**, **Upload from**, **.zip
file**. What GitHub says it is, as AWS sees it, has to be one of the two under `sub` in
`template.yaml`.

## Closing the old store

Before the move the audit's cases were kept in a database at Upstash.
`api/audit.mjs` can still read it, and nothing can write to it. The first time each
device opens the audit after the move, the page reads the old store, adds what is on the
device, and sends the lot to AWS. **Backup and settings** then says "Brought over from
the old store on ..., N appointments". One device is enough: it brings everything the old
store has, and any other device adds its own when it is next opened.

Once it says so:

1. Delete `api/audit.mjs`, `api/_oldstore.mjs` and `api/keepalive.mjs`; the `crons` entry
   in `vercel.json`; `/api/keepalive` in `middleware.js`; the step called "The audit's old
   database must be answering" in `.github/workflows/site-check.yml`; "THE OLD STORE" in
   `audit/index.html`; `/api/audit` in check 8 of `site-check.js`; and their tests.
2. The owner deletes the database in Vercel, under **Storage**. That deletes the cases in
   it for good.

## Afterwards

**New versions** need nothing done in AWS. A push to `main` that touches these files
runs the tests, then replaces the code. GitHub has no key: AWS trusts this project's
`main` branch to do that one thing.

**A new Speechmatics key.** CloudFormation, the `oral-surgery-assess` stack, **Update**,
**Use existing template**, paste the new key, and keep going to the end. Try a recording,
then delete the old key at Speechmatics.

**A change to `template.yaml`** is not picked up from here. The same place, **Update**,
**Replace existing template**, and upload the new one.

**Changing `SESSION_SECRET` on Vercel** needs nothing done here. The server asks for the
new key itself.

**Another model.** Claude Sonnet 4.6 has drafted the notes since 1 January 2027, worked on
in London and nowhere else. It took over from Claude Sonnet 4.5, which AWS ends on 8 April
2027. Claude Sonnet 5.5 is newer, but AWS refuses the Claude 5 models to this account ("not
available for this account", last tried on 1 January 2027), which only AWS can change. AWS
emails the account, and marks a model as legacy, at least six months before it ends one.

1. The owner of the AWS account opens the new one once: Amazon Bedrock, London, the
   playground, one message.
2. Add it to `TRIALS` in `_models.mjs` and to `MODELS` in `tests/model-check.template.html`,
   then `node tests/build-eval.mjs`. Nothing is needed in AWS: `ServerRole` in
   `template.yaml` allows any Claude model asked for in London by its own name, which is then
   worked on in London.
3. An admin runs `/ai-notes/admin/model-check/` on it. The page sends 17 invented
   conversations and shows what each draft invented or missed. `extraction-vague` and
   `patient-raises-risk` catch a model being helpful; `sedation-discussed-never-given` and
   `lesion-urgent-referral` catch one that leaves things out. A tick means only that the
   rules found nothing, so read the drafts too: **Copy the results** has every one.
4. Change `LIVE_MODEL` in `_models.mjs`, and push. What each model accepts is worked out
   from its id there, so nothing else needs editing. To go back, revert that.
5. Record one made-up consultation from start to finish.
6. Put the new model, and where it works, in the DPIA (section 2.7).

With some of the newest, Claude Opus 5.6 for one, AWS keeps copies for up to 30 days and its
staff may read them. AWS refuses those unless the account is set to allow it (`aws_review`),
and it must not be.

**Where a model may work.** London, and nothing wider: `extract.mjs` refuses any other before
it sends a word. `template.yaml` still lets the server use Claude Sonnet 4.5 in the EU, which
it never asks for now. Take that part out the next time the file changes for another reason.

**Changed the instructions** (`api/_prompt.mjs`, `api/_checklists.mjs`)? Run the same check
on the model in use. The results name the wording they were run on ("Instructions:" and
eight characters), so an old run is never mistaken for a test of the new words.

**What it costs.** Lambda's free allowance is a million requests and 400,000 GB-seconds a
month. An appointment is about a dozen requests and a minute of a half-gigabyte function.
The table costs less than a penny a month. Speechmatics and Bedrock cost what they did
before.

**Looking after it.** `<address>/health` says which version is running and whether AWS is
keeping copies; `<address>/health?audit` asks after the table as well. The daily check on
GitHub asks both, and asks that nobody gets in without a pass. Errors are in CloudWatch,
`/oral-surgery-assess/server`, for 30 days: messages only, never anything a patient or a
dentist said, and never a case.

**Deleted cases.** A case deleted in the audit is overwritten at once, but AWS can put the
whole table back to how it was at any moment in the last 35 days (DynamoDB, the table,
**Backups**, **Restore to point in time**). So a deleted case is gone for good after 35
days, and one deleted by mistake can be had back until then.

**Taking it away.** Delete the stack. The audit's table is kept, on purpose, and so is the
copy of `template.yaml` that CloudFormation holds in a storage bucket of its own. Delete
the table by hand, in DynamoDB, if the cases are to go too.
