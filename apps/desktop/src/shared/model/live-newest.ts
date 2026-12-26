// Which live voice models a connection can open, the newest first, so that a new one is used without a change here. The caller
// opens the first and takes the next name when that fails. This covers only the opening: a new version can open and then need
// other messages during the call (GPT-Live 1.2 takes new instructions by session.instructions.append, 1.1 took session.update),
// so each new version needs a test of what we send while it runs.
// The lists tell neither which connection serves a live model nor, dependably, the day it came out. So the names alone decide,
// by what both providers' pages said on 25.12.2026.
// Not for the ChatGPT plan: it has no list and opens a call for any name (CODEX_LIVE_MODEL stays fixed).
// Owns: that order. Never: asks a provider, or reads settings.

import { compareVersions, familyOf } from './family.ts';

/** Google's BidiGenerateContent or its Live Interactions API; OpenAI's v1/realtime or its v1/live/sessions. */
export type LiveConnection = 'google-bidi' | 'google-interactions' | 'openai-realtime' | 'openai-live';

/** What each connection serves, by plain name. A new name that fits counts as served until opening it fails. */
const SERVES: Record<LiveConnection, RegExp> = {
  'google-bidi': /^gemini-(?!.*duplex).*\b(live|native-audio)\b/,
  'google-interactions': /^gemini-live-/, // since gemini-live-1 and gemini-live-duplex-1
  'openai-realtime': /(^|[-_.:/])realtime([-_.]|$)/,
  'openai-live': /^gpt-live(-|$)/,
};
/** They stream too, but give no conversation. */
const NO_TALK = /transcribe|translate|whisper/;
/** Smaller, slower or other than the plain model of the same number. */
const KINDS = /\b(mini|nano|lite|thinking|duplex)\b/g;
/**
 * Both providers moved the number behind the word and started again: gemini-4-live, then gemini-live-1 (16.12.2026);
 * gpt-4o-realtime, then gpt-realtime and gpt-realtime-1.5. So a number in front is the older numbering, and so is
 * gemini-live-2.5-flash (2025), Gemini 2.5 in the new spelling. This assumes they stay with it: a later gemini-5-live would
 * stand behind gemini-live-1.
 */
const OLD_NUMBERING = /\d.*\b(live|realtime|native-audio)\b|^gemini-live-2\.5-flash\b/;
/** The snapshot in a name, which familyOf would count as version: -09-25, -002. A year and what follows it familyOf skips itself. */
const SNAPSHOT = /-(\d\d-\d\d|0\d+)(?!-?\d)/;

/** Lower case, without Google's "models/", and its "-12-2025" as "-2025-12", which sorts and which familyOf knows as a date. */
const plain = (model: string) => model.toLowerCase().replace(/^models\//, '').replace(/-(\d\d)-(\d{4})(?!-?\d)/, '-$2-$1');
const kind = (name: string) => (name.match(KINDS) ?? []).sort().join();
/** As good as `own` or better by its name: of its kind, and not of the older numbering while `own` is of the newer. */
const likeOwn = (name: string, own: string) => kind(name) === kind(own) && (!OLD_NUMBERING.test(name) || OLD_NUMBERING.test(own));
const version = (name: string) => familyOf(name.replace(SNAPSHOT, '')).version;

/**
 * The names of `listed` (one account's models) that `connection` can open, best first, each once and as first listed. Models
 * of the kind of `tested` come first (a plain one before a mini, a duplex one before the others; one of the older numbering
 * only when `tested` is one too), then the newest. `tested`, the model our code was tried with, is always among them: last
 * when the account does not list it.
 */
export function newestLive(listed: readonly string[], connection: LiveConnection, tested = ''): string[] {
  const own = plain(tested);
  const models = new Map<string, string>(); // plain name → as listed
  for (const model of listed) {
    const name = plain(model);
    if (!models.has(name) && SERVES[connection].test(name) && !NO_TALK.test(name)) models.set(name, model);
  }
  const names = [...models].sort(([a], [b]) => Number(likeOwn(b, own)) - Number(likeOwn(a, own))
    || Number(OLD_NUMBERING.test(a)) - Number(OLD_NUMBERING.test(b))
    || compareVersions(version(b), version(a))
    || Number(b === own) - Number(a === own)
    || a.length - b.length // the model before its preview or dated copy
    || b.localeCompare(a)) // the later date
    .map(([, model]) => model);
  return !tested || models.has(own) ? names : [...names, tested];
}
