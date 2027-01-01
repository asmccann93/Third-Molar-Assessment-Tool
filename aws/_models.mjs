// aws/_models.mjs
//
// Which AI model writes the notes, what each one accepts, and the models an
// admin may try before the live one is changed.
//
// WHY THIS EXISTS. Claude models are retired, usually a year or so after they
// come out, and a request to a retired one simply fails. The Claude 5 models are
// not drop-ins either: they refuse "temperature", think before they answer, and
// count that thinking towards max_tokens. So what a model accepts is worked out
// here, from its id, in one place, and the rest of the code goes on describing a
// request the way it always has.
//
// Changing the live model is one line here, LIVE_MODEL, and a push. Do it only after
// /ai-notes/admin/model-check/ has been run on the new model and its drafts read. The
// server has to be allowed to use it as well: ServerRole in template.yaml lets it use any
// Claude model in London, by the model's own name.
//
// WHICH ONE. Claude Sonnet 4.6, in London alone, chosen by Aiden on 1 January 2027. Until
// then it was Claude Sonnet 4.5, in London or the EU, which AWS has marked as legacy and
// ends on 8 April 2027. Sonnet 4.6 takes the same request, word for word. Claude Sonnet
// 5.5 is newer, and AWS refused it to this account the same day ("not available for this
// account"): AWS's decision, and nothing that can be changed here.
//
// Sources, read 29 December 2026 and 1 January 2027:
//   docs.aws.amazon.com/bedrock/latest/userguide/model-lifecycle-legacy.html
//   docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-sonnet-4-6.html
//   docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-sonnet-5-5.html
//   docs.aws.amazon.com/bedrock/latest/userguide/claude-messages-adaptive-thinking.html
//   platform.claude.com/docs/en/models/sonnet-5-6/migration-guide
//   platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-sonnet-5-5

// effort: how hard a Claude 5 model thinks before it answers, 'low', 'medium' or 'high',
// or null for its own default. Earlier models take none.
export const LIVE_MODEL = { id: 'anthropic.claude-sonnet-4-6', effort: null };

const EFFORTS = new Set(['low', 'medium', 'high']);

/* The version in a Bedrock model id.
     eu.anthropic.claude-sonnet-4-5-20250929-v1:0 -> { major: 4, minor: 5 }
     eu.anthropic.claude-sonnet-4-6               -> { major: 4, minor: 6 }
     anthropic.claude-sonnet-5-5                  -> { major: 5, minor: 5 }
     anthropic.claude-opus-5                      -> { major: 5, minor: 0 }
     anthropic.claude-3-5-sonnet-20241022-v2:0    -> { major: 3, minor: 5 }
   The date in the older ids is eight digits, so it is never read as a minor
   version. Null when there is no version to read. */
export function versionOf(modelId) {
  const m = /claude-(?:[a-z]+-)?(\d{1,2})(?:-(\d{1,2}))?(?=-|:|$)/.exec(String(modelId || ''));
  return m ? { major: Number(m[1]), minor: m[2] === undefined ? 0 : Number(m[2]) } : null;
}

/* Claude 4.6 and earlier take a temperature. Everything since refuses one with
   a 400. An id this cannot read is treated as new: leaving the temperature out
   is accepted by every model, sending it is not. */
export function takesTemperature(modelId) {
  const v = versionOf(modelId);
  return !!v && (v.major < 4 || (v.major === 4 && v.minor <= 6));
}

/* "Claude Sonnet 5.5", for people. Falls back to the id. */
export function nameOf(modelId) {
  const v = versionOf(modelId);
  const m = /claude-(?:\d[\d-]*-)?(sonnet|opus|haiku|fable|mythos)/.exec(String(modelId || ''));
  if (!v || !m) return String(modelId || 'unknown model');
  return `Claude ${m[1][0].toUpperCase()}${m[1].slice(1)} ${v.major}${v.minor ? '.' + v.minor : ''}`;
}

/* Where a request to this id is worked on, for people. */
export function placeOf(modelId, region) {
  const id = String(modelId || '');
  if (id.startsWith('eu.')) return 'in Europe';
  if (/^anthropic\./.test(id)) return region === 'eu-west-2' ? 'in London' : `in ${region}`;
  return 'outside Europe';
}

/* The request, in the form this model accepts.
   -------------------------------------------
   The handlers write one kind of request: temperature 0, and max_tokens for
   the answer alone. A model that takes a temperature is sent exactly that,
   byte for byte as before this file existed.

   A newer one is sent:
   - no temperature (it is refused);
   - adaptive thinking, asked for by name. It is already the default on Sonnet
     5.5 and always on after it, but it is OFF by default on some models in
     between, and a draft that quietly stopped thinking is not something to
     find out from a note. The advice for a request with no tools, which is
     what these all are, is to leave thinking on and turn the effort down if it
     is too slow;
   - a bigger max_tokens. The same words are about 30% more tokens on the newer
     tokenizer, and the thinking counts towards the limit too. A draft cut off
     at the limit is thrown away whole, and tokens cost nothing until used. */
const TOKENIZER = 1.35;
export function fitRequest(payload, model) {
  if (takesTemperature(model.id)) return payload;
  const { temperature, ...rest } = payload; // eslint-disable-line no-unused-vars
  const room = payload.max_tokens >= 8000 ? 16000 : 6000;
  return {
    ...rest,
    max_tokens: Math.ceil(payload.max_tokens * TOKENIZER) + room,
    thinking: { type: 'adaptive' },
    ...(EFFORTS.has(model.effort) ? { output_config: { effort: model.effort } } : {})
  };
}

/* The live model: what every draft uses. A BEDROCK_MODEL_ID variable on the function,
   with BEDROCK_EFFORT, wins over the line above: a way to change it in the AWS console
   if GitHub ever cannot. */
export function liveModel(env = process.env) {
  const named = String(env.BEDROCK_MODEL_ID || '').trim();
  const effort = named ? String(env.BEDROCK_EFFORT || '').trim().toLowerCase() : LIVE_MODEL.effort;
  return { key: 'live', id: named || LIVE_MODEL.id, effort: EFFORTS.has(effort) ? effort : null };
}

/* Models an admin may run the test conversations on. Never chosen by anyone
   else, never used for a draft in the tool itself, and every one of them still
   has to pass checkResidency() before a request is signed. */
export const TRIALS = {
  'sonnet-5-5': { id: 'anthropic.claude-sonnet-5-5', effort: 'high' }
};

export function trialModel(key) {
  if (key === 'live') return liveModel();
  return Object.prototype.hasOwnProperty.call(TRIALS, key) ? { key, ...TRIALS[key] } : null;
}

/* What AWS meant, for a person who has never opened AWS.
   ------------------------------------------------------
   `words` is AWS's own message with anything secret already taken out. The
   order matters: the Marketplace and account messages are both 403s that also
   contain "not authorized" or "access". */
export function explainRefusal(status, words) {
  const w = String(words || '');
  if (/marked by provider as legacy|end of its life|reached end of life|no longer (?:available|supported)/i.test(w)) {
    return 'AWS has retired this model, or has closed it to your account because it had not been used for a while.';
  }
  if (/not available for this account/i.test(w)) {
    return 'AWS has not opened this model to your account. Its message says to contact AWS Sales.';
  }
  if (/marketplace/i.test(w)) {
    return 'Nobody in your AWS account has opened this model yet. Sign in to AWS as the account owner, open Amazon Bedrock in the London region, choose this model in the playground and send it one message. Then try again.';
  }
  if (/use case/i.test(w)) {
    return 'AWS wants its short form about how you use Claude filled in first. It is in Amazon Bedrock, under Model catalog.';
  }
  if (/not authorized to perform/i.test(w)) {
    return 'The AI Notes server is not allowed to use this model yet. Its set-up in AWS needs updating with the newest set-up file: CloudFormation, oral-surgery-assess, Update.';
  }
  if (/on-demand throughput|inference profile/i.test(w)) {
    return 'AWS does not offer this model in this way from this region.';
  }
  if (status === 429 || /too many (?:tokens|requests)|throttl/i.test(w)) {
    return 'AWS is limiting how fast your account can use this model. Wait a minute and try again.';
  }
  if (status === 404) return 'AWS does not recognise this model, or has retired it.';
  if (status >= 500) return 'AWS had a problem at its end. Try again in a few minutes.';
  return 'AWS refused the request.';
}

/* The same question on a real draft, where the reader has a patient in front
   of them. Only the refusals that will not go away by trying again. */
export function modelIsShut(status, words) {
  return (status === 403 || status === 404) &&
    /marked by provider as legacy|end of its life|reached end of life|no longer (?:available|supported)|not available for this account|marketplace|not authorized to perform/i.test(String(words || ''));
}
