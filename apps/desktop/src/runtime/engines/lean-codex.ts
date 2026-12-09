// 07.12.2026 (owner: the task router must spend no token on Codex's own tools or system prompt, and must see a task's
// pictures and documents): one model answer on the person's ChatGPT plan, as ONE Responses request to the endpoint the
// Codex CLI itself talks to. Measured that day on one small routing question (gpt-6-luna, codex-cli 0.167): `codex exec`
// 16,662 input tokens; `codex exec` with every tool, instruction block and feature switched off still 2,324; this request
// 58 (instructions 19, input 37 and 2 more) – the body holds our system text and our input, nothing else. Images go as
// input_image, documents (PDF, Office, text) as their extracted text, cut to LEAN_LIMITS.
// The endpoint is not documented by OpenAI. So this is only ever the preferred way, never the only one: without a plan
// login that has quota left (routing/helper-default.ts helperPlans), and after any failure, the answer is `undefined`
// and the caller goes on with the decisions model. The cost lock is checked before every request; no API key ever.
// The login is read at the moment of the request (calls/voice/login-token.ts); a rejected one is refreshed once by the
// account's own Codex server (voice/plan-transcribe.ts).
// Owns: that request, the limits of its inputs, the model of a tier and the reading of the answer. Never: sends a tool, a
// session or Codex's instructions, has the provider store the exchange (store: false), uses a pay-per-use login, refreshes
// a token itself, or logs a token, an account id or any content. Stored secret values are masked in every text it sends.

import { readFile } from 'node:fs/promises';
import type { RuntimeServices } from '../contracts.ts';
import type { Account, AccountLimits, Effort, ModelInfo } from '../../shared/model/providers.ts';
import { isChatModel, USE_AUTO, useValue } from '../../shared/model/models-uses.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { defaultHome } from '../accounts/cli-homes.ts';
import { assertChargeAllowed } from '../accounts/paid-lock.ts';
import { normalizeCodexLimits } from '../accounts/limits.ts';
import { readLoginToken, redactSecrets, type LoginToken } from '../calls/voice/login-token.ts';
import { visionInputs } from '../media/vision-image.ts';
import { helperPlans } from '../routing/helper-default.ts';
import { refreshPlanLogin } from '../voice/plan-transcribe.ts';
import type { StructuredRunner } from '../decision/types.ts';
import { nearestEffort } from './shared.ts';

export const LEAN_URL = 'https://chatgpt.com/backend-api/codex/responses';
/** The limit of a call whose caller names none (`timeoutMs` may be shorter or longer); the decisions' runner never asks for more. */
export const LEAN_MS = 30_000;
/** In the decisions, the share of a request's deadline this way may use: a hanging request leaves the next way its time. */
export const LEAN_SHARE = 0.6;
/**
 * The longest a call waits for smaller copies of its pictures, and never over a quarter of its own time; then a picture up
 * to 2000 px goes as it is (media/vision-image.ts). A copy only saves tokens and is usually quick; on a PC short of memory
 * it ran into its 20 s and took the router's whole time, so no request was ever sent (08.12.2026).
 */
export const LEAN_IMAGE_MS = 4_000;
export const LEAN_LIMITS = { images: 4, documents: 4, documentChars: 6_000, allDocumentChars: 16_000, imageBytes: 8 * 1024 * 1024 };

export interface LeanCall {
  /** The whole system text: the model reads no other instructions. */
  system: string;
  input: string;
  /** Stored files (ids): pictures go as pictures, documents as their text. */
  files?: readonly string[];
  /** 'strong' (default): the plan's best strong-tier model; 'small': its newest small one (Luna). */
  tier?: 'small' | 'strong';
  effort?: Effort;
  /** A JSON schema the answer follows. */
  schema?: Record<string, unknown>;
  /** What the call is for, in the log line. */
  purpose: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Ask again on the same login when the answer is still not here after this long (see `hedged`); the first answer wins. */
  hedgeMs?: number;
}

export interface LeanAnswer {
  text: string;
  modelId: string;
  /** The effort the call ran at, and what its model supports. */
  effort: Effort;
  efforts: readonly Effort[];
  usage: { inputTokens: number; cachedTokens: number; outputTokens: number };
  ms: number;
}

export type LeanServices = Pick<RuntimeServices, 'accounts' | 'catalog' | 'settings' | 'clock' | 'files' | 'paths' | 'log' | 'host' | 'engines' | 'secrets'>;

export interface LeanDeps {
  fetch?: typeof fetch;
  readToken?: (account: Pick<Account, 'provider' | 'home'>) => LoginToken;
  refresh?: (s: LeanServices, account: Account) => Promise<boolean>;
}

/** The effort sent: the asked one (default low) as near as the model supports it. */
const leanEffort = (asked: Effort | undefined, model: ModelInfo): Effort => (nearestEffort(asked ?? 'low', model.efforts) ?? asked ?? 'low') as Effort;

type Part = { type: 'input_text'; text: string } | { type: 'input_image'; image_url: string };

const RANK: Record<ModelInfo['tier'], number> = { local: 0, small: 1, strong: 2, frontier: 3 };
const newestFirst = (a: ModelInfo, b: ModelInfo) => b.model.localeCompare(a.model, 'en', { numeric: true });

/** The model of `tier` among a plan's models: that tier, else the nearest one (the higher of two); the smartest, then the newest. */
export function leanModel(models: readonly ModelInfo[], tier: 'small' | 'strong'): ModelInfo | undefined {
  const away = (model: ModelInfo) => Math.abs(RANK[model.tier] - RANK[tier]);
  return [...models].sort((a, b) => away(a) - away(b) || RANK[b.tier] - RANK[a.tier] || (b.smarts ?? 0) - (a.smarts ?? 0) || newestFirst(a, b))[0];
}

/** The plan logins that may answer now, each with its model, in the accounts' own order. */
function routes(s: LeanServices, tier: 'small' | 'strong'): Array<{ account: Account; model: ModelInfo }> {
  const plans = helperPlans(s);
  if (!plans.size) return [];
  const models = s.catalog.list().filter((model) => model.provider === 'codex' && model.available && isChatModel(model) && !model.functions?.length);
  return s.accounts.candidates('codex').filter((account) => plans.has(account.id) && accountCharge(account) === 'plan').flatMap((account) => {
    const model = leanModel(models.filter((entry) => !entry.accounts.length || entry.accounts.includes(account.id)), tier);
    return model ? [{ account, model }] : [];
  });
}

/** The files as input parts: documents first as text, then the pictures (their copies within `imageMs`); what cannot be read is said in a line. */
export async function leanFiles(s: LeanServices, ids: readonly string[], imageMs: number = LEAN_IMAGE_MS): Promise<Part[]> {
  const parts: Part[] = [];
  const images: Array<{ path: string; mime: string }> = [];
  let documents = 0;
  let chars = LEAN_LIMITS.allDocumentChars;
  const line = (text: string) => parts.push({ type: 'input_text', text: s.secrets.redact(text) });
  for (const id of ids) {
    const file = s.files.get(id);
    if (!file) continue;
    const name = JSON.stringify(file.name);
    if (file.mime.startsWith('image/')) {
      if (images.length >= LEAN_LIMITS.images) { line(`(Picture ${name} is attached too, not shown here.)`); continue; }
      try { images.push({ path: await s.files.local(id), mime: file.mime }); } catch { line(`(Picture ${name} is attached, its bytes are not here.)`); }
      continue;
    }
    const room = Math.min(LEAN_LIMITS.documentChars, chars);
    if (documents >= LEAN_LIMITS.documents || room <= 0) { line(`(File ${name} is attached too, not shown here.)`); continue; }
    let text: string | undefined;
    try { text = await s.files.text(id, room + 1); } catch { /* locked or broken: named below */ }
    if (!text?.trim()) { line(`(File ${name} (${file.mime}) is attached, its content is not readable here.)`); continue; }
    documents++;
    chars -= Math.min(text.length, room);
    line(`Document ${name}:\n${text.slice(0, room)}${text.length > room ? '\n(cut here)' : ''}`);
  }
  for (const image of images.length ? await visionInputs(s, images, imageMs) : []) {
    if (image.type === 'text') { line(image.text); continue; }
    try {
      const bytes = await readFile(image.path);
      if (bytes.byteLength > LEAN_LIMITS.imageBytes) line('(One attached picture is too large to show here.)');
      else parts.push({ type: 'input_image', image_url: `data:${image.mime};base64,${bytes.toString('base64')}` });
    } catch { line('(One attached picture could not be read.)'); }
  }
  return parts;
}

/** The request's body: our system text, our input, no tool. */
export function leanBody(call: Pick<LeanCall, 'system' | 'input' | 'schema' | 'effort'>, model: ModelInfo, files: readonly Part[] = []): Record<string, unknown> {
  return {
    model: model.model,
    instructions: call.system,
    input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: call.input }, ...files] }],
    tools: [],
    store: false,
    stream: true,
    reasoning: { effort: leanEffort(call.effort, model) },
    ...(call.schema ? { text: { format: { type: 'json_schema', name: 'answer', schema: call.schema, strict: false } } } : {}),
  };
}

interface SseEvent {
  type?: string; delta?: string;
  item?: { type?: string; content?: Array<{ type?: string; text?: string }> };
  response?: { usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } };
}

type Said = Pick<LeanAnswer, 'text' | 'usage'>;

/** The answer of the event stream; throws when it failed or ended before `response.completed`. */
export function leanRead(stream: string): Said {
  let deltas = '';
  let items = '';
  for (const row of stream.split(/\r?\n/)) {
    if (!row.startsWith('data:')) continue;
    let event: SseEvent;
    try { event = JSON.parse(row.slice(5)) as SseEvent; } catch { continue; }
    if (event.type === 'response.output_text.delta') deltas += event.delta ?? '';
    else if (event.type === 'response.output_item.done' && event.item?.type === 'message') items += (event.item.content ?? []).map((part) => part.text ?? '').join('');
    else if (event.type === 'response.failed' || event.type === 'response.incomplete' || event.type === 'error') throw new Error(event.type);
    else if (event.type === 'response.completed') {
      const text = deltas || items;
      if (!text.trim()) throw new Error('an answer without text');
      const usage = event.response?.usage;
      return { text, usage: { inputTokens: usage?.input_tokens ?? 0, cachedTokens: usage?.input_tokens_details?.cached_tokens ?? 0, outputTokens: usage?.output_tokens ?? 0 } };
    }
  }
  throw new Error('the answer ended early');
}

/** The plan's windows as the answer's headers report them, so the next call's headroom is current. */
export function leanLimits(headers: Pick<Headers, 'get'>, now: number): AccountLimits | undefined {
  const window = (which: 'primary' | 'secondary') => {
    const used = headers.get(`x-codex-${which}-used-percent`);
    const minutes = Number(headers.get(`x-codex-${which}-window-minutes`));
    const reset = Number(headers.get(`x-codex-${which}-reset-at`));
    return used && minutes > 0 ? { usedPercent: Number(used), windowDurationMins: minutes, ...(reset > 0 ? { resetsAt: reset } : {}) } : undefined;
  };
  const limits = normalizeCodexLimits({ rateLimits: { primary: window('primary'), secondary: window('secondary') } }, now);
  return limits && { ...limits, partial: true };
}

/** One request on one plan login; a rejected login is refreshed once. Throws on every other end. */
async function ask(s: LeanServices, account: Account, model: ModelInfo, body: string, signal: AbortSignal, deps: LeanDeps): Promise<Said> {
  for (let attempt = 0; ; attempt++) {
    const login = (deps.readToken ?? readLoginToken)({ provider: account.provider, home: account.home ?? defaultHome('codex') });
    assertChargeAllowed(s.settings, s.accounts.get(account.id) ?? account, 'helper call', { now: s.clock.now(), model: model.model });
    const response = await (deps.fetch ?? fetch)(LEAN_URL, {
      method: 'POST', redirect: 'error', signal, body,
      headers: {
        Authorization: `Bearer ${login.token}`, 'chatgpt-account-id': login.accountId,
        'Content-Type': 'application/json', Accept: 'text/event-stream', originator: 'autark',
      },
    });
    const limits = leanLimits(response.headers, s.clock.now());
    if (limits) { try { s.accounts.updateLimits(account.id, limits); } catch { /* bookkeeping only */ } }
    if (response.status === 401 && attempt === 0 && await (deps.refresh ?? refreshPlanLogin)(s as RuntimeServices, account)) continue;
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${redactSecrets(text, [login.token, login.accountId]).slice(0, 200)}`);
    return leanRead(text);
  }
}

/**
 * The first answer of `start`, asked again once if the first try is still silent after `hedgeMs` (a hedged request). A try
 * that fails before then is no slow tail: it ends the call at once and the caller's next way takes over. Only the slow tail of
 * the endpoint is cut: measured 09.12.2026 on gpt-6-luna (n=510) the plan's answers took p50 1.3 s and p99 3.3–4.0 s – about
 * 1 % past the call gate's 4 s, with no sign in the connection or the input's size – and a second request seldom lands in the
 * same tail (calls/live/gate.ts GATE_HEDGE_MS). At most two requests; the one that loses is aborted. Throws the caller's
 * abort at once, and the first error when every try failed.
 */
export async function hedged<T>(start: (signal: AbortSignal) => Promise<T>, hedgeMs: number, signal: AbortSignal): Promise<T> {
  const tries: AbortController[] = [];
  return new Promise<T>((resolve, reject) => {
    let live = 0;
    let first: unknown;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (settle: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      for (const t of tries) t.abort();
      settle();
    };
    const onAbort = () => finish(() => reject(signal.reason));
    const launch = () => {
      if (done || tries.length >= 2) return;
      const own = new AbortController();
      tries.push(own);
      live++;
      if (tries.length === 1) timer = setTimeout(launch, hedgeMs);
      start(AbortSignal.any([signal, own.signal])).then(
        (value) => finish(() => resolve(value)),
        (error: unknown) => {
          if (done) return;
          live--;
          first ??= error;
          if (live === 0) finish(() => reject(first)); // the other try, if there is one, may still answer
        },
      );
    };
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    launch();
  });
}

/** Whether a plan login could answer right now (cheap: no network, no file). */
export function leanReady(s: LeanServices, tier: 'small' | 'strong' = 'strong'): boolean {
  try { return routes(s, tier).length > 0; } catch { return false; }
}

/**
 * The decisions this way answers, each with its tier. The endpoint is undocumented, so a job joins only with the owner's
 * yes: the router's picks (07.12.2026) and the call gate's question who is spoken to (08.12.2026: a new kept thread took
 * 2.5–6.2 s, over the gate's limit). The company picture's digest asks leanCodex itself (router/digest-model.ts).
 */
export const LEAN_DECISIONS: ReadonlyMap<string, 'small' | 'strong'> = new Map([['route', 'strong'], ['call gate', 'small']]);

/**
 * Whether a decision of `purpose` goes this way now: a job of LEAN_DECISIONS, a plan login that can answer, and the
 * Decisions use on "auto" – or set to the very model this way would run (owner 08.12.2026: who picks Luna gets the same
 * model, so the same speed). Another model the person picked stays theirs. Cheap: no network, no file.
 */
export function leanDecides(s: LeanServices, purpose: string | undefined): boolean {
  const tier = purpose === undefined ? undefined : LEAN_DECISIONS.get(purpose);
  if (!tier) return false;
  try {
    const ways = routes(s, tier);
    const picked = useValue(s.settings.get().routing, 'decision');
    if (picked === USE_AUTO) return ways.length > 0;
    const name = picked.slice(picked.indexOf(':') + 1);
    return ways.some(({ model }) => model.model === name);
  } catch { return false; }
}

/**
 * The plan's answer to `call`, or undefined when no plan login can give one now (none, little quota left, signed out, a
 * refused or broken request): the caller then asks the decisions model. Only the caller's own `signal` makes it throw.
 */
export async function leanCodex(s: LeanServices, call: LeanCall, deps: LeanDeps = {}): Promise<LeanAnswer | undefined> {
  const started = s.clock.now();
  let ways: ReturnType<typeof routes>;
  try { ways = routes(s, call.tier ?? 'strong'); } catch { return undefined; }
  if (!ways.length) return undefined; // routing/helper-default.ts already says in the log when the plan's quota runs low
  const totalMs = call.timeoutMs ?? LEAN_MS;
  const timeout = AbortSignal.timeout(totalMs); // for all of it, the pictures and the next login included
  const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;
  // the question still goes when its files cannot be prepared
  const files = call.files?.length ? await leanFiles(s, call.files, Math.min(LEAN_IMAGE_MS, Math.ceil(totalMs / 4))).catch(() => []) : [];
  const clean = { ...call, system: s.secrets.redact(call.system), input: s.secrets.redact(call.input) };
  for (const { account, model } of ways) {
    call.signal?.throwIfAborted();
    if (timeout.aborted) break;
    try {
      const body = JSON.stringify(leanBody(clean, model, files));
      const said = call.hedgeMs === undefined ? await ask(s, account, model, body, signal, deps) : await hedged((one) => ask(s, account, model, body, one, deps), call.hedgeMs, signal);
      const answer: LeanAnswer = { ...said, modelId: model.id, effort: leanEffort(call.effort, model), efforts: model.efforts, ms: s.clock.now() - started };
      s.log.info('lean call', { purpose: call.purpose, model: model.id, ...answer.usage, files: files.length, ms: answer.ms });
      return answer;
    } catch (error) {
      call.signal?.throwIfAborted();
      s.log.warn('lean call failed', { purpose: call.purpose, model: model.id, error: error instanceof Error ? error.message : 'unknown' });
    }
  }
  return undefined;
}

/**
 * The lean call as a structured runner of the decisions (decision/llm-fallback.ts): the same prompt and schema as any
 * other way. It throws when the plan gives no answer, so the next way is tried.
 */
export function leanRunner(s: () => LeanServices, deps: LeanDeps = {}): StructuredRunner {
  return async (input) => {
    const answer = await leanCodex(s(), {
      system: input.system, input: input.prompt, files: input.files, schema: input.schema, effort: input.effort,
      purpose: input.purpose, signal: input.signal,
      timeoutMs: input.deadlineMs === undefined ? undefined : Math.min(LEAN_MS, Math.ceil(input.deadlineMs * LEAN_SHARE)),
    }, deps);
    if (!answer) throw new Error('the ChatGPT plan gave no answer');
    return { text: answer.text, by: answer.modelId, effort: answer.effort, efforts: answer.efforts, usage: { inputTokens: answer.usage.inputTokens, cachedInputTokens: answer.usage.cachedTokens, outputTokens: answer.usage.outputTokens } };
  };
}
