// aws/_logging.mjs
//
// Is AWS keeping a copy of what AI Notes sends it?
//
// Amazon Bedrock keeps nothing itself with the model in use. But the AWS account has
// a setting, "model invocation logging", that copies every request and reply into
// the account's own storage. It is off unless someone turns it on. The DPIA (risk
// R11) asked for it to be checked by hand once; this checks it as the tool is used.
//
//   'off'       no copies
//   'on'        copies would be kept: extract.mjs refuses to send anything
//   'unknown'   AWS did not say. Drafting carries on, because the setting cannot
//               change by itself and a clinician may be waiting; the daily check
//               reports it
//
// "off" is remembered for ten minutes. "on" is not remembered at all, so drafting
// starts again as soon as the setting is put right.

import { ask } from './_ask.mjs';
import { signRequest } from './_sign.mjs';

const REMEMBER_MS = 10 * 60 * 1000;
let offUntil = 0;

export async function copiesKept() {
  if (Date.now() < offUntil) return 'off';
  const creds = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    sessionToken: process.env.AWS_SESSION_TOKEN || null
  };
  if (!creds.accessKeyId || !creds.secretAccessKey) return 'unknown';
  const region = process.env.AWS_REGION || 'eu-west-2';
  const host = `bedrock.${region}.amazonaws.com`;
  const path = '/logging/modelinvocations';
  try {
    const headers = await signRequest({
      method: 'GET', host, path, body: '', region, service: 'bedrock', creds, extraHeaders: { accept: 'application/json' }
    });
    const r = await ask(`https://${host}${path}`, { method: 'GET', headers, signal: AbortSignal.timeout(4000) });
    if (!r.ok) {
      console.warn(`server: could not ask AWS whether it keeps copies (${r.status})`);
      return 'unknown';
    }
    const said = await r.json();
    const setting = (said && said.loggingConfig) || {};
    const somewhere = (setting.cloudWatchConfig && setting.cloudWatchConfig.logGroupName) || (setting.s3Config && setting.s3Config.bucketName);
    // Set up, but told to leave the words out: no copy of a transcript is kept.
    if (somewhere && setting.textDataDeliveryEnabled !== false) return 'on';
  } catch (err) {
    console.warn('server: could not ask AWS whether it keeps copies:', err && err.message);
    return 'unknown';
  }
  offUntil = Date.now() + REMEMBER_MS;
  return 'off';
}

// For the tests.
export function _forgetLogging() { offUntil = 0; }
