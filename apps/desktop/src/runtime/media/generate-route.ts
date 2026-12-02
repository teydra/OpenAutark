// B-058 G11/G12: which route makes a generation – the function model (generate.ts), else the free fallback of
// its kind: an image on the person's ChatGPT plan (codex-image.ts), speech in the local voice
// (generate-local.ts). Music, sound effects and video have no free route (nothing runs on this PC, no plan
// makes them), so their "not set up" error names the key that turns them on. The use's value can name the free
// route itself ("local" for speech, "codex" for images – a choice in Settings › Models): then it goes first, whatever
// else is connected. A route that fails before
// anything was made or charged (account, key, URL or model unusable – generate-http.ts mayFallBack) hands the
// request to the fallback; one that may have been charged never does (no blind retry).
// Einfach-Runde 29.11.2026: the route and its fallback are the two ways of flow/ways.ts tryWays (movesOn = mayFallBack and
// not stopped); each route keeps its own deadline inside runRoute.
// 30.11.2026: while paid use is off a paid model is no route (generate.ts) and the free ones stand in for it.
// Owns: the route choice, the fallback rule and the run of a route. Never: stores files or books usage.

import type { RuntimeServices } from '../contracts.ts';
import type { Account } from '../../shared/model/providers.ts';
import { FREE_ROUTE_CHOICE, routeValue, type ModelUse } from '../../shared/model/models-uses.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { codexImage, codexImageAccount } from './codex-image.ts';
import { DEADLINE_MS, generateMedia, mayFallBack, notSetUp, resolveTarget, USE_OF, type GenerateOptions, type GenerateServices, type MediaTarget } from './generate.ts';
import { localVoiceReady, speakLocally } from './generate-local.ts';
import { missOf, NoWay, tryWays, type Way } from '../flow/ways.ts';
import type { Generated, GenerationKind, GenerationRequest } from './providers/types.ts';

export type RouteServices = GenerateServices & Pick<RuntimeServices, 'engines' | 'paths' | 'log' | 'stt'>;

export type Route =
  | { via: 'model'; target: MediaTarget }
  | { via: 'plan'; account: Account }
  | { via: 'local' };

export interface Routes {
  first?: Route;
  /** The free route a failed first one hands over to (unset: none, or it is the first). */
  fallback?: Route;
  /** No route: why (turned off, not set up …). */
  error?: WorkforceError;
  /** Why the first route is a fallback although a model was asked for (the chosen one is not available). */
  note?: string;
}

/** What a route made, with the model or source shown to the agent. */
export type Made = Generated & { via: Route['via']; model: string; voice?: string; language?: string };

/** The free route of `kind` on this PC, when there is one. */
function freeRoute(s: RouteServices, kind: GenerationKind): Route | undefined {
  if (kind === 'image') { const account = codexImageAccount(s); return account ? { via: 'plan', account } : undefined; }
  if (kind === 'speech' && localVoiceReady(s)) return { via: 'local' };
  return undefined;
}

/**
 * The routes of `kind` now (no network): the model first, the free route as its fallback (see the header). `use`: whose
 * value counts – the kind's own (media.speak: Speech, which follows Text to speech while "auto"); Settings' Text to speech
 * row passes 'tts'.
 */
export function routesFor(s: RouteServices, kind: GenerationKind, use: ModelUse = USE_OF[kind]): Routes {
  const named = (kind === 'speech' || kind === 'image') && routeValue(s.settings.get().routing, use) === FREE_ROUTE_CHOICE[kind] ? freeRoute(s, kind) : undefined;
  if (named) return { first: named };
  const { target, error, off } = resolveTarget(s, kind, use);
  if (off) return { error };
  const free = freeRoute(s, kind);
  if (target) return { first: { via: 'model', target }, ...(free ? { fallback: free } : {}) };
  if (!free && kind === 'speech' && (!error || error.message === notSetUp(kind).message)) {
    return { error: new WorkforceError('unavailable', 'Speech generation is not set up: the local voice cannot run on this PC; add a Gemini API key or an ElevenLabs key (Settings › Models).') };
  }
  if (!free) return { error: error ?? notSetUp(kind) };
  const chosenGone = error && mayFallBack(error) ? error.message : undefined;
  return { first: free, ...(chosenGone ? { note: chosenGone } : {}) };
}

const SOURCE: Record<'plan' | 'local', string> = { plan: 'the ChatGPT plan', local: 'the local voice' };

/** Runs one route. */
export async function runRoute(s: RouteServices, route: Route, request: GenerationRequest, options: GenerateOptions & { agentId?: string; onStatus?: (note: string) => void } = {}): Promise<Made> {
  if (route.via === 'model') {
    const made = await generateMedia(s, route.target, request, options);
    return { ...made, via: 'model', model: route.target.modelId, ...(request.voice ? { voice: request.voice } : {}), ...(request.language ? { language: request.language } : {}) };
  }
  if (route.via === 'plan') {
    const made = await codexImage(s, route.account, request, { signal: options.signal, timeoutMs: options.timeoutMs ?? DEADLINE_MS.image, agentId: options.agentId });
    return { ...made, via: 'plan' };
  }
  // The local voice's speaking deadline grows with the text (generate-local.ts localSpeakMs), unless a caller sets one.
  const made = await speakLocally(s, request, { signal: options.signal, timeoutMs: options.timeoutMs, onStatus: options.onStatus });
  return { ...made, via: 'local' };
}

/**
 * The first route, and the fallback when the first failed before anything was made or charged. `note` on
 * the result says why a fallback made it ("…; made with the ChatGPT plan instead").
 */
export async function generateRouted(s: RouteServices, routes: Routes, request: GenerationRequest, options: GenerateOptions & { agentId?: string; onStatus?: (note: string) => void } = {}): Promise<Made & { note?: string }> {
  if (!routes.first) throw routes.error ?? new WorkforceError('unavailable', 'This kind of media cannot be made here.');
  const first = routes.first;
  const fallback = routes.fallback;
  const ways: Way<Made>[] = [{ name: first.via, run: () => runRoute(s, first, request, options) }];
  if (fallback && fallback.via !== 'model') {
    ways.push({ name: fallback.via, run: () => { options.onStatus?.(`trying ${SOURCE[fallback.via]}`); return runRoute(s, fallback, request, options); } });
  }
  try {
    // Each route keeps its own deadline inside runRoute (generate.ts DEADLINE_MS, the plan's, the local voice's by text length).
    const { value, by, misses } = await tryWays(ways, { signal: options.signal, movesOn: (error) => mayFallBack(error) && !options.signal?.aborted });
    if (by === first.via) return routes.note && first.via !== 'model' ? { ...value, note: `${routes.note} Made with ${SOURCE[first.via]} instead.` } : value;
    return { ...value, note: `${(missOf(misses, first.via) as WorkforceError).message} Made with ${SOURCE[value.via as 'plan' | 'local']} instead.` };
  } catch (error) {
    throw error instanceof NoWay && error.cause !== undefined ? error.cause : error; // the last route's own error
  }
}
