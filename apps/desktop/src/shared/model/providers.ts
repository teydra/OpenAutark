// Provider model: engines, accounts (many plans per provider), model catalog, routing, usage.
// Owns: shapes for "who can run which model with which effort on which account", and each provider's name.
// Never: holds tokens or API keys (accounts reference encrypted secrets or CLI homes only).

import type { ModelUse } from './models-uses.ts';

// 'acp': any agent that speaks the Agent Client Protocol (runtime/engines/acp/).
export type EngineId = 'codex' | 'claude' | 'openai' | 'anthropic' | 'compatible' | 'fake' | 'acp';

export type ProviderId =
  | 'codex' // ChatGPT/Codex plan via official Codex CLI
  | 'claude' // Claude plan via official Claude Code CLI
  | 'openai' // OpenAI API key
  | 'anthropic' // Anthropic API key
  | 'openrouter'
  | 'google' // Gemini API (OpenAI-compatible endpoint)
  | 'xai'
  | 'deepseek'
  | 'ollama'
  | 'lmstudio'
  | 'llamacpp'
  | 'vllm'
  | 'compatible' // any other OpenAI-compatible endpoint
  | 'gemini-cli' // Gemini plan (Google sign-in) via the official Gemini CLI on the ACP engine (PR8)
  | 'antigravity' // Google account (free or a Google AI plan) via the official Antigravity CLI's `agy acp` on the ACP engine
  | 'copilot' // GitHub Copilot plan via the official Copilot CLI on the ACP engine (PR8)
  | 'kimi-cli' // Kimi Code membership via the official Kimi Code CLI on the ACP engine (B-044)
  | 'grok-cli' // SuperGrok or X Premium+ via xAI's official Grok Build CLI on the ACP engine (#28, Autark-Plus)
  | 'groq' // B-058: Groq API key (OpenAI-compatible: chat, /audio/transcriptions, /models) on the compatible engine
  | 'elevenlabs' // B-058: ElevenLabs API key – media only (speech, music, sound effects; runtime/media/providers), no chat engine
  | 'fal' // B-058: fal.ai API key – media only (video, music, sound effects; queue API), no chat engine
  | 'decision-api'; // a connection on the decision protocol (settings.json providers, runtime/decision/systemone.ts): no chat engine, Decisions only

/** The provider of a connection on the decision protocol. */
export const DECISION_PROVIDER = 'decision-api';

/**
 * The one table of provider names: a new account's default label (runtime accounts/service-shape.ts) and the provider's name
 * in the UI (ui/settings/providers.ts). A plan's names the installed program. Stored rows keep their label, so after a
 * change here the old name reads as the person's own (plan-names.ts isDefaultLabel). The setup's plan buttons have their own words.
 */
export const PROVIDER_NAMES: Record<ProviderId, string> = {
  codex: 'Codex', claude: 'Claude Code', openai: 'OpenAI API', anthropic: 'Anthropic API', openrouter: 'OpenRouter',
  google: 'Gemini API', xai: 'xAI API', deepseek: 'DeepSeek API', ollama: 'Ollama', lmstudio: 'LM Studio', llamacpp: 'llama.cpp', vllm: 'vLLM',
  compatible: 'Custom server', 'gemini-cli': 'Gemini CLI', antigravity: 'Google Antigravity', copilot: 'Copilot CLI',
  'kimi-cli': 'Kimi Code', groq: 'Groq API', elevenlabs: 'ElevenLabs', fal: 'fal.ai', // B-058
  'grok-cli': 'Grok Build', // #28 (Autark-Plus)
  'decision-api': 'Decision API',
};

export type Effort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * The sources of the model table whose own scores the feed carries (scripts/model-priors/sources.mts ids). Artificial
 * Analysis is not one of them: its index only goes into the averages (21.12.2026, Stanislaus: the feed publishes no AA column).
 */
export const SCORE_SOURCES = ['epoch', 'arena', 'swerebench', 'deepswe', 'llmbenchmark'] as const;
export type ScoreSource = (typeof SCORE_SOURCES)[number];
/** The tests whose dollars per agent task, solved or not, the model table carries; each is its own scheme (task set, provider, method). */
export const COST_TESTS = ['arena', 'swerebench', 'deepswe'] as const;
export type CostTest = (typeof COST_TESTS)[number];

/**
 * 20.12.2026: one model's row of the model table (scripts/model-priors/table.mts): Artificial Analysis' index (via
 * OpenRouter), Epoch ECI, Arena's agent sessions, SWE-rebench and DeepSWE put on one 0–100 scale and averaged; costs are
 * benchmark figures, not a forecast.
 */
export interface ModelScores {
  /** All its tests together, each skill (general, agent work, coding) one vote. */
  overall: number;
  /** The general tests with exact answers together (Artificial Analysis, Epoch); below 0 under the end of the scale. */
  intelligence?: number;
  /** The effort the scores belong to, where a source states it. */
  effort?: Effort;
  /** The same scores at the model's other measured efforts, highest effort first. */
  efforts?: Array<{ effort: Effort; overall: number; intelligence?: number }>;
  /** What one step up in effort is worth against the usual one, per test ("medium → max: +5 points for 5.2× the cost in Arena …"). */
  note?: string;
  /** Each open source's own score on the table's scale. */
  by: Partial<Record<ScoreSource, number>>;
  /**
   * USD per agent task, solved or not, in the named test's own dollars: compare only inside one test (21.12.2026, Stanislaus:
   * one column, one scheme). A feed from before it carries Arena's alone as `costs`; priors.ts reads that as Arena's.
   */
  taskCosts: Array<{ test: CostTest; effort?: Effort; dollars: number }>;
  /** USD per solved task, in the named test's own dollars: compare only inside one test. */
  solved: Array<{ test: ScoreSource; effort?: Effort; dollars: number }>;
  /** Arena (people's votes): the rating people's blind votes between two answers give it (Arena text leaderboard with style control). */
  votes?: number;
  /** Where Arena ranks it first of all models, board by board ("agent; text with style control: french"); one table cell. */
  firsts?: string;
}

/** 'env' (PR5): a provider key read from this PC's environment variable `Account.envVar`, never stored. */
export type AccountAuth = 'cli' | 'api_key' | 'env' | 'local' | 'none';

/** 'unreachable' (09.12.2026): a server on this PC (Ollama …) that does not answer at all – not running; no routing, no models, until a check finds it again. */
export type AccountState = 'ok' | 'needs_login' | 'cooling' | 'error' | 'disabled' | 'unknown' | 'unreachable' | 'key_refused';

/** 10.12.2026 (task 24.4.82): `Account.checkMessage` of a key that is not there any more (catalog entry or variable gone) – then 'needs_login' means missing, not refused. */
export const KEY_GONE = 'The saved key is gone.';
/** The same for a connection whose check found no key at all (engines/http/base.ts). */
export const KEY_MISSING = 'Add an API key for this connection.';

/**
 * 11.12.2026: whether `account` is switched on and is one of the accounts that serve `model` (its provider; when the catalog names
 * accounts, one of them). Signed-out, cooling or failing accounts still serve it – they come back; off ones do not. The one rule
 * for "a model has an account": the router (routing/router.ts, pins.ts) and the composer's model chip both call it.
 */
export function servesModel(account: Pick<Account, 'id' | 'provider' | 'enabled' | 'state'>, model: Pick<ModelInfo, 'provider' | 'accounts'>): boolean {
  return account.enabled && account.state !== 'disabled' && account.provider === model.provider && (!model.accounts.length || model.accounts.includes(account.id));
}

/** The provider refused this connection's key: nothing helps but a new one (routing, the waiting banner and Settings say it). */
export function keyRefused(account: { auth: string; state: string; checkMessage?: string }): boolean {
  return account.state === 'key_refused' && (account.auth === 'api_key' || account.auth === 'env');
}

/**
 * 08.12.2026 (Sara's student test; Vera: the runtime is the only clock): what account.sign_in_failed says when the
 * runtime ended a plan sign-in that never finished – after its own wait (the real duration), or when the CLI quit.
 * 11.12.2026 (a tester, Konrad): a mail link opened after the stop lands on the browser's "connection failed" page with nothing
 * pointing back, so the line itself says to start again and use the new link.
 */
export const signInStopped = (ms: number): string => `Sign-in stopped after waiting ${Math.round(ms / 60_000)} minutes. Press Start again and use the new link – an older link no longer works.`;
export const SIGN_IN_ENDED = 'The sign-in closed before it finished.';

export interface LimitWindow {
  name: string; // "5h", "weekly", "monthly", "weekly-opus" …
  windowMinutes: number;
  usedPercent: number; // 0..100
  resetsAt?: number; // epoch ms
}

/** B-044: one banked reset (Codex RateLimitResetCredit, status 'available'); it restores the 5-hour and weekly windows. */
export interface ResetCredit {
  id: string; // opaque provider id (account/rateLimitResetCredit/consume creditId)
  title?: string;
  expiresAt?: number; // epoch ms; undefined = does not expire or unknown
}

/** B-044: the banked resets of a plan (Codex `rateLimitResetCredits`): the count, and details when the provider sent them. */
export interface LimitResets {
  available: number;
  /** Available credits, soonest expiry first; undefined when the provider sent only the count. */
  credits?: ResetCredit[];
}

export interface AccountLimits {
  windows: LimitWindow[];
  readAt: number;
  /** When each explicitly account-wide quota window was observed by a provider limit reader. Untagged/legacy windows are not proof for prepaid fallback. */
  accountWideReadAt?: Record<string, number>;
  stale?: boolean;
  /** B-044: banked resets (Codex only; absent = never reported). */
  resets?: LimitResets;
  /** 21.11.2026: a reading of one window only (Claude's rate_limit_event) – merging keeps the others; any other reading
   *  lists every account-wide window the plan has, so one it no longer sends (a plan without a 5-hour limit) is gone. Never stored. */
  partial?: true;
  /** 30.11.2026 (feedback 3EF84743): the provider said calls run on paid extra usage (Claude Code: isUsingOverage) – until
   *  then (the window's reset, else five hours). With paid use off the plan waits (runtime/accounts/paid-lock.ts). */
  overageUntil?: number;
}

export interface Account {
  id: string;
  provider: ProviderId;
  label: string; // "Codex · work", "Claude Max · personal"
  auth: AccountAuth;
  home?: string; // CODEX_HOME / CLAUDE_CONFIG_DIR (isolated per account), or base URL for HTTP
  baseUrl?: string;
  secretId?: string; // encrypted API key reference
  envVar?: string; // auth 'env' (PR5): the variable's name (ENV_KEY_PROVIDERS) – its value is never stored or sent
  state: AccountState;
  plan?: string; // "plus", "pro", "max" … (from official status output)
  email?: string; // shown only to the user
  limits?: AccountLimits;
  coolingUntil?: number;
  priority: number; // lower = preferred
  enabled: boolean;
  detected: boolean; // found from an existing login on this PC
  deviceId?: string; // which PC this account lives on (undefined = home)
  /** B-083: an API key whose organisation holds the API credits a plan includes (Claude Max/Ultra, ChatGPT Pro/Business):
   *  prepaid and lost at the end of each billing month, so routing uses it like a plan while they last (charge.ts). */
  credits?: boolean;
  /** #504: this PC's owner attested that the exact direct Anthropic key uses credits and cannot bill.
   * Effective read bit only. It is an attestation, not provider enforcement. */
  prepaidOnly?: boolean;
  /** 17.11.2026: a plan (Claude Code, Codex) whose owner allows the provider's extra usage once its window is used up (Claude
   *  "usage credits", ChatGPT "credits" – switched on at the provider, billed by it): routing keeps the account instead of
   *  waiting for the reset, behind every plan that has quota left (runtime/accounts/candidates.ts inOverage). Off until the
   *  person switches it on; an account whose provider has not enabled it fails its turn and waits as before. */
  extraUsage?: boolean;
  /** 17.11.2026: a plan login that stays on this PC – its row and its login files do not travel to the company's other PCs (device sync,
   *  runtime/devices/sync/tables.ts). What "Use" on a found login starts with ("Only on this PC"); the person's switch in the account row
   *  changes it either way. Absent: shared with the company's PCs, as every account was before. */
  thisPcOnly?: boolean;
  /** 06.12.2026: why the account switched itself off (enabled false) – a provider refused the plan (a payment problem, no
   *  valid licence). Shown with the switch in Settings › Models and app.status; the next turn that succeeds on it clears it. */
  hold?: AccountHold;
  /** 07.12.2026: while state is 'error', why the last check on this PC failed ("Claude Code is not installed.") – one
   *  short line without addresses or user names (runtime/accounts/failure.ts checkReason). Per PC: it is not synced. */
  checkMessage?: string;
  /** 2.1.118: a plan login's place among the logins of its kind, which picks its colour (0: the kind's own; ui/lib/plan-ink.ts).
   *  Given once and synced (runtime/accounts/tones.ts). */
  tone?: number;
  /** 22.12.2026 (2.1.112): the key a person entered here themselves (charge.ts keyOf: catalog entry or variable name, never its
   *  value). Agents' work runs on exactly that key without paid use on (charge.ts enteredKey). Set by the person's add, new key or
   *  switching on, ended by their switching off (rpc/handlers/providers.ts); absent for every other key, and for one from before this. */
  personKey?: string;
  createdAt: number;
  checkedAt?: number;
}

/**
 * 10.12.2026: why a provider refused a plan – the words of every place that names it (engines/billing.ts, the to-do,
 * app.status, Settings). `name` heads the to-do, `chip` is Settings' short word, `state` the status line, `reason` completes
 * "refused … for", `fix` is the whole sentence that says what the person does.
 */
export const PLAN_REFUSALS = {
  payment: { name: 'Payment problem', chip: 'payment problem', state: 'payment problem (billing)', reason: 'a payment problem', fix: 'Fix the payment with the provider, then switch it on again in Settings › Models.' },
  licence: { name: 'No valid licence', chip: 'no licence', state: 'no valid licence for this account', reason: 'lack of a valid licence for this account', fix: 'Sign in with an account that has a licence, or ask whoever manages it, then switch it on again in Settings › Models.' },
  // CEO 20.12.2026 (7-3.6): "⚠ Verification Required" was posted as the agent's whole answer – the provider wants the person
  // to verify the account, so it holds like a licence and says what to do.
  verify: { name: 'Verification required', chip: 'verify account', state: 'the provider asks to verify this account', reason: 'a verification the provider requires', fix: 'Open the provider\'s page or app, complete the verification, then switch it on again in Settings › Models.' },
} as const;
export type PlanRefusal = keyof typeof PLAN_REFUSALS;

/**
 * 06.12.2026: a hold the app set by itself – since when and the provider's own words (one line, no address). `reason`
 * 'billing' is the one hold for a plan the provider refused; `why` says what for (absent: a payment problem).
 */
export interface AccountHold { reason: 'billing'; why?: Exclude<PlanRefusal, 'payment'>; since: number; message?: string }

/** The words for `hold`; a `why` this version does not know (a newer PC's, synced) reads as a payment problem. */
export function holdRefusal(hold: AccountHold): (typeof PLAN_REFUSALS)[PlanRefusal] {
  return PLAN_REFUSALS[hold.why ?? 'payment'] ?? PLAN_REFUSALS.payment;
}

export interface ModelCaps {
  vision?: boolean;
  audioIn?: boolean;
  tools?: boolean;
  computerUse?: boolean;
  structuredOutput?: boolean;
  contextTokens?: number;
  outputTokens?: number;
  /** What settings.json says this model is for (a model entry's `uses`, or the use that names it) – its name need not tell. */
  uses?: readonly ModelUse[];
}

/** B-078 (D16): a model's API list price in USD per 1M tokens – curated (model-priors.json) or from the keyless OpenRouter list. */
export interface ModelPrice {
  inputPerM: number;
  outputPerM: number;
  source: 'priors' | 'feed';
}

export interface ModelInfo {
  id: string; // `${provider}:${model}` e.g. "codex:gpt-6.1-sol", "claude:claude-opus-5-5"; a connection of settings.json: `${its id}:${model}`
  provider: ProviderId;
  model: string; // provider model id
  name: string; // display name
  engine: EngineId;
  efforts: Effort[]; // supported, normalized
  defaultEffort?: Effort;
  caps: ModelCaps;
  tier: 'local' | 'small' | 'strong' | 'frontier';
  /** Addition (R3-R): relative marginal price 0..1 (curated priors, else the daily OpenRouter list price, else tier
   * default; 0 for local runtimes). Subscription discounts are applied by the router per account. */
  relCost?: number;
  /** B-078 (D16): overall capability 0..100 (curated priors); undefined when the priors do not rate the model. */
  smarts?: number;
  /** 20.12.2026: the model table's row (the daily feed, scripts/model-priors/table.mts); undefined when it has no row for the model. */
  scores?: ModelScores;
  /** 08.12.2026: our own practice line for the model ("Good for: … Not for: …", the priors' note). */
  note?: string;
  /** B-078 (D16): the API list price (curated, else the daily OpenRouter list); undefined when unknown. */
  price?: ModelPrice;
  /** Category → prior strength in [-1, 1] (curated priors + learned outcomes). */
  strengths: Record<string, number>;
  available: boolean; // at least one healthy account can run it
  accounts: string[]; // account ids that can run it
  /** Addition (FN1): media functions this specialist serves (it is never routed for chat). */
  functions?: ModelFunction[];
  /** B-083: the id of the newest model of the same family when this one is an older version of it (catalog order,
   *  models/order.ts – such models stand below the current ones). Absent: this is its family's newest. */
  newer?: string;
  /** F05: where it runs, as the person reads it – "Codex", "Claude Code", "OpenRouter", or a connection's own id or
   *  known service name (models/catalog-merge.ts sourceLabel). Optional: an older runtime's catalog has none. */
  source?: string;
}

/** Agent/chat level preference. Router stays inside these bounds. */
export interface ModelPolicy {
  pin?: string; // the agent's model, set by the person or itself (model.set); undefined = the company default, else the best connected
  /** B-083: who set the start model last and when (a person's choice on the agent page names that person). */
  pinBy?: { name: string; at: number; self?: boolean };
  effort?: Effort; // fixed effort
  account?: string; // the account the agent chose to run on (model.set); used while it can run the model
  floorTier?: ModelInfo['tier'];
  ceilingTier?: ModelInfo['tier'];
  costMode?: 'economy' | 'balanced' | 'best';
  prefer?: string[]; // model ids preferred
  avoid?: string[]; // model ids to avoid
}

export interface RouteDecision {
  modelId: string;
  engine: EngineId;
  accountId: string;
  effort: Effort;
  category: string;
  reason: string; // short human-readable explanation ("video animation · Opus strongest prior")
  by: 'pin' | 'rules' | 'decision-model' | 'fallback' | 'previous';
  alternatives: string[]; // next candidates (failover order)
  /** B-083: the temperature this turn asks for (the agent's own request); undefined = the model's own. */
  temperature?: number;
}

export interface UsageSummary {
  accountId: string;
  provider: ProviderId;
  label: string;
  /** B-078 (D17): the plan's short name for the rail (shared/model/plan-names.ts: a label of the person's own, else the e-mail's local part). */
  name?: string;
  /** 2.1.118: Account.tone – the login's own colour (ui/lib/plan-ink.ts). */
  tone?: number;
  active: boolean; // the plan its provider uses first right now (accounts/candidates.ts)
  weeklyRemainingPercent?: number; // the month's share where `limits` names a month and no week (plan-quota.ts longWindow)
  weeklyResetsAt?: number;
  limits?: AccountLimits;
}

/**
 * A CLI sign-in not used here yet. Only the person's Use makes an account.
 * A known source company is named; profile-wide homes have no single owning company.
 * Declined sign-ins stay available at the bottom of My plans.
 */
export interface FoundLogin {
  key: string; // opaque: what accounts.useFound and accounts.declineFound take
  provider: ProviderId;
  where: 'this-pc' | 'other-company';
  company?: string;
  email?: string;
  declined?: true;
}

/** What fetching a CLI into Autark's Linux on a phone takes, in MB: over the network, and kept on the phone. */
export interface CliDownload { fetchMb: number; keepMb: number }
/** Task 2.1.101: measured 22.12.2026 (Claude Code 2.1.354, Codex 0.179.0, arm64), for the question before the first install on a phone. */
export const PHONE_CLI_DOWNLOADS: Readonly<Partial<Record<ProviderId, CliDownload>>> = { claude: { fetchMb: 160, keepMb: 330 }, codex: { fetchMb: 155, keepMb: 415 } };
/** A CLI on its way into a phone's Linux (event 'account.installing'): bytes so far and in all (0: not known yet), then how it ended. */
export interface CliInstalling { provider: ProviderId; state: 'downloading' | 'unpacking' | 'done' | 'failed'; done: number; total: number; error?: string }

/** `clis[].download`: this runtime is on a phone and the program is not there – the person is asked before it is fetched. */
export interface DetectionReport {
  // `dismissed` (PR5): the person removed this login or server – detection no longer adds it ("Add again").
  clis: Array<{ provider: 'codex' | 'claude' | 'gemini-cli' | 'antigravity' | 'copilot' | 'kimi-cli' | 'grok-cli'; path?: string; version?: string; loggedIn?: boolean; method?: string; dismissed?: boolean; download?: CliDownload }>;
  localServers: Array<{ provider: 'ollama' | 'lmstudio' | 'llamacpp' | 'vllm'; baseUrl: string; models: string[]; dismissed?: boolean }>;
  envKeys: string[]; // names of provider env vars that are set (never values; ENV_KEY_PROVIDERS)
  found?: FoundLogin[]; // 17.11.2026: plan logins offered, not adopted (FoundLogin); absent in an old report
  tailscale?: { running: boolean; dnsName?: string };
  /** Task 2.1.101: this runtime is Autark's Linux on a phone – of the plan programs only those in PHONE_CLI_DOWNLOADS run there. */
  phone?: true;
  checkedAt: number;
}

// ------------------------------------------------------------------ provider keys in the environment (PR5)

/**
 * The one env → provider table: the key variables detection reports (names only), what
 * accounts.add {envVar} accepts and what Settings offers to use. OLLAMA_API_KEY is only reported (a local Ollama server needs no key).
 */
export const ENV_KEY_PROVIDERS: Readonly<Record<string, ProviderId>> = {
  OPENAI_API_KEY: 'openai', ANTHROPIC_API_KEY: 'anthropic', OPENROUTER_API_KEY: 'openrouter', GEMINI_API_KEY: 'google',
  GOOGLE_API_KEY: 'google', XAI_API_KEY: 'xai', DEEPSEEK_API_KEY: 'deepseek', OLLAMA_API_KEY: 'ollama',
  GROQ_API_KEY: 'groq', ELEVENLABS_API_KEY: 'elevenlabs', FAL_KEY: 'fal', // B-058
};

/** B-058: providers with media models only (runtime/media/providers adapters) – no chat engine, never an agent turn. */
export const MEDIA_ONLY_PROVIDERS: readonly ProviderId[] = ['elevenlabs', 'fal'];

/** The provider a key variable keys; undefined for any other name (prototype names included). */
export function envKeyProvider(name: string): ProviderId | undefined {
  return Object.hasOwn(ENV_KEY_PROVIDERS, name) ? ENV_KEY_PROVIDERS[name] : undefined;
}

// ------------------------------------------------------------------ function models (FN1)

/** Media functions served by specialist models: speech to text, text to speech, image, video, music, sound effects (B-058). */
export const MODEL_FUNCTIONS = ['stt', 'tts', 'image', 'video', 'music', 'sound'] as const;
export type ModelFunction = (typeof MODEL_FUNCTIONS)[number];

/** Settings value of a media use (routing.<fn>, shared/model/models-uses.ts) that turns it off. */
export const FUNCTION_OFF = 'off';

/**
 * Models for a media function, best first: the Settings choice (the use routing.<fn>) while it is
 * available and serves fn, then every other available specialist for fn, cheapest (local) first.
 * 'off' → none; 'auto' or unset → no choice. A choice that does not serve fn is ignored.
 * Pure: the runtime resolver (models/functions.ts) and the dictation's download note share it.
 */
export function functionCandidates(fn: ModelFunction, setting: string | undefined, models: readonly ModelInfo[]): Array<{ model: ModelInfo; source: 'settings' | 'auto' }> {
  if (setting === FUNCTION_OFF) return [];
  if (setting === 'auto') setting = undefined;
  const serving = models.filter((model) => model.available && Boolean(model.functions?.includes(fn)));
  // the id, the older "<provider>:<model>" of a connection that now names itself, or a bare model name
  const chosen = setting ? serving.find((model) => model.id === setting) ?? serving.find((model) => `${model.provider}:${model.model}` === setting) ?? serving.find((model) => model.model === setting) : undefined;
  const rest = serving.filter((model) => model !== chosen).sort((a, b) => (a.relCost ?? 1) - (b.relCost ?? 1));
  return [...(chosen ? [{ model: chosen, source: 'settings' as const }] : []), ...rest.map((model) => ({ model, source: 'auto' as const }))];
}

/** Whether `account` is the login this PC found in its CLI's default home (a Codex one runs on a copy in its own home). */
export function foundHere(account: Pick<Account, 'provider' | 'auth' | 'home' | 'detected'>): boolean {
  return account.auth === 'cli' && (account.home === undefined || (account.provider === 'codex' && account.detected));
}

// ------------------------------------------------------------------ plan CLIs on the ACP engine (PR8)

/** The plan CLIs Autark installs itself (accounts.install; AF-024 (Autark-Plus): Gemini CLI through npm; #28: Grok Build, and Kimi Code). */
export const INSTALLABLE_CLIS = ['claude', 'codex', 'gemini-cli', 'antigravity', 'grok-cli', 'kimi-cli'] as const;
export type InstallableCli = (typeof INSTALLABLE_CLIS)[number];

/** Gemini CLI, Google Antigravity, GitHub Copilot CLI, Kimi Code and Grok Build: plan accounts that run on the generic ACP engine (runtime/engines/acp/providers.ts). */
export const ACP_PLAN_PROVIDERS: readonly ProviderId[] = ['gemini-cli', 'antigravity', 'copilot', 'kimi-cli', 'grok-cli'];

/**
 * An ACP plan: one sign-in per PC in the CLI's default home (Gemini CLI, Kimi Code and Grok Build: also isolated
 * homes per account – B-044, #28). Account selection treats it as a plan (every signed-in one takes
 * turns, accounts/candidates.ts). Which of them say how much is left: plan-roles.ts readsUsage (isPlanProvider stays
 * Codex/Claude Code).
 */
export function isAcpPlan(provider: ProviderId): boolean {
  return ACP_PLAN_PROVIDERS.includes(provider);
}

/** Providers without an OpenAI-compatible /audio/transcriptions (plans, CLIs, media-only APIs; Google's answers 404 there,
 *  12.12.2026): their models hear, where they can, as a chat turn (runtime decision/listener.ts). */
export const NO_TRANSCRIPTION: ReadonlySet<string> = new Set(['codex', 'claude', 'anthropic', 'google', 'gemini-cli', 'antigravity', 'copilot', 'kimi-cli', 'grok-cli', 'elevenlabs', 'fal']);
