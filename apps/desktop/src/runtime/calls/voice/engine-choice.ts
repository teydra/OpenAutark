// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): which voice engines can run for a call now. The person's
// one choice (settings.voice.engine – no Auto since 17.12.2026, voice-choice.ts) goes first when it can run. The rest, in order:
// (1) codex-live on a ChatGPT plan login, not at its limit, while fewer than PLAN_LIVE_PER_LOGIN calls run on that login;
// (2) the paid engines – gpt-live on an OpenAI key, then gpt-realtime or gemini-live as the Voice use routes (realtime/setup.ts
// realtimeChoice) – only while settings.voice.realtime is 'auto' and the cost lock (accounts/paid-lock.ts) lets that account
// bill; (3) none: no voice, one line to connect an account. A failing engine falls to the next one that can run – never to a
// paid engine the cost lock refuses – with one caption line (fallbackLine).
// Owns: that order and the offer labels. Never: opens a session, reads a key or a token.

import type { VoiceEngineId, VoiceEngineOffer, VoiceTransport } from '../../../shared/model/call-live.ts';
import { MAX_MOUTHS, PLAN_LIVE_PER_LOGIN } from '../../../shared/model/call-live.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { VOICE_DEFAULTS } from '../../../shared/model/models-uses.ts';
import { accountUsable } from '../../../shared/model/plan-roles.ts';
import { VOICE_NAME } from '../../../shared/model/voice-line.ts';
import { programMissing } from '../../accounts/failure.ts';
import { MUTE_OUT_MS, modelsToTry, type RefusedModels } from '../realtime/newest.ts';
import { DEFAULT_REALTIME_MODEL } from '../realtime/openai.ts';
import type { RealtimeChoice } from '../realtime/setup.ts';
import { CODEX_LIVE_MODEL, GPT_LIVE_MODEL } from './live-webrtc.ts';

export const TRANSPORT: Record<VoiceEngineId, VoiceTransport> = { 'codex-live': 'webrtc', 'gpt-live': 'webrtc', 'gpt-realtime': 'socket', 'gemini-live': 'socket' };

/** One engine as Auto would try it: the offer shown, and the account and model it runs on (`models`: all it may try, `model` first – realtime/newest.ts; `last`: a newer one opened, and this is the one to go back to when it stays mute). */
export interface EngineCandidate { apiVideo?: true; offer: VoiceEngineOffer; account?: Account; model: string; models?: string[]; last?: string }

export interface ChoiceInput {
  accounts: Account[];
  /** settings.voice.realtime: paid engines only with 'auto'. */
  realtime: 'auto' | 'off';
  /** settings.voice.engine (the person's one choice; unset: none yet). */
  pick?: VoiceEngineId;
  apiVideo?: boolean;
  /** The socket engine the Voice use routes to now (setup.ts realtimeChoice – already inside the cost lock), if any. */
  socket?: RealtimeChoice;
  /** The model ids an OpenAI account lists: gpt-live takes the newest GPT-Live among them. */
  listed?(account: Account): string[];
  /** A socket engine exists but the cost lock refuses it (setup.ts realtimeRefusal said paid use). */
  socketLocked?: boolean;
  /** The cost lock for one account: may it bill now? */
  mayBill(account: Account): boolean;
  /** Live calls running on this login now. */
  liveOn(accountId: string): number;
  /** Why a plan cannot take a call now – "limit until 10 Dec 08:38" (accounts/plan-hold.ts holdOf); undefined: it can. */
  held?(account: Account): string | undefined;
}

/** GPT-Live's list price per active minute (OpenAI pricing page, read 18.12.2026). */
export const GPT_LIVE_USD_PER_MIN = 0.05;
/** What a minute on a socket engine costs, about. */
const SOCKET_USD_PER_MIN = { 'gpt-realtime': 0.1, 'gemini-live': 0.02 };
/** The models these prices were read for; another one's is not known, so none is shown. */
const PRICED: Partial<Record<VoiceEngineId, string>> = { 'gpt-live': GPT_LIVE_MODEL, 'gpt-realtime': VOICE_DEFAULTS.openai, 'gemini-live': VOICE_DEFAULTS.google };
const priced = (id: VoiceEngineId, model: string, usd: number) => (model === PRICED[id] ? { perMinuteUsd: usd } : {});

/** `candidate` as it runs once `model` opened: that one only, also for a renewal; the last of those it could try stays known. */
export function openedAs(candidate: EngineCandidate, model: string | undefined): EngineCandidate {
  if (!model || (model === candidate.model && !candidate.models)) return candidate;
  const { models, last: was, ...one } = candidate;
  const last = models?.at(-1) ?? was;
  const { perMinuteUsd: _price, ...offer } = candidate.offer;
  const usd = offer.id === 'gpt-live' ? GPT_LIVE_USD_PER_MIN : offer.id === 'codex-live' ? 0 : SOCKET_USD_PER_MIN[offer.id];
  return { ...one, model, ...(last && last !== model ? { last } : {}), offer: { ...offer, model, ...priced(offer.id, model, usd) } };
}

/** What a renewal opens for a voice that opened and never answered (voice-renew.ts): the tested model in place of a newer one, which is left out for a day then. One that was the only choice stays. */
export function afterMute(candidate: EngineCandidate | undefined, refused: RefusedModels): EngineCandidate | undefined {
  if (!candidate?.last || !candidate.account) return candidate;
  refused.add(candidate.account.id, candidate.model, MUTE_OUT_MS);
  return openedAs(candidate, candidate.last);
}

const keyed = (account: Account) => account.auth === 'api_key' || account.auth === 'env';

/** 11.12.2026 (0.3.51 check): paid voices go on with the Voice row of Settings › Models (models-uses.ts) – there is no Settings › Voice. */
export const REALTIME_OFF_WHY = 'paid voices are off – ask the AI to allow paid use';

/** Why ChatGPT Live cannot run while no plan login carries it, as it really is: no plan login, or the login off or signed out here. */
export function planOffWhy(accounts: readonly Account[]): string {
  const logins = accounts.filter((account) => account.provider === 'codex');
  if (!logins.length) return 'needs a ChatGPT plan login in Settings › Models';
  if (!logins.some((account) => account.enabled)) return 'Live voice can\'t run while this ChatGPT account is switched off – switch it on under Models.';
  if (logins.some((account) => account.state === 'needs_login')) return 'Live voice can\'t run while this ChatGPT account is signed out – sign in again.';
  return 'Live voice can\'t run while this ChatGPT account does not work on this PC – see the account\'s line.';
}

/** A call needs the plan's login file, not the program Codex (login-token.ts). A phone never installs that program by itself, so an
 *  account whose login came over from the PC stands on "Codex is not installed." there and still carries a call. */
const carriesCall = (account: Account): boolean => accountUsable(account) || (account.enabled && programMissing(account));

/** Every engine in order, each available or with its reason. */
export function engineCandidates(input: ChoiceInput): EngineCandidate[] {
  const out: EngineCandidate[] = [];
  const plans = input.accounts.filter((account) => account.provider === 'codex' && carriesCall(account) && !!account.home)
    .sort((a, b) => Number(accountUsable(b)) - Number(accountUsable(a)) || a.priority - b.priority);
  const open = plans.filter((account) => !input.held?.(account));
  const free = open.find((account) => input.liveOn(account.id) < PLAN_LIVE_PER_LOGIN);
  if (plans.length) {
    // 1.4.7679: a plan at its limit says so ("limit until 10 Dec 08:38"), so the voice switch shows why ChatGPT is greyed
    const why = free ? undefined : open.length ? `${PLAN_LIVE_PER_LOGIN} calls already run on this login` : input.held!(plans[0]);
    out.push({ account: free ?? plans[0], model: CODEX_LIVE_MODEL, offer: { id: 'codex-live', model: CODEX_LIVE_MODEL, label: `${VOICE_NAME['codex-live']} · your plan`, paid: 'plan', available: !!free,
      ...(why ? { why } : {}) } });
  } else {
    // a plan login here that is off or signed out: not "none" – the call says why (expectedLive), in planOffWhy's words
    const lost = input.accounts.some((account) => account.provider === 'codex' && !!account.home);
    out.push({ model: CODEX_LIVE_MODEL, offer: { id: 'codex-live', model: CODEX_LIVE_MODEL, label: `${VOICE_NAME['codex-live']} · your plan`, paid: 'plan', available: false, why: planOffWhy(input.accounts), ...(lost ? {} : { off: true as const }) } });
  }

  const off = input.realtime !== 'auto' ? REALTIME_OFF_WHY : undefined;
  const openai = input.accounts.filter((account) => account.provider === 'openai' && keyed(account) && accountUsable(account)).sort((a, b) => a.priority - b.priority);
  const billable = openai.find((account) => input.mayBill(account));
  const video = input.apiVideo && input.pick === 'gpt-live' && !off && !!billable;
  const lives = billable && !video ? modelsToTry(input.listed?.(billable) ?? [], 'openai-live', GPT_LIVE_MODEL) : [GPT_LIVE_MODEL];
  out.push({ ...(video ? { apiVideo: true as const } : {}), account: billable ?? openai[0], model: lives[0], ...(lives.length > 1 ? { models: lives } : {}), offer: { id: 'gpt-live', model: lives[0], label: video ? 'GPT-Live · API key · $0.05 audio / $0.07 video per min' : `${VOICE_NAME['gpt-live']} · API key`, paid: 'api', ...(!video && priced('gpt-live', lives[0], GPT_LIVE_USD_PER_MIN)),
    available: !off && !!billable, ...(off || !billable ? { why: off ?? (openai.length ? 'paid use is off' : 'needs an OpenAI API key') } : {}), ...(off ? { off: true as const } : {}) } });

  const socket = input.socket;
  const google = socket?.account.provider === 'google';
  const socketWhy = off ?? (socket ? undefined : input.socketLocked ? 'paid use is off' : 'needs an OpenAI or Google API key');
  // one socket engine serves: the one the Voice use routes to; the other is shown with why not
  const socketOffer = (id: 'gpt-realtime' | 'gemini-live', model: string, why: string | undefined): EngineCandidate => ({ account: why ? undefined : socket?.account, model, ...(!why && socket?.models ? { models: socket.models } : {}),
    offer: { id, model, label: `${VOICE_NAME[id]} · API key`, paid: 'api', ...priced(id, model, SOCKET_USD_PER_MIN[id]), available: !why, ...(why ? { why } : {}), ...(off ? { off: true as const } : {}) } });
  const elsewhere = off ?? 'the Voice use routes to the other one';
  out.push(socketOffer('gpt-realtime', !google && socket ? socket.model : DEFAULT_REALTIME_MODEL, google ? elsewhere : socketWhy));
  out.push(socketOffer('gemini-live', google ? socket!.model : 'gemini-live', google ? socketWhy : elsewhere));

  const pick = input.pick ? out.find((candidate) => candidate.offer.id === input.pick && candidate.offer.available) : undefined;
  return pick ? [pick, ...out.filter((candidate) => candidate !== pick)] : out;
}

/** The socket engine a provider account serves: Gemini Live on a Google key, GPT Realtime on an OpenAI(-compatible) one. */
export const socketEngineOf = (account: Pick<Account, 'provider'>): 'gpt-realtime' | 'gemini-live' => (account.provider === 'google' ? 'gemini-live' : 'gpt-realtime');

/** The socket engine of a call a device opened (realtime/session.ts): the account and models the Voice use routes to, as a candidate. */
export function socketCandidate({ account, model, models }: RealtimeChoice): EngineCandidate {
  const id = socketEngineOf(account);
  return { account, model, ...(models ? { models } : {}), offer: { id, model, label: `${VOICE_NAME[id]} · API key`, paid: 'api', ...priced(id, model, SOCKET_USD_PER_MIN[id]), available: true } };
}

/** The engine Auto takes (the first available); none: no voice can run. */
export const autoEngine = (candidates: EngineCandidate[]): VoiceEngineId | undefined => candidates.find((candidate) => candidate.offer.available)?.offer.id;

/** The engines to try in order for a leg that can carry `transports`, the available ones only. */
export function tryOrder(candidates: EngineCandidate[], transports: VoiceTransport[]): EngineCandidate[] {
  return candidates.filter((candidate) => candidate.offer.available && transports.includes(TRANSPORT[candidate.offer.id]));
}

/**
 * The person chose the API's voice for its sight: it talks on their plan and goes there only to look (voice-route.ts). Without a
 * plan voice that can run, or without that choice, the order stands.
 */
export function talkFirst(order: EngineCandidate[]): EngineCandidate[] {
  const plan = order[0]?.apiVideo ? order.find((candidate) => candidate.offer.id === 'codex-live') : undefined;
  return plan ? [plan, ...order.filter((candidate) => candidate !== plan)] : order;
}

/**
 * The engines for an agent's own mouth (F3) beside the call's other `voices`: the person's plan voice only – an API voice
 * bills its open time –, none beyond MAX_MOUTHS, and none without a live shared voice to stand beside (a late offer after
 * the voice ended would open a mouth nobody plays).
 */
export function mouthOrder(candidates: EngineCandidate[], voices: ReadonlyArray<{ engine: VoiceEngineId; mouth?: unknown }>): EngineCandidate[] {
  const beside = voices.some((voice) => !voice.mouth && TRANSPORT[voice.engine] === 'webrtc');
  if (!beside || voices.filter((voice) => voice.mouth).length >= MAX_MOUTHS) return [];
  return tryOrder(candidates, ['webrtc']).filter((candidate) => candidate.offer.paid === 'plan');
}

/**
 * The engines of `order` tried one after another: the first that opens answers (`opened`); `failed` is the first one that
 * did not, `error` the last reason. `giveUp` hears each failure and says whether trying on makes no sense any more.
 */
export async function firstThatOpens<T>(order: EngineCandidate[], open: (candidate: EngineCandidate) => Promise<T>, giveUp: (candidate: EngineCandidate, error: Error) => boolean): Promise<{ opened?: T; failed?: VoiceEngineId; error?: unknown }> {
  let failed: VoiceEngineId | undefined;
  let error: unknown;
  for (const candidate of order) {
    try { return { opened: await open(candidate), failed }; } catch (caught) {
      error = caught;
      failed ??= candidate.offer.id;
      if (giveUp(candidate, caught as Error)) break;
    }
  }
  return { failed, error };
}

/**
 * 3.1.100: the live (WebRTC) voice the person expects a call to run on – the one they picked; with none picked yet, the first
 * that can run when it is live, else the first live voice with a login here (it cannot run now; its why says why). None when
 * they picked another voice. A device that cannot run it says why (calls.voiceMiss) instead of staying silent.
 */
export function expectedLive(candidates: EngineCandidate[], pick?: VoiceEngineId): VoiceEngineId | undefined {
  const live = (id: VoiceEngineId) => TRANSPORT[id] === 'webrtc';
  if (pick) return live(pick) ? pick : undefined;
  const auto = autoEngine(candidates);
  return auto && live(auto) ? auto : candidates.find((candidate) => live(candidate.offer.id) && !candidate.offer.off)?.offer.id;
}
