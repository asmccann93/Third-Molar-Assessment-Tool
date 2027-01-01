// aws/_cases.mjs
//
// Where the complication audit's cases are kept: one DynamoDB table in London, made by
// template.yaml (AuditCases). One entry for each appointment:
//
//   who       the initials of whoever saved it. Everyone has their own list
//   id        the appointment
//   updated   when it was last changed: the later copy wins, and AWS itself holds to
//             that, so two devices saving at once cannot undo each other
//   entry     the appointment, exactly as validateVisit passed it (api/_audit.mjs). No
//             name and no number: a case is found again by its date and tooth
//
// This server may read the table and add to it, and that is all: it is not allowed to
// delete anything (ServerRole). A deleted appointment is one whose entry has been
// replaced with { id, deleted: true, updated }.

import { validateVisit } from '../api/_audit.mjs';
import { ask } from './_ask.mjs';
import { signRequest } from './_sign.mjs';

const table = () => process.env.AUDIT_TABLE || '';
export const isSetUp = () => !!table();

const AT_ONCE = 10;
const NAMES = { '#who': 'who', '#id': 'id' };
export const _retry = { sleepMs: null };          // the tests do not wait
const pause = (ms) => new Promise((r) => setTimeout(r, _retry.sleepMs === null ? ms : _retry.sleepMs));

/* One request to DynamoDB. Returns what it said, or null if it would not save an entry
   because it already has a later one. Tries again if AWS is busy or does not answer:
   every request here can safely be sent twice. */
async function dynamo(action, said) {
  const region = process.env.AWS_REGION || 'eu-west-2';
  const host = `dynamodb.${region}.amazonaws.com`;
  const body = JSON.stringify({ TableName: table(), ...said });
  for (let go = 1; ; go++) {
    let r = null, kind = 'no answer';
    try {
      const headers = await signRequest({
        method: 'POST', host, path: '/', body, region, service: 'dynamodb',
        creds: {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
          sessionToken: process.env.AWS_SESSION_TOKEN || null
        },
        extraHeaders: { 'content-type': 'application/x-amz-json-1.0', 'x-amz-target': `DynamoDB_20120810.${action}` }
      });
      r = await ask(`https://${host}/`, { method: 'POST', headers, body, signal: AbortSignal.timeout(6000) });
      const answer = await r.json();
      if (r.ok) return answer;
      kind = String((answer && answer.__type) || '').split('#').pop().slice(0, 80) || String(r.status);
    } catch { /* no answer, or half of one */ }
    if (kind === 'ConditionalCheckFailedException') return null;
    const worthAnother = !r || r.ok || r.status >= 500 || /Throttl|Throughput|RequestLimit|TransactionConflict/.test(kind);
    // What went wrong, by name. Never the entry, and never what AWS said about it.
    if (!worthAnother || go === 3) throw new Error(`the audit's table: ${action}, ${kind}`);
    await pause(150 * go * go);
  }
}

/* A clinician's cases, as many as AWS reads out at once (about 3,000), in order of id.
   `next` is where to carry on from, or null at the end. */
export async function readSome(who, after) {
  const page = await dynamo('Query', {
    ConsistentRead: true,
    KeyConditionExpression: '#who = :who',
    ProjectionExpression: '#id, #entry',
    ExpressionAttributeNames: { ...NAMES, '#entry': 'entry' },
    ExpressionAttributeValues: { ':who': { S: who } },
    ...(after ? { ExclusiveStartKey: { who: { S: who }, id: { S: after } } } : {})
  });
  const visits = [];
  for (const item of page.Items || []) {
    try { const v = validateVisit(JSON.parse(item.entry.S)); if (v) visits.push(v); } catch { /* skip a bad entry */ }
  }
  const last = page.LastEvaluatedKey;
  return { visits, next: last && last.id ? last.id.S : null };
}

/* Save the ones that are later than what is kept. Returns how many were. */
export async function saveNewer(who, visits) {
  const latest = new Map();
  for (const v of visits) if (!latest.has(v.id) || latest.get(v.id).updated < v.updated) latest.set(v.id, v);
  const waiting = [...latest.values()];
  let saved = 0, failed = null;
  const work = async () => {
    for (let v = waiting.pop(); v && !failed; v = waiting.pop()) {
      try {
        const done = await dynamo('PutItem', {
          Item: { who: { S: who }, id: { S: v.id }, updated: { N: String(v.updated) }, entry: { S: JSON.stringify(v) } },
          ConditionExpression: 'attribute_not_exists(#id) OR #updated < :updated',
          ExpressionAttributeNames: { '#id': 'id', '#updated': 'updated' },
          ExpressionAttributeValues: { ':updated': { N: String(v.updated) } }
        });
        if (done) saved++;
      } catch (err) { failed = failed || err; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, waiting.length) }, work));
  // The page still has everything, and sends whatever is not confirmed again.
  if (failed) throw failed;
  return saved;
}

/* Is the table there and answering? For the daily check. It reads a list that nobody
   can have, since initials are letters. A good answer is remembered for ten minutes. */
let goodUntil = 0;
export async function answering() {
  if (!isSetUp()) return 'not set up';
  if (Date.now() < goodUntil) return 'ok';
  try { await readSome('-', null); } catch (err) {
    console.error('server:', err && err.message);
    return 'failing';
  }
  goodUntil = Date.now() + 10 * 60_000;
  return 'ok';
}
export function _forgetTable() { goodUntil = 0; }
