// aws/_ticket.mjs
//
// A transcription job belongs to the person who sent the recording. Nothing is
// stored, so there is nowhere to write that down. The job's ticket says it
// instead: "<who>.<signature over the job and who>". Only this server can make
// one, and without one nobody can fetch or delete a job, even knowing its number.
//
//   fetching the transcript   the ticket must be the caller's own
//   deleting the job          any genuine ticket will do: deleting hands nobody
//                             anything, and it has to work after the sign-in has
//                             ended or someone else has signed in on a shared
//                             surgery computer, or the recording would sit at
//                             Speechmatics for a week
//
// Signed with a key made from the Speechmatics key, which this server already
// holds, so there is nothing more to set up.

import { createHmac, timingSafeEqual } from 'node:crypto';

const TICKET = /^([A-Za-z0-9_-]{1,16})\.([a-f0-9]{64})$/;

function signature(jobId, who) {
  const key = createHmac('sha256', String(process.env.SPEECHMATICS_API_KEY || '')).update('ai-notes job ticket v1').digest();
  return createHmac('sha256', key).update(`${jobId}.${who}`).digest();
}

export const mintTicket = (jobId, who) => `${who || '-'}.${signature(jobId, who || '-').toString('hex')}`;

/** Whose job this is ('-' for nobody in particular), or null if the ticket is not genuine. */
export function ticketOwner(jobId, ticket) {
  const m = TICKET.exec(String(ticket || ''));
  if (!m || !jobId || !process.env.SPEECHMATICS_API_KEY) return null;
  return timingSafeEqual(Buffer.from(m[2], 'hex'), signature(jobId, m[1])) ? m[1] : null;
}
