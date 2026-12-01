// What a run of the Codex live check may call itself, and what of a failure it may print where everyone reads it.
// Owns: the two tool envelopes a verdict needs, and the sanitised form of errors and per-turn facts for a runner's
// public log. Never: runs the CLI or decides a single assertion.

import assert from 'node:assert/strict';

export const ENVELOPES = ['code mode', 'direct'];
export const PASSED = 'managed path holds';

export const missingEnvelopes = (lifecycles) => ENVELOPES.filter((envelope) => !lifecycles?.[envelope]);

/** The result of a run whose assertions all held: evidence only with a whole session life in each envelope. */
export function verdict(lifecycles) {
  const missing = missingEnvelopes(lifecycles);
  return missing.length ? `partial, not evidence: no ${missing.join(' and no ')} lifecycle` : PASSED;
}

const word = (value) => (/^[\w.-]{1,60}$/.test(String(value ?? '')) ? String(value) : undefined);

/**
 * An error as one line. Our own assertion messages are written to carry names and states only (first line, so Node's
 * value diffs stay out). Any other error's text may quote a request or a response: in public it is its kind and code.
 */
export function errorClass(error, open = false) {
  if (error instanceof assert.AssertionError) return 'assertion: ' + String(error.message).split('\n')[0].slice(0, 500);
  if (error?.code === 'ENOENT') return 'spawn-not-found';
  if (error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'timeout';
  const kind = error?.name === 'RpcError' ? 'rpc' : 'other';
  const named = [word(error?.name), word(error?.code)].filter(Boolean).join(' ');
  return `${kind}: ${open ? String(error?.message ?? error).slice(0, 200) : named || 'unnamed'}`;
}

/** A turn's facts without any text taken from a request or an answer: names, flags, and how each native call ended. */
export function publicFacts(facts) {
  if (!facts) return facts;
  const { outputHead, nativeMentions, nativeAnswers, probe, identities, declared, ...rest } = facts;
  const names = (list) => (list ?? []).map((name) => word(name) ?? '<other>');
  const ended = ([name, answer]) => [name, answer === null ? 'unanswered' : /^(unsupported call|aborted$)/i.test(answer) ? 'refused' : 'other answer'];
  return { ...rest, identities: names(identities), declared: names(declared),
    nativeMentions: (nativeMentions ?? []).map(({ name }) => ({ name })),
    nativeAnswers: nativeAnswers && Object.fromEntries(Object.entries(nativeAnswers).map(ended)),
    probe: probe && { listed: names(probe.listed), asked: names(probe.asked) } };
}

export const publicTurns = (turns) => Object.fromEntries(Object.entries(turns).map(([key, facts]) => [key, publicFacts(facts)]));
