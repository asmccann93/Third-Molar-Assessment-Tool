// aws/connect.mjs
//
//   node aws/connect.mjs <address of the server> <role GitHub uses>
//
// Both come from the Outputs tab in the AWS console after template.yaml has been set
// up, and neither is a secret. This writes them where they are needed:
//
//   aws/address.json      read by the two GitHub workflows
//   ai-notes/index.html   SERVER: where the page sends recordings and notes
//   audit/index.html      SERVER: where the page sends its cases
//   ai-notes/admin/model-check/index.html   the same, for its invented conversations
//   vercel.json           the security header of each, which stops it sending anything
//                         anywhere else
//
// site-check.js fails if they do not all agree.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const server = String(process.argv[2] || '').trim().replace(/\/+$/, '');
const role = String(process.argv[3] || '').trim();
if (!/^https:\/\/[a-z0-9]{10,64}\.lambda-url\.eu-west-2\.on\.aws$/.test(server)) {
  console.error('The first should look like https://abc123....lambda-url.eu-west-2.on.aws (London is eu-west-2).'); process.exit(1);
}
if (!/^arn:aws:iam::\d{12}:role\/[A-Za-z0-9+=,.@_/-]{1,512}$/.test(role)) {
  console.error('The second should look like arn:aws:iam::123456789012:role/oral-surgery-assess-GitHubRole-....'); process.exit(1);
}

const change = (file, pattern, to) => {
  const at = join(root, file), before = readFileSync(at, 'utf8');
  if ((before.match(new RegExp(pattern, 'g')) || []).length !== 1) { console.error(`${file}: did not find the one place to change.`); process.exit(1); }
  writeFileSync(at, before.replace(pattern, to));
  console.log(`${file}: done`);
};
writeFileSync(join(root, 'aws/address.json'), JSON.stringify({ server, role }, null, 2) + '\n');
console.log('aws/address.json: done');
for (const page of ['ai-notes/index.html', 'audit/index.html', 'ai-notes/admin/model-check/index.html']) change(page, /var SERVER = '[^']*';/, `var SERVER = '${server}';`);

// The policies are not all different (the audit's is the implant preview's), so each is
// found by the page it is for, and read back afterwards.
const file = join(root, 'vercel.json');
let text = readFileSync(file, 'utf8');
const policyOf = (all, source) => all.headers.find((h) => h.source === source).headers.find((h) => h.key === 'Content-Security-Policy').value;
for (const source of ['/ai-notes/:path*', '/audit/:path*', '/ai-notes/admin/model-check/:path*']) {
  const now = policyOf(JSON.parse(text), source);
  const next = now.replace(/connect-src [^;]*;/, `connect-src 'self' ${server};`);
  const at = text.indexOf(JSON.stringify(now), text.indexOf(JSON.stringify(source)));
  text = text.slice(0, at) + text.slice(at).replace(JSON.stringify(now), JSON.stringify(next));
  if (at < 0 || !next.includes(server) || policyOf(JSON.parse(text), source) !== next) { console.error(`vercel.json: could not change the policy for ${source}`); process.exit(1); }
}
writeFileSync(file, text);
console.log('vercel.json: done');
