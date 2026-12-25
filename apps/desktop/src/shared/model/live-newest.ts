// Which live voice models a connection can open, the newest first, so that a new one is used without a change here. A new
// version can still fail to open (GPT-Live 1.2 needed other code than 1.1): the caller then takes the next name.
// Google's list, as we read it, tells neither which connection serves a live model nor the day it came out; OpenAI's day is
// not kept (engines/http/base.ts listedModel). So the name decides, by what both providers' pages said on 25.12.2026;
// `released` wins once every model in question has it.
// Not for the ChatGPT plan: it has no list and opens a call for any name (CODEX_LIVE_MODEL stays fixed).
// Owns: that order. Never: asks a provider, or reads settings.

import { compareVersions, familyOf } from './family.ts';
import type { ModelInfo } from './providers.ts';

/** Google's BidiGenerateContent or its Live Interactions API; OpenAI's v1/realtime or its v1/live/sessions. */
export type LiveConnection = 'google-bidi' | 'google-interactions' | 'openai-realtime' | 'openai-live';

/** What each connection serves, by name. A new name that fits counts as served until opening it fails. */
const SERVES: Record<LiveConnection, RegExp> = {
  'google-bidi': /^gemini-(?!.*duplex).*\b(live|native-audio)\b/i,
  'google-interactions': /^gemini-live-/i, // gemini-live-1 and gemini-live-duplex-1, none before them
  'openai-realtime': /(^|[-_.:/])realtime([-_.]|$)/i,
  'openai-live': /^gpt-live(-|$)/i,
};
/** They stream too, but give no conversation. */
const NO_TALK = /transcribe|translate|whisper/i;
/** Smaller, slower or other than the plain model of the same number. */
const KIND = /\b(mini|nano|lite|thinking|duplex)\b/i;
/**
 * Both providers moved the number behind the word and started again: gemini-4-live, then gemini-live-1 (16.12.2026);
 * gpt-4o-realtime, then gpt-realtime and gpt-realtime-1.5. So a number in front is the older numbering. This assumes they
 * stay with it: a later gemini-5-live would stand behind gemini-live-1 until `released` tells its day.
 */
const OLD_NUMBERING = /\d.*\b(live|realtime|native-audio)\b/i;

/** Without Google's "models/", and its "-12-2025" as "-2025-12", which sorts and which familyOf knows as a date. */
const plain = (model: string) => model.replace(/^models\//i, '').replace(/-(\d\d)-(\d{4})$/, '-$2-$1');
const kind = (name: string) => KIND.exec(name)?.[0].toLowerCase();

/**
 * The models of `listed` (one account's list) that `connection` can open, best first and named as listed. Models of the
 * kind of `tested` come first (a plain one before a mini, a duplex one before the others), then the newest. `tested`, the
 * model our code was tried with, is always among them: last when the account does not list it.
 */
export function newestLive(listed: readonly Pick<ModelInfo, 'model' | 'released'>[], connection: LiveConnection, tested?: string): string[] {
  const own = plain(tested ?? '');
  const models = listed.map(({ model, released = '' }) => ({ model, released, name: plain(model) }))
    .filter(({ name }) => SERVES[connection].test(name) && !NO_TALK.test(name));
  const dated = models.every(({ released }) => released);
  models.sort((a, b) => Number(kind(b.name) === kind(own)) - Number(kind(a.name) === kind(own))
    || (dated ? b.released.localeCompare(a.released) : 0)
    || Number(OLD_NUMBERING.test(a.name)) - Number(OLD_NUMBERING.test(b.name))
    || compareVersions(familyOf(b.name).version, familyOf(a.name).version)
    || Number(b.name === own) - Number(a.name === own)
    || a.name.length - b.name.length // the model before its preview or dated copy
    || b.name.localeCompare(a.name)); // the later date
  const names = models.map(({ model }) => model);
  return !tested || models.some(({ name }) => name === own) ? names : [...names, tested];
}
