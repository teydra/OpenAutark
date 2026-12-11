// B-058 G11/G12: which route makes a generation – the function model (generate.ts), and the free ones of its kind: the
// plan logins that make an image themselves (models/functions.ts IMAGE_LOGINS), speech in the local voice
// (generate-local.ts). Music, sound effects and video have no free route (nothing runs on this PC, no plan
// makes them), so their "not set up" error names the key that turns them on. The use's value can name a free
// route itself ("local" for speech, a login's provider id for images – a choice in Settings › Models): then it goes
// first, whatever else is connected. Else the function model goes first and the free ones stand behind it – except
// that a pay-per-use model nobody chose waits behind a plan login (included before billed; a failure says how to take
// the key's model). A model that fails before
// anything was made or charged (account, key, URL or model unusable – generate-http.ts mayFallBack) hands the
// request on; one that may have been charged never does (no blind retry), and a model is never the fallback of a free
// route (the price is asked for the first route only). A login that fails hands on to the next one.
// Einfach-Runde 29.11.2026: the routes are the ways of flow/ways.ts tryWays; each route keeps its own deadline inside
// runRoute.
// 30.11.2026: while paid use is off a paid model is no route (generate.ts) and the free ones stand in for it.
// Owns: the route choice, the fallback rule and the run of a route. Never: stores files or books usage.

import type { RuntimeServices } from '../contracts.ts';
import type { Account } from '../../shared/model/providers.ts';
import { routeValue, USE_LOCAL, type ModelUse } from '../../shared/model/models-uses.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { IMAGE_LOGINS, loginsFor, type ImageLogin } from '../models/functions.ts';
import { DEADLINE_MS, generateMedia, mayFallBack, notSetUp, resolveTarget, USE_OF, type GenerateOptions, type GenerateServices, type MediaTarget } from './generate.ts';
import { localVoiceReady, speakLocally } from './generate-local.ts';
import { missOf, NoWay, tryWays, type Way } from '../flow/ways.ts';
import type { Generated, GenerationKind, GenerationRequest } from './providers/types.ts';

export type RouteServices = GenerateServices & Pick<RuntimeServices, 'engines' | 'paths' | 'log' | 'stt'>;

export type Route =
  | { via: 'model'; target: MediaTarget }
  | { via: 'plan'; login: ImageLogin; account: Account }
  | { via: 'local' };

export interface Routes {
  first?: Route;
  /** The free routes a failed one hands over to, in order (unset: none). */
  fallbacks?: Route[];
  /** No route: why (turned off, not set up …). */
  error?: WorkforceError;
  /** Why the first route is a free one although a model was asked for (the chosen one is not available). */
  note?: string;
  /** Said after the error when the free routes fail and a billed model was held back: how the person takes it. */
  wayOut?: string;
}

/** What a route made, with the model or source shown to the agent. */
export type Made = Generated & { via: Route['via']; model: string; voice?: string; language?: string };

/** The free routes of `kind` now, in their order; `named`: Settings chose the first of them. */
function freeRoutes(s: RouteServices, kind: GenerationKind, use: ModelUse): { routes: Route[]; named: boolean } {
  if (kind === 'image') {
    const { picks, named } = loginsFor(s, IMAGE_LOGINS, use);
    return { routes: picks.map(({ login, account }) => ({ via: 'plan', login, account })), named };
  }
  if (kind === 'speech' && localVoiceReady(s)) return { routes: [{ via: 'local' }], named: routeValue(s.settings.get().routing, use) === USE_LOCAL };
  return { routes: [], named: false };
}

const inOrder = ([first, ...rest]: Route[], note?: string): Routes => ({ first, ...(rest.length ? { fallbacks: rest } : {}), ...(note ? { note } : {}) });

/**
 * The routes of `kind` now (no network), see the header. `use`: whose value counts – the kind's own (media.speak: Speech,
 * which follows Text to speech while "auto"); Settings' Text to speech row passes 'tts'.
 */
export function routesFor(s: RouteServices, kind: GenerationKind, use: ModelUse = USE_OF[kind]): Routes {
  const { routes: free, named } = freeRoutes(s, kind, use);
  if (named) return inOrder(free);
  const { target, error, off } = resolveTarget(s, kind, use);
  if (off) return { error };
  if (target) {
    const included = kind === 'image' && target.paid && !target.chosen && free.length > 0;
    if (included) return { ...inOrder(free), wayOut: `To use your key instead, choose ${target.model} for Images in Settings › Models.` };
    return inOrder([{ via: 'model', target }, ...free]);
  }
  if (!free.length && kind === 'speech' && (!error || error.message === notSetUp(kind).message)) {
    return { error: new WorkforceError('unavailable', 'Speech generation is not set up: the local voice cannot run on this PC; add a Gemini API key or an ElevenLabs key (Settings › Models).') };
  }
  if (!free.length) return { error: error ?? notSetUp(kind) };
  return inOrder(free, error && mayFallBack(error) ? error.message : undefined);
}

const wayName = (route: Route): string => (route.via === 'plan' ? route.login.value : route.via);
/** The route in a few words for the runtime log (3.4.73): never a prompt, a file name or an account. */
function routeLine(route: Route): string {
  if (route.via === 'plan') return `image via ${route.login.value}`;
  if (route.via === 'local') return 'speech via local';
  return `${route.target.kind} via ${route.target.account.provider}:${route.target.model}`;
}
const sourceOf = (route: Route): string => (route.via === 'plan' ? route.login.source : route.via === 'local' ? 'the local voice' : route.target.modelId);

/** Runs one route. */
export async function runRoute(s: RouteServices, route: Route, request: GenerationRequest, options: GenerateOptions & { agentId?: string; onStatus?: (note: string) => void } = {}): Promise<Made> {
  if (route.via === 'model') {
    const made = await generateMedia(s, route.target, request, options);
    return { ...made, via: 'model', model: route.target.modelId, ...(request.voice ? { voice: request.voice } : {}), ...(request.language ? { language: request.language } : {}) };
  }
  if (route.via === 'plan') {
    const made = await route.login.run(s, route.account, request, { signal: options.signal, timeoutMs: options.timeoutMs ?? DEADLINE_MS.image, agentId: options.agentId });
    return { ...made, via: 'plan' };
  }
  // The local voice's speaking deadline grows with the text (generate-local.ts localSpeakMs), unless a caller sets one.
  const made = await speakLocally(s, request, { signal: options.signal, timeoutMs: options.timeoutMs, onStatus: options.onStatus });
  return { ...made, via: 'local' };
}

/**
 * The first route, then its fallbacks while one fails before anything was made or charged. `note` on the result says why
 * a fallback made it ("…; made with the ChatGPT plan instead").
 */
export async function generateRouted(s: RouteServices, routes: Routes, request: GenerationRequest, options: GenerateOptions & { agentId?: string; onStatus?: (note: string) => void } = {}): Promise<Made & { note?: string }> {
  if (!routes.first) throw routes.error ?? new WorkforceError('unavailable', 'This kind of media cannot be made here.');
  const first = routes.first;
  const all = [first, ...(routes.fallbacks ?? [])];
  const ways: Way<Made>[] = all.map((route, index) => ({
    name: wayName(route),
    run: async () => {
      if (index) options.onStatus?.(`trying ${sourceOf(route)}`);
      try {
        const made = await runRoute(s, route, request, options);
        s.log?.info?.(routeLine(route)); // which login or model made it
        return made;
      } catch (error) {
        const code = error instanceof WorkforceError ? error.code : 'internal'; // the code only, never the provider's text
        s.log?.info?.(`${routeLine(route)} failed (${code})`, { code });
        throw error;
      }
    },
  }));
  try {
    // Each route keeps its own deadline inside runRoute (generate.ts DEADLINE_MS, a login's, the local voice's by text length).
    const { value, by, misses } = await tryWays(ways, { signal: options.signal, movesOn: (error, way) => !options.signal?.aborted && (way !== 'model' || mayFallBack(error)) });
    if (by === wayName(first)) return routes.note && first.via !== 'model' ? { ...value, note: `${routes.note} Made with ${sourceOf(first)} instead.` } : value;
    const winner = all.find((route) => wayName(route) === by)!;
    return { ...value, note: `${(missOf(misses, wayName(first)) as Error).message} Made with ${sourceOf(winner)} instead.` };
  } catch (error) {
    const last = error instanceof NoWay && error.cause !== undefined ? error.cause : error; // the last route's own error
    if (!routes.wayOut || options.signal?.aborted || !(last instanceof WorkforceError)) throw last;
    throw new WorkforceError(last.code, `${last.message} ${routes.wayOut}`, { retryAfterMs: last.retryAfterMs, details: last.details, cause: last });
  }
}
