// The one list of voices an agent can have (3.4.24 faces & voices, PR B): id, provider, label and a low/high tag. Every voice here
// speaks on EVERY route of its provider that a company uses – OpenAI: Live (gpt-live; codex-live speaks ChatGPT's voice of the same
// tone, live-voices.ts), the Realtime API socket and the
// speech model of media.speak; Google: Gemini Live and Gemini speech. A voice that only some of these know (ChatGPT's "cove" speaks only
// in Live on a plan, "fable", "nova" and "onyx" only in speech) is not offered, so what an agent picks sounds the same in a call and in a speech file;
// an agent that has one keeps it on the routes that know it (routeVoice).
// The agent's voice is plain: Agent.voice.name = an id of this list (no provider prefix). When a call runs on the other provider than the
// voice's own, voiceOn gives the voice of the same tone there – the same name always the same one – so the agent still sounds like itself.
// Every route asks speakAs which voice to open with – the one rule "its own name, else the same tone, else its default" lives only here.
// Owns: the list, the company's providers and what is offered. Never: opens a session, reads a key or plays a sound.

import type { VoiceEngineId } from './call-live.ts';

/** The two providers whose voices a call speaks with. */
export type VoiceProvider = 'openai' | 'google';

export interface CatalogVoice {
  /** The name on the wire and in Agent.voice.name. */
  id: string;
  provider: VoiceProvider;
  label: string;
  /** Pitch as the provider describes the voice – so two neighbours can be told apart by it. */
  tone: 'low' | 'high';
}

const voice = (provider: VoiceProvider, id: string, tone: CatalogVoice['tone'], label = id[0].toUpperCase() + id.slice(1)): CatalogVoice => ({ id, provider, label, tone });

export const VOICE_CATALOG: readonly CatalogVoice[] = [
  voice('openai', 'cedar', 'low'), voice('openai', 'ash', 'low'), voice('openai', 'echo', 'low'), voice('openai', 'ballad', 'low'), voice('openai', 'verse', 'low'),
  voice('openai', 'marin', 'high'), voice('openai', 'coral', 'high'), voice('openai', 'sage', 'high'), voice('openai', 'shimmer', 'high'), voice('openai', 'alloy', 'high'),
  voice('google', 'Charon', 'low'), voice('google', 'Fenrir', 'low'), voice('google', 'Orus', 'low'), voice('google', 'Puck', 'low'),
  voice('google', 'Kore', 'high'), voice('google', 'Aoede', 'high'), voice('google', 'Leda', 'high'), voice('google', 'Zephyr', 'high'),
];

/** The ChatGPT voice the ChatGPT-plan route speaks for each Live voice: the same tone (low: male voices, high: female). Two names can share one. */
export const CHATGPT_VOICES: Readonly<Record<string, string>> = {
  cove: 'cove', cedar: 'spruce', ash: 'arbor', echo: 'ember', ballad: 'breeze', verse: 'cove',
  marin: 'vale', coral: 'juniper', sage: 'sol', shimmer: 'maple', alloy: 'vale',
};

/** The voice only Live on a ChatGPT plan knows, and its default (on an API key: runtime/calls/voice/live-voices.ts). */
export const LIVE_ONLY_VOICES: readonly string[] = ['cove'];
/** On an API key, Live's voice that is Cove on the plan (CHATGPT_VOICES): an agent with Cove or with no voice keeps its tone when its call moves there. */
const COVE_ON_A_KEY = 'verse';
/** The three only OpenAI's speech model knows besides the catalog's (older settings keep them). */
export const SPEECH_ONLY_VOICES: readonly string[] = ['fable', 'nova', 'onyx'];
/** The 30 prebuilt voices of Gemini's speech model (speech-generation#voices), the catalog's among them. */
export const GEMINI_SPEECH_VOICES: readonly string[] = ['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir', 'Leda', 'Orus', 'Aoede', 'Callirrhoe', 'Autonoe', 'Enceladus', 'Iapetus', 'Umbriel', 'Algieba', 'Despina',
  'Erinome', 'Algenib', 'Rasalgethi', 'Laomedeia', 'Achernar', 'Alnilam', 'Schedar', 'Gacrux', 'Pulcherrima', 'Achird', 'Zubenelgenubi', 'Vindemiatrix', 'Sadachbia',
  'Sadaltager', 'Sulafat'];

/** The ids of one provider, in catalog order. */
export function voiceIds(provider: VoiceProvider): string[] {
  return VOICE_CATALOG.filter((entry) => entry.provider === provider).map((entry) => entry.id);
}

/** The catalog entry for a name (any provider, any case). */
export function catalogVoice(name: string | undefined): CatalogVoice | undefined {
  const known = name?.trim().toLowerCase();
  return known ? VOICE_CATALOG.find((entry) => entry.id.toLowerCase() === known) : undefined;
}

/** The catalog provider an account's calls speak with, if any: a ChatGPT login, an OpenAI key or compatible server, a Gemini key. */
export function voiceProviderOf(account: { provider: string; enabled?: boolean }): VoiceProvider | undefined {
  if (account.enabled === false) return undefined;
  if (account.provider === 'openai' || account.provider === 'compatible' || account.provider === 'codex') return 'openai';
  return account.provider === 'google' ? 'google' : undefined;
}

/** The providers of the company's call routes now, in the catalog's order; with none connected yet, OpenAI's (the plan voice and the key most companies start with). */
export function companyVoiceProviders(accounts: ReadonlyArray<{ provider: string; enabled?: boolean }>): VoiceProvider[] {
  const found = new Set(accounts.map(voiceProviderOf));
  const providers = (['openai', 'google'] as const).filter((provider) => found.has(provider));
  return providers.length ? providers : ['openai'];
}

/** The provider calls speak with now: the chosen call voice's, with none chosen the first route's; undefined while the company has no voice at all. */
export function callVoiceProvider(engine: VoiceEngineId | undefined, accounts: ReadonlyArray<{ provider: string; enabled?: boolean }>): VoiceProvider | undefined {
  if (engine) return engine === 'gemini-live' ? 'google' : 'openai';
  return accounts.some((account) => voiceProviderOf(account)) ? companyVoiceProviders(accounts)[0] : undefined;
}

/** The voices offered to the company: those of its providers' routes. */
export function offeredVoices(accounts: ReadonlyArray<{ provider: string; enabled?: boolean }>): CatalogVoice[] {
  const providers = companyVoiceProviders(accounts);
  return VOICE_CATALOG.filter((entry) => providers.includes(entry.provider));
}

/**
 * The voice for an agent that has none (agents.update voice "auto"): one the fewest teammates have, of the tone the team has
 * less of, by chance among those – so two voices side by side are told apart blind, and no two companies sound the same.
 * `tone`: the agent's name clearly reads as a man's (low) or a woman's (high) – then only that tone (Konrad 10.12.2026: a
 * gendered name sets the presentation, the voice included).
 */
export function freeVoice(offered: readonly CatalogVoice[], teamVoices: ReadonlyArray<string | undefined>, random: () => number = Math.random, tone?: CatalogVoice['tone']): CatalogVoice | undefined {
  if (tone && offered.some((entry) => entry.tone === tone)) offered = offered.filter((entry) => entry.tone === tone);
  const holders = (entry: CatalogVoice) => teamVoices.filter((name) => voiceOn(entry.provider, name) === entry.id).length;
  const ofTone = (tone: CatalogVoice['tone']) => teamVoices.filter((name) => catalogVoice(name)?.tone === tone).length;
  const rank = (entry: CatalogVoice) => holders(entry) * 1000 + ofTone(entry.tone);
  const best = Math.min(...offered.map(rank));
  const free = offered.filter((entry) => rank(entry) === best);
  return free[Math.floor(random() * free.length)];
}

/**
 * The voice `name` has on `provider`: itself when it is one of that provider's, else the voice of the same tone there – the
 * n-th low voice of one list is the n-th low voice of the other (wrapping), so neighbours of one team stay apart while the
 * provider has enough. A name the catalog does not know (an older setting, a speaker number): undefined – the caller's default.
 */
export function voiceOn(provider: VoiceProvider, name: string | undefined): string | undefined {
  const own = catalogVoice(name);
  if (!own) return undefined;
  if (own.provider === provider) return own.id;
  const there = VOICE_CATALOG.filter((entry) => entry.provider === provider && entry.tone === own.tone);
  const here = VOICE_CATALOG.filter((entry) => entry.provider === own.provider && entry.tone === own.tone);
  return there[here.findIndex((entry) => entry.id === own.id) % there.length]?.id;
}

/** A name outside the catalog that some route of `provider` speaks all the same, as that route writes it, and where it is heard. */
export function routeVoice(provider: VoiceProvider, name: string | undefined): { id: string; only: 'live' | 'speech' } | undefined {
  const known = name?.trim().toLowerCase();
  if (!known || catalogVoice(known)) return undefined;
  const among = (ids: readonly string[]) => ids.find((id) => id.toLowerCase() === known);
  const live = provider === 'openai' ? among(LIVE_ONLY_VOICES) : undefined;
  if (live) return { id: live, only: 'live' };
  const speech = among(provider === 'openai' ? SPEECH_ONLY_VOICES : GEMINI_SPEECH_VOICES);
  return speech ? { id: speech, only: 'speech' } : undefined;
}

/**
 * The voice a route speaks an agent's voice `name` with – the one rule every route (Live, the Realtime socket, Gemini Live, speech files)
 * shares: a name the route knows beyond the catalog (`extra`: "cove" in Live, "fable" in speech – compared without case, answered as
 * written there), else `voiceOn(provider, name)` (the provider's own voice, or the one of its tone), else the route's `fallback`
 * – for an empty name too. Without a fallback an unknown name answers undefined, so the caller picks its own.
 */
export function speakAs(provider: VoiceProvider, name: string | undefined, route: { extra?: readonly string[]; fallback: string }): string;
export function speakAs(provider: VoiceProvider, name: string | undefined, route?: { extra?: readonly string[]; fallback?: undefined }): string | undefined;
export function speakAs(provider: VoiceProvider, name: string | undefined, route: { extra?: readonly string[]; fallback?: string } = {}): string | undefined {
  const known = name?.trim().toLowerCase();
  if (!known) return route.fallback;
  return route.extra?.find((entry) => entry.toLowerCase() === known) ?? voiceOn(provider, name) ?? route.fallback;
}

/** The voice Live knows for the agent's voice name: itself, the voice of its tone when it is another provider's, else the default – on the ChatGPT-plan route (`codex`) ChatGPT's voice of that tone, on an API key only voices OpenAI's API knows. */
export function liveVoice(name: string | undefined, dialect: 'codex' | 'public' = 'public'): string {
  const voice = speakAs('openai', name, { extra: LIVE_ONLY_VOICES, fallback: LIVE_ONLY_VOICES[0] });
  if (dialect === 'codex') return CHATGPT_VOICES[voice] ?? LIVE_ONLY_VOICES[0];
  return LIVE_ONLY_VOICES.includes(voice) ? COVE_ON_A_KEY : voice;
}
