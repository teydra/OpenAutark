// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.2, package P4): which voice engines can run for a call now and which
// one Auto takes. Order: (1) codex-live on your ChatGPT account whose owner turned on planVoice, not at its limit, while fewer
// than PLAN_LIVE_PER_LOGIN calls run on that login; (2) the paid engines – gpt-live on an OpenAI key, then gpt-realtime or
// gemini-live as the Voice use routes (realtime/setup.ts realtimeChoice) – only while settings.voice.realtime is 'auto'
// and the cost lock (accounts/paid-lock.ts) lets that account bill; (3) the talker, free, always. A pick of the person's
// (settings.voice.engine) goes first when it can run. A failing engine falls to the next one that can run – never to a
// paid engine the cost lock refuses – with one caption line (fallbackLine).
// Owns: that order and the offer labels. Never: opens a session, reads a key or a token.

import type { VoiceEngineId, VoiceEngineOffer, VoiceTransport } from '../../../shared/model/call-live.ts';
import { MAX_MOUTHS, PLAN_LIVE_PER_LOGIN } from '../../../shared/model/call-live.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { accountUsable } from '../../../shared/model/plan-roles.ts';
import { PLAN_VOICE_LABEL, planVoiceOffLine } from '../../../shared/model/plan-voice.ts';
import { FREE_VOICE_LABEL } from '../../../shared/model/free-voice.ts';
import { VOICE_NAME } from '../../../shared/model/voice-line.ts';
import { DEFAULT_REALTIME_MODEL } from '../realtime/openai.ts';
import { GPT_LIVE_USD_PER_MIN } from './gpt-live.ts';
import { CODEX_LIVE_MODEL, GPT_LIVE_MODEL } from './live-webrtc.ts';

export const TRANSPORT: Record<VoiceEngineId, VoiceTransport> = { 'codex-live': 'webrtc', 'gpt-live': 'webrtc', 'gpt-realtime': 'socket', 'gemini-live': 'socket', talker: 'device-speech' };

/** The caption line when a voice fails and another takes over – the one builder (a device's leg uses it too). */
export { fallbackLine } from '../../../shared/model/voice-line.ts';

/** One engine as Auto would try it: the offer shown, and the account and model it runs on. */
export interface EngineCandidate { offer: VoiceEngineOffer; account?: Account; model: string }

export interface ChoiceInput {
  accounts: Account[];
  /** settings.voice.realtime: paid engines only with 'auto'. */
  realtime: 'auto' | 'off';
  /** settings.voice.engine (the person's pick; 'auto' or unset: none). */
  pick?: 'auto' | VoiceEngineId;
  /** The socket engine the Voice use routes to now (setup.ts realtimeChoice – already inside the cost lock), if any. */
  socket?: { account: Account; model: string };
  /** A socket engine exists but the cost lock refuses it (setup.ts realtimeRefusal said paid use). */
  socketLocked?: boolean;
  /** The cost lock for one account: may it bill now? */
  mayBill(account: Account): boolean;
  /** Live calls running on this login now. */
  liveOn(accountId: string): number;
  /** Why a plan cannot take a call now – "limit until 10 Dec 08:38" (accounts/plan-hold.ts holdOf); undefined: it can. */
  held?(account: Account): string | undefined;
}

const keyed = (account: Account) => account.auth === 'api_key' || account.auth === 'env';

/** 11.12.2026 (0.3.51 check): paid voices go on with the Voice row of Settings › Models (models-uses.ts) – there is no Settings › Voice. */
export const REALTIME_OFF_WHY = 'paid voices are off – pick one at Voice in Settings › Models';

/**
 * Why ChatGPT Live cannot run while no plan login carries it, as it really is (0.3.51 check: the switch was on, the
 * login itself was off, and the line said to turn the switch on): no plan login, the switch off, or the login off here –
 * and then the Live switch row's own sentence (planVoiceOffLine), so the menu and the row say it once, from one place.
 */
export function planOffWhy(accounts: readonly Account[]): string {
  const logins = accounts.filter((account) => account.provider === 'codex');
  if (!logins.length) return 'needs a ChatGPT plan login in Settings › Models';
  if (!logins.some((account) => account.planVoice)) return `turn on "${PLAN_VOICE_LABEL}" at your ChatGPT plan in Settings › Models`;
  return logins.map(planVoiceOffLine).find((line) => line) ?? 'needs a ChatGPT plan login in Settings › Models';
}

/** Every engine in Auto's order, each available or with its reason. */
export function engineCandidates(input: ChoiceInput): EngineCandidate[] {
  const out: EngineCandidate[] = [];
  const plans = input.accounts.filter((account) => account.provider === 'codex' && account.planVoice && accountUsable(account) && !!account.home).sort((a, b) => a.priority - b.priority);
  const open = plans.filter((account) => !input.held?.(account));
  const free = open.find((account) => input.liveOn(account.id) < PLAN_LIVE_PER_LOGIN);
  if (plans.length) {
    // 1.4.7679: a plan at its limit says so ("limit until 10 Dec 08:38"), so the voice switch shows why ChatGPT is greyed
    const why = free ? undefined : open.length ? `${PLAN_LIVE_PER_LOGIN} calls already run on this login` : input.held!(plans[0]);
    out.push({ account: free ?? plans[0], model: CODEX_LIVE_MODEL, offer: { id: 'codex-live', model: CODEX_LIVE_MODEL, label: `${VOICE_NAME['codex-live']} · your plan`, paid: 'plan', unofficial: true, available: !!free,
      ...(why ? { why } : {}) } });
  } else {
    // the switch is on but the login is off or signed out here: not "never switched on" – the call says why (expectedLive),
    // in planOffWhy's words, the same the voice menu shows
    const lost = input.accounts.some((account) => account.provider === 'codex' && account.planVoice && !!account.home);
    out.push({ model: CODEX_LIVE_MODEL, offer: { id: 'codex-live', model: CODEX_LIVE_MODEL, label: `${VOICE_NAME['codex-live']} · your plan`, paid: 'plan', unofficial: true, available: false, why: planOffWhy(input.accounts), ...(lost ? {} : { off: true as const }) } });
  }

  const off = input.realtime !== 'auto' ? REALTIME_OFF_WHY : undefined;
  const openai = input.accounts.filter((account) => account.provider === 'openai' && keyed(account) && accountUsable(account)).sort((a, b) => a.priority - b.priority);
  const billable = openai.find((account) => input.mayBill(account));
  out.push({ account: billable ?? openai[0], model: GPT_LIVE_MODEL, offer: { id: 'gpt-live', model: GPT_LIVE_MODEL, label: `${VOICE_NAME['gpt-live']} · API key`, paid: 'api', perMinuteUsd: GPT_LIVE_USD_PER_MIN,
    available: !off && !!billable, ...(off || !billable ? { why: off ?? (openai.length ? 'paid use is off' : 'needs an OpenAI API key') } : {}), ...(off ? { off: true as const } : {}) } });

  const socket = input.socket;
  const google = socket?.account.provider === 'google';
  const socketWhy = off ?? (socket ? undefined : input.socketLocked ? 'paid use is off' : 'needs an OpenAI or Google API key');
  // one socket engine serves: the one the Voice use routes to; the other is shown with why not
  const socketOffer = (id: 'gpt-realtime' | 'gemini-live', model: string, price: number, why: string | undefined): EngineCandidate => ({ account: why ? undefined : socket?.account, model,
    offer: { id, model, label: `${VOICE_NAME[id]} · API key`, paid: 'api', perMinuteUsd: price, available: !why, ...(why ? { why } : {}), ...(off ? { off: true as const } : {}) } });
  const elsewhere = off ?? 'the Voice use routes to the other one';
  out.push(socketOffer('gpt-realtime', !google && socket ? socket.model : DEFAULT_REALTIME_MODEL, 0.1, google ? elsewhere : socketWhy));
  out.push(socketOffer('gemini-live', google ? socket!.model : 'gemini-live', 0.02, google ? socketWhy : elsewhere));

  out.push({ model: 'talker', offer: { id: 'talker', model: 'talker', label: FREE_VOICE_LABEL, paid: 'free', available: true } });
  const pick = input.pick && input.pick !== 'auto' ? out.find((candidate) => candidate.offer.id === input.pick && candidate.offer.available) : undefined;
  return pick ? [pick, ...out.filter((candidate) => candidate !== pick)] : out;
}

/** The socket engine a provider account serves: Gemini Live on a Google key, GPT Realtime on an OpenAI(-compatible) one. */
export const socketEngineOf = (account: Pick<Account, 'provider'>): 'gpt-realtime' | 'gemini-live' => (account.provider === 'google' ? 'gemini-live' : 'gpt-realtime');

/** The socket engine of a call a device opened (realtime/session.ts): the account and model the Voice use routes to, as a candidate. */
export function socketCandidate(account: Account, model: string): EngineCandidate {
  const id = socketEngineOf(account);
  return { account, model, offer: { id, model, label: `${VOICE_NAME[id]} · API key`, paid: 'api', perMinuteUsd: id === 'gpt-realtime' ? 0.1 : 0.02, available: true } };
}

/** The engine Auto takes (the first available – the talker at the latest). */
export const autoEngine = (candidates: EngineCandidate[]): VoiceEngineId => candidates.find((candidate) => candidate.offer.available)?.offer.id ?? 'talker';

/** The engines to try in order for a leg that can carry `transports`, the available ones only. */
export function tryOrder(candidates: EngineCandidate[], transports: VoiceTransport[]): EngineCandidate[] {
  return candidates.filter((candidate) => candidate.offer.available && transports.includes(TRANSPORT[candidate.offer.id]));
}

/**
 * The engines for an agent's own mouth (F3) beside the call's other `voices`: the person's plan voice only – an API voice
 * bills its open time –, none beyond MAX_MOUTHS, and none without a live shared voice to stand beside (a late offer after
 * the free voice took over would open a mouth nobody plays).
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
 * 3.1.100: the live (WebRTC) voice the person expects a call to run on – the one they picked; with Auto, Auto's pick when it
 * is live, else the first live voice they switched on (it cannot run now; its why says why). None when they picked another
 * voice or switched none on. A device that cannot run it says why (calls.voiceMiss) instead of a silent free voice.
 */
export function expectedLive(candidates: EngineCandidate[], pick?: 'auto' | VoiceEngineId): VoiceEngineId | undefined {
  const live = (id: VoiceEngineId) => TRANSPORT[id] === 'webrtc';
  if (pick && pick !== 'auto') return live(pick) ? pick : undefined;
  const auto = autoEngine(candidates);
  return live(auto) ? auto : candidates.find((candidate) => live(candidate.offer.id) && !candidate.offer.off)?.offer.id;
}
