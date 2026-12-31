// Function models: which catalog model and account serve a media function (speech to text, text
// to speech, image, video, music) – the one resolver every consumer uses (transcription today,
// media generation later).
// Owns: the rule "the Settings choice (the use routing.<fn>, shared/model/models-uses.ts) while it is still available, else
// the first available specialist" (shared/model/providers.ts functionCandidates) plus the account
// pick: healthy accounts of that model, free/local ones before pay-per-use keys. Without a choice
// specialists reachable on a free connection (local runtime, plan, keyless server) come before API keys.
// 31.12.2026 (2.1.381): a connected API key serves without another yes. What the lock on paid use still holds back
// (accounts/paid-lock.ts: a command line signed in with an API key, a plan past its quota) counts as unavailable, chosen in
// Settings or not (`settingLocked` says why), and a function only that could serve is `locked`. 0.3.22: the
// automatic order passes over a connection whose settings.json entry names other uses for its models (servesAuto), and
// media.speak reads its own use, Speech, which follows Text to speech while it is "auto".
// A signed-in plan login that makes media itself (no catalog model, no key) is one more candidate of its function
// (IMAGE_LOGINS, STT_LOGINS; the use's value names it by its provider id, shared/model/models-uses.ts LOGIN_CHOICES): it counts
// only while that login is connected, it is included in the plan, and so it comes before a pay-per-use key nobody chose.
// Never: routes chat turns (the router does), reads keys, or picks a general chat model.

import type { RuntimeServices } from '../contracts.ts';
import { functionCandidates, HEARING_ONLY_PROVIDERS, type Account, type ModelFunction, type ModelInfo, type ProviderId } from '../../shared/model/providers.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { HEAR_CLAUDE, LOGIN_CHOICES, PLAN_DICTATION, routeUse, routeValue, useValue, USE_AUTO, USE_LOCAL, USE_OFF, type ModelUse, type UseLogin } from '../../shared/model/models-uses.ts';
import { servesAuto } from '../../shared/model/provider-entries.ts';
import { runnableAccounts } from '../routing/pool.ts';
import { withinPlan } from '../accounts/paid-lock.ts';
import { codexImage, codexImageAccount, type CodexImageServices } from '../media/codex-image.ts';
import type { Generated, GenerationRequest } from '../media/providers/types.ts';
import { agyAccount } from './agy/cli.ts';
import { AGY_AUDIO_BYTES, agyTranscribe, type AgyTake } from './agy/agy-stt.ts';

type ReadyServices = Pick<RuntimeServices, 'accounts'> & Partial<Pick<RuntimeServices, 'settings' | 'clock' | 'agy'>>;

/** A login as a candidate of one function (see the header): its words (LOGIN_CHOICES) and how it runs. */
export type Login = UseLogin & {
  /** The account that makes it now; undefined: not connected here, so no candidate. */
  ready(s: ReadyServices): Account | undefined;
};

export type ImageLogin = Login & {
  run(s: CodexImageServices, account: Account, request: Pick<GenerationRequest, 'prompt' | 'size'>, options: { signal?: AbortSignal; timeoutMs?: number; agentId?: string }): Promise<Generated & { model: string }>;
};

export type SttLogin = Login & {
  /** The largest recording it takes. */
  maxBytes: number;
  /** The model's answer for a take (shared/voice/not-transcript.ts spokenText reads it). */
  run(s: Partial<Pick<RuntimeServices, 'agy'>>, account: Account, take: AgyTake, options?: { signal?: AbortSignal }): Promise<string>;
};

/** The use's logins that run here, in LOGIN_CHOICES' order. */
const withRuns = <L extends Login>(use: ModelUse, runs: Partial<Record<UseLogin['value'], Omit<L, keyof UseLogin>>>): readonly L[] =>
  (LOGIN_CHOICES[use] ?? []).flatMap((choice) => (runs[choice.value] ? [{ ...choice, ...runs[choice.value] } as L] : []));

export const IMAGE_LOGINS = withRuns<ImageLogin>('image', {
  codex: { ready: codexImageAccount, run: codexImage },
});

/** (The ChatGPT plan's dictation is its own way, voice/plan-transcribe.ts, and comes first.) */
export const STT_LOGINS = withRuns<SttLogin>('stt', {
  antigravity: { maxBytes: AGY_AUDIO_BYTES, ready: agyAccount, run: agyTranscribe },
});

const LOGINS: Partial<Record<ModelFunction, readonly Login[]>> = { image: IMAGE_LOGINS, stt: STT_LOGINS };

/** The connected logins among `logins`, the one the use's value names first (`named`: Settings chose it). */
export function loginsFor<L extends Login>(s: ReadyServices & Pick<RuntimeServices, 'settings'>, logins: readonly L[], use: ModelUse): { picks: Array<{ login: L; account: Account }>; named: boolean } {
  const value = routeValue(s.settings.get().routing, use);
  const picks = value === USE_OFF ? [] : logins.flatMap((login) => {
    const account = login.ready(s);
    return account ? [{ login, account }] : [];
  });
  const at = picks.findIndex((pick) => pick.login.value === value);
  if (at > 0) picks.unshift(...picks.splice(at, 1));
  return { picks, named: at >= 0 };
}

export interface FunctionModel {
  modelId: string;
  accountId: string;
  provider: ProviderId;
  /** Provider model id sent to the endpoint (e.g. "whisper-1"). */
  model: string;
  /** 'settings' = the person's choice; 'auto' = first available specialist. */
  source: 'settings' | 'auto';
}

export interface FunctionStatus {
  choice?: FunctionModel;
  /** The stored choice (routing.<fn>), when there is one. */
  setting?: string;
  /** A choice is stored but not usable right now (unavailable or not a model for this function). */
  settingUnavailable: boolean;
  /** routing.<fn> === 'off'. */
  off: boolean;
  /** The stored choice could run only on what the lock on paid use holds back (another may still serve as `choice`). */
  settingLocked?: true;
  /** Nothing serves because only what the lock on paid use holds back could. */
  locked?: true;
}

type Services = Pick<RuntimeServices, 'catalog' | 'accounts' | 'settings'> & Partial<Pick<RuntimeServices, 'clock'>>;

/** Pay-per-use connection (API key, key from the environment, CLI signed in with an API key); local runtimes and plans are free at the margin. */
const paid = (account: Account) => accountCharge(account) === 'paid';

/** Healthy accounts that can run this catalog model (routing/pool.ts), free ones first (stable within each group). */
function accountsFor(s: Services, model: ModelInfo): Account[] {
  const usable = runnableAccounts(s, model);
  return [...usable.filter((account) => !paid(account)), ...usable.filter(paid)];
}

type Reachable = { model: ModelInfo; source: 'settings' | 'auto'; accounts: Account[] };

/** Automatic candidates under the money rule: free connections first, then API keys. */
function autoOrder(pool: Reachable[]): Reachable[] {
  // accountsFor lists free accounts first, so accounts[0] is paid only when the model has no free one. A key for hearing only
  // (Deepgram) was stored to be heard with, so it goes before both.
  const hears = pool.filter((entry) => HEARING_ONLY_PROVIDERS.includes(entry.model.provider));
  if (hears.length) return [...hears, ...autoOrder(pool.filter((entry) => !hears.includes(entry)))];
  return [...pool.filter((entry) => !paid(entry.accounts[0])), ...pool.filter((entry) => paid(entry.accounts[0]))];
}

/**
 * Resolution with the reasons a caller needs for a clear message. `use` is the use whose value counts (default the
 * function's own; media.speak: 'speech', which follows Text to speech while it is "auto" – models-uses.ts routeUse).
 * The automatic order skips accounts whose settings.json entry names other uses for its models (provider-entries.ts servesAuto).
 */
export function functionStatus(s: Services, fn: ModelFunction, use: ModelUse = fn): FunctionStatus {
  const settings = s.settings.get();
  const routing = settings.routing;
  const effectiveUse = routeUse(routing, use);
  const value = useValue(routing, effectiveUse);
  const off = value === USE_OFF;
  // stt "codex" (the plan's dictation), "claude" and "local" (this PC's model) name no function model, and neither does a connected
  // login that is chosen: after them the automatic order. A chosen login that is not connected stays an unavailable choice.
  const login = !off && loginsFor(s, LOGINS[fn] ?? [], effectiveUse).named;
  const setting = value === USE_AUTO || login || (fn === 'stt' && (value === PLAN_DICTATION || value === HEAR_CLAUDE || value === USE_LOCAL)) ? undefined : value;
  let models: ModelInfo[];
  try { models = s.catalog.list(); } catch { models = []; }
  const now = s.clock?.now() ?? Date.now();
  const runnable: Reachable[] = functionCandidates(fn, setting, models)
    .map((candidate) => ({
      ...candidate,
      accounts: accountsFor(s, candidate.model).filter((account) => candidate.source === 'settings' || servesAuto(account, settings.providers, effectiveUse, candidate.model.model)),
    }))
    .filter((candidate) => candidate.accounts.length > 0);
  const reachable = runnable
    .map((candidate) => ({ ...candidate, accounts: withinPlan(s.settings, candidate.accounts, now, candidate.model.model) }))
    .filter((candidate) => candidate.accounts.length > 0);
  const chosen = reachable.find((candidate) => candidate.source === 'settings');
  const pick = chosen ?? autoOrder(reachable.filter((candidate) => candidate.source === 'auto'))[0];
  const choice: FunctionModel | undefined = pick
    ? { modelId: pick.model.id, accountId: pick.accounts[0].id, provider: pick.model.provider, model: pick.model.model, source: pick.source }
    : undefined;
  const settingLocked = !chosen && runnable.some((candidate) => candidate.source === 'settings');
  return {
    choice, setting, settingUnavailable: Boolean(setting) && !off && !chosen, off,
    ...(settingLocked && !off ? { settingLocked: true as const } : {}),
    ...(!choice && runnable.length && !off ? { locked: true as const } : {}),
  };
}

