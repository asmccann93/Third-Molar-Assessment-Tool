// tests/fake-dynamo.mjs
//
// A made-up DynamoDB table with the two requests the audit makes of the real one. Used by
// audit-api.mjs and aws-browser.cjs. As strict as the real one about what it is sent: a
// name that is defined and not used, a value of the wrong kind or a condition it does not
// know is refused, not guessed at. Checked against a full copy of DynamoDB's rules
// (dynalite) on 31 December 2026, which accepted the same requests and gave the same
// answers.

export function fakeDynamo({ name = 'cases-table', perPage = 1000 } = {}) {
  const rows = new Map();                       // "AM\u0000id" -> item
  const asked = [];                             // every request, in order
  let fault = null;                             // (request) => an answer to give instead, or null
  const no = (status, type, message = '') => ({ status, body: { __type: `com.amazonaws.dynamodb.v20120810#${type}`, message } });
  const bad = (message) => no(400, 'ValidationException', message);
  const S = (v) => v && typeof v === 'object' && Object.keys(v).join() === 'S' && typeof v.S === 'string' && v.S.length > 0;
  const N = (v) => v && typeof v === 'object' && Object.keys(v).join() === 'N' && typeof v.N === 'string' && Number.isFinite(Number(v.N));

  function run(action, q) {
    if (q.TableName !== name) return no(400, 'ResourceNotFoundException');
    const names = q.ExpressionAttributeNames || {}, values = q.ExpressionAttributeValues || {};
    const text = [q.KeyConditionExpression, q.ProjectionExpression, q.ConditionExpression].filter(Boolean).join(' ');
    for (const k of [...Object.keys(names), ...Object.keys(values)]) {
      if (!text.split(/[^#:\w]+/).includes(k)) return bad(`defined and not used: ${k}`);
    }
    for (const k of text.match(/[#:]\w+/g) || []) if (!(k in names) && !(k in values)) return bad(`used and not defined: ${k}`);
    const plain = (s) => s.replace(/#\w+/g, (k) => names[k]);

    if (action === 'PutItem') {
      const item = q.Item || {};
      if (Object.keys(item).sort().join() !== 'entry,id,updated,who' || !S(item.who) || !S(item.id) || !S(item.entry) || !N(item.updated)) return bad('item');
      if (plain(q.ConditionExpression || '') !== 'attribute_not_exists(id) OR updated < :updated' || !N(values[':updated'])) return bad('condition');
      const key = `${item.who.S}\u0000${item.id.S}`, have = rows.get(key);
      if (have && !(Number(have.updated.N) < Number(values[':updated'].N))) return no(400, 'ConditionalCheckFailedException', 'The conditional request failed');
      rows.set(key, item);
      return { status: 200, body: {} };
    }
    if (action === 'Query') {
      if (plain(q.KeyConditionExpression || '') !== 'who = :who' || !S(values[':who'])) return bad('key condition');
      if (q.ConsistentRead !== true) return bad('it should ask for what is saved now, not a moment ago');
      const from = q.ExclusiveStartKey;
      if (from && (Object.keys(from).sort().join() !== 'id,who' || !S(from.id) || !S(from.who) || from.who.S !== values[':who'].S)) return bad('start key');
      const mine = [...rows.values()].filter((r) => r.who.S === values[':who'].S && (!from || r.id.S > from.id.S)).sort((a, b) => (a.id.S < b.id.S ? -1 : 1));
      const page = mine.slice(0, perPage), last = page[page.length - 1];
      const keep = plain(q.ProjectionExpression).split(/,\s*/);
      return { status: 200, body: {
        Items: page.map((r) => Object.fromEntries(keep.map((k) => [k, r[k]]))), Count: page.length, ScannedCount: page.length,
        ...(mine.length > perPage ? { LastEvaluatedKey: { who: last.who, id: last.id } } : {})
      } };
    }
    return no(400, 'UnknownOperationException');
  }

  return {
    rows, asked, name,
    set fault(f) { fault = f; },
    entry: (who, id) => { const r = rows.get(`${who}\u0000${id}`); return r ? JSON.parse(r.entry.S) : undefined; },
    text: (who, id) => { const r = rows.get(`${who}\u0000${id}`); return r ? r.entry.S : undefined; },
    ids: (who) => [...rows.values()].filter((r) => r.who.S === who).map((r) => r.id.S).sort(),
    /* what globalThis.fetch does for this address */
    answer(url, o = {}) {
      const h = Object.fromEntries(Object.entries(o.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
      const action = String(h['x-amz-target'] || '').replace(/^DynamoDB_20120810\./, '');
      const request = { url: String(url), method: o.method, action, headers: h, q: JSON.parse(o.body) };
      asked.push(request);
      let r = fault && fault(request);
      if (!r) {
        r = request.method !== 'POST' || h['content-type'] !== 'application/x-amz-json-1.0' ? bad('not how DynamoDB is asked')
          : !/^AWS4-HMAC-SHA256 Credential=[A-Z0-9]+\/\d{8}\/eu-west-2\/dynamodb\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date;x-amz-security-token;x-amz-target, Signature=[0-9a-f]{64}$/.test(h.authorization || '')
            ? no(400, 'IncompleteSignatureException') : run(action, request.q);
      }
      return { ok: r.status === 200, status: r.status, json: async () => r.body, text: async () => JSON.stringify(r.body) };
    }
  };
}
