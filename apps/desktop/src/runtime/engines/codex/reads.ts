// The Codex app server's account-level reads (split from engine.ts, B-044 integration): `model/list` (paged,
// hidden models dropped, the supported efforts remembered per model for the turn's nearest effort) and the
// account check – `account/read`, then for a ChatGPT plan the rate limits with or without the banked resets'
// credit details (readRateLimits below). The engine gets the server and keeps what these return.
// B-058 G7: a model whose `inputModalities` include 'audio' is listed with audioIn (the catalog's caps.audioIn,
// so the listener may route a recording to it) and remembered here, so the turn sends it audio as
// `localAudio` (turn.ts codexInput; a turn with a recording lists once more when no listing in this process named
// its model – after a restart the catalog may not re-list for 10 min). The owner's plan models were text+image only
// on 29.10.2026 (live).
// Einfach-Runde 2 (30.11.2026, point 2): the account check is a reading through the ways (checkCodexAccount) – the running
// server, else a process for that reading alone (server.ts reading()); it never makes a start/stop cycle.
// Owns: parsing these answers, the order of the account check's ways and the set of listed models that hear audio.
// Never: starts or stops a server itself (server.ts does), stores accounts or limits (AccountService does), or reads token files.

import type { AccountCheck, EngineModel } from '../types.ts';
import type { RpcClient } from './rpc.ts';
import type { CodexServer } from './server.ts';
import { isRecord, normalizeEffort, str } from '../shared.ts';
import { normalizeCodexLimits } from '../../accounts/limits.ts';
import { tryWays } from '../../flow/ways.ts';

/** Codex models the last listings reported with audio input (model ids are the same on every account). */
const HEARING = new Set<string>();
/** Models a listing in this process reported at all (the catalog may skip re-listing for 10 min after a restart). */
const LISTED = new Set<string>();

/** Whether a listing reported that this Codex model hears audio (unknown before the first listing: no). */
export function codexHearsAudio(model: string): boolean {
  return HEARING.has(model);
}

/** codexHearsAudio, listing the models once first when no listing in this process reported `model` (a failed list: no). */
export async function codexHearsAudioNow(rpc: Pick<RpcClient, 'request'>, model: string): Promise<boolean> {
  if (!LISTED.has(model)) await listCodexModels(rpc, new Map()).catch(() => undefined);
  return HEARING.has(model);
}

const MODEL_LIMIT = 200;
const MODEL_PAGE_LIMIT = 20; // Empty pages with fresh cursors never reach the row limit.

type ModelRow = {
  model: string;
  displayName?: string;
  hidden?: boolean;
  inputModalities?: string[];
  defaultReasoningEffort?: string;
  supportedReasoningEfforts?: { reasoningEffort: string; description?: string }[];
};

function nonBlank(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

// Older servers may omit metadata, newer ones name efforts and input kinds this version does not know: any name passes,
// the reader takes the ones it knows. One refused entry would leave the account without a model.
function isModelRow(row: unknown): row is ModelRow {
  if (!isRecord(row) || !nonBlank(row.model) || row.model.length > 200) return false;
  if ('hidden' in row && typeof row.hidden !== 'boolean') return false;
  if ('displayName' in row && typeof row.displayName !== 'string') return false;
  if ('defaultReasoningEffort' in row && !nonBlank(row.defaultReasoningEffort)) return false;
  if ('inputModalities' in row && (!Array.isArray(row.inputModalities) || !row.inputModalities.every((m) => typeof m === 'string'))) return false;
  return !('supportedReasoningEfforts' in row) || (Array.isArray(row.supportedReasoningEfforts) &&
    row.supportedReasoningEfforts.every((e) => isRecord(e) && nonBlank(e.reasoningEffort) &&
      (!('description' in e) || typeof e.description === 'string')));
}

/** The visible models (at most 200 read); `efforts` gets each model's supported reasoning efforts as Codex names them. */
export async function listCodexModels(rpc: Pick<RpcClient, 'request'>, efforts: Map<string, string[]>): Promise<EngineModel[]> {
  // Validate the entire listing before updating remembered capabilities. A failed page keeps the account's previous catalog.
  const rows: ModelRow[] = [];
  const cursors = new Set<string>();
  let cursor: string | null = null;
  for (let pageNumber = 1; ; pageNumber++) {
    const page: unknown = await rpc.request('model/list', { limit: 100, includeHidden: false, cursor });
    if (!isRecord(page) || !Array.isArray(page.data)) throw new Error('Invalid Codex model/list page');
    if (rows.length + page.data.length > MODEL_LIMIT) throw new Error('Codex model/list exceeds row limit');
    for (const raw of page.data) {
      if (!isModelRow(raw)) throw new Error('Invalid Codex model/list entry');
      rows.push(raw);
    }
    const next = page.nextCursor;
    if (next === null || !('nextCursor' in page)) break;
    if (!nonBlank(next) || cursors.has(next)) throw new Error('Invalid Codex model/list cursor');
    if (rows.length === MODEL_LIMIT) throw new Error('Incomplete Codex model/list at row limit');
    if (pageNumber === MODEL_PAGE_LIMIT) throw new Error('Incomplete Codex model/list at page limit');
    cursors.add(next);
    cursor = next;
  }

  const out: EngineModel[] = [];
  for (const raw of rows) {
    const supported = raw.supportedReasoningEfforts?.map((e) => e.reasoningEffort) ?? [];
    efforts.set(raw.model, supported);
    const normalized = [...new Set(supported.map(normalizeEffort).filter((e) => e !== undefined))];
    const modalities = raw.inputModalities;
    const audioIn = modalities ? modalities.includes('audio') : undefined;
    if (audioIn) HEARING.add(raw.model); else if (modalities) HEARING.delete(raw.model);
    LISTED.add(raw.model);
    out.push({
      model: raw.model, name: (raw.displayName ?? raw.model).slice(0, 200), efforts: normalized,
      defaultEffort: normalizeEffort(raw.defaultReasoningEffort),
      vision: modalities ? modalities.includes('image') : true,
      ...(audioIn !== undefined ? { audioIn } : {}),
      hidden: raw.hidden === true,
    });
  }
  return out.filter((m) => !m.hidden);
}

type AccountRead = { details: boolean; now: () => number; seen: (rateLimits: unknown) => void };

/**
 * The account check, first way that runs:
 * 1. the running server – free, and its account/rateLimits/updated pushes keep the numbers current meanwhile;
 * 2. no reading without a process: auth.json holds only the login (never read here), the rollouts only Autark's own turns;
 * 3. a process for this reading alone, which ends right after it by closing its input (server.ts reading()).
 * Throws when Codex cannot start.
 */
export async function checkCodexAccount(server: Pick<CodexServer, 'running' | 'reading'>, input: AccountRead): Promise<AccountCheck> {
  const read = (rpc: RpcClient) => readCodexAccount(rpc, input);
  return (await tryWays<AccountCheck>([
    { name: 'running server', skip: () => (server.running ? undefined : 'none runs'), run: () => server.reading(read) },
    { name: 'own process', run: () => server.reading(read) },
  ], { movesOn: (error) => !(error as { missing?: boolean } | undefined)?.missing })).value; // the program is gone (server.ts launch): no other way starts it, the check says so (engine.ts)
}

/**
 * The account check on a running server: signed in or not, plan and email, and a ChatGPT plan's limits
 * (`details`: the reset credits' details too; `seen` gets the raw rate limits for later retry hints).
 * Limits are optional – a failed limits read leaves them out; no answer at all is 'error'.
 */
export async function readCodexAccount(rpc: Pick<RpcClient, 'request'>, input: AccountRead): Promise<AccountCheck> {
  try {
    const read = await rpc.request<{ account?: unknown; requiresOpenaiAuth?: boolean }>('account/read', { refreshToken: false });
    const info = isRecord(read?.account) ? read.account : undefined;
    if (!info) return { state: read?.requiresOpenaiAuth === false ? 'ok' : 'needs_login', message: read?.requiresOpenaiAuth === false ? undefined : 'Sign in to Codex.' };
    const check: AccountCheck = { state: 'ok', plan: info.type === 'chatgpt' ? str(info.planType) : info.type === 'apiKey' ? 'api' : str(info.type), email: str(info.email) };
    if (info.type === 'chatgpt') {
      try {
        const limits = await readRateLimits(rpc, input.details);
        check.limits = normalizeCodexLimits(limits, input.now());
        if (isRecord(limits)) input.seen(limits.rateLimits);
      } catch { /* limits are optional */ }
    }
    return check;
  } catch {
    return { state: 'error', message: 'Codex did not answer the account check.' };
  }
}

// Codex limits read on the app server: `account/rateLimits/read`. A background read (the account monitor's cadence) sends
// `excludeResetCreditDetails` – Codex then skips the separate reset-credit detail lookup and still reports how many there
// are; the person opening the limits (Settings › Models & accounts, the quota card) and the read after a reset was used ask
// for the details – accounts/limits.ts mergeLimits keeps the stored details meanwhile.
// Owns: this request's parameters. Never: normalizes or stores the answer (engine.ts, accounts/limits.ts do).
/** The raw `account/rateLimits/read` answer; `details` false skips the reset credits' detail lookup. */
export function readRateLimits(rpc: Pick<RpcClient, 'request'>, details: boolean): Promise<unknown> {
  return rpc.request('account/rateLimits/read', details ? {} : { excludeResetCreditDetails: true });
}
