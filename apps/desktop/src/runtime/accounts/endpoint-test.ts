// "Test" in the API key form (B-044, accounts.test): before an endpoint is saved, its models are listed and one tiny chat
// turn runs on the model a chat would take (accounts/test-turn.ts), through the engine its provider uses, with a throwaway
// account. A listed model is no proof: a key can list and still refuse every message (10.12.2026). The key – typed, or the
// value behind a handle `secret://<id>` – lives only in `keys` (AccountService.apiKey reads it) for this one call.
// A turn that costs money runs while paid use is on, or for the person's own click on Test (`allowPaid`, kept nowhere);
// else the answer says no message was sent (accounts/paid-lock.ts).
// Owns: the throwaway account and the user-safe answer. Never: stores the key or the account, logs either, or echoes
// more of a provider's body than its error message (engines/http/common.ts postJson, redacted).

import { randomUUID } from 'node:crypto';
import os from 'node:os';
import type { Account, EngineId, ProviderId } from '../../shared/model/providers.ts';
import type { Engine, EngineModel, EngineTurnResult } from '../engines/types.ts';
import { endpointFor, HttpEngineError, LOCAL_PROVIDERS } from '../engines/http/common.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { engineFor } from './candidates.ts';
import { handleId, handleValue, mustFit, type SecretPort } from './connect.ts';
import { paidAllowed, paidCause, type PaidSettings } from './paid-lock.ts';
import { testTurn, TRY_TIMEOUT_MS } from './test-turn.ts';
import type { ChatModel } from '../routing/test-model.ts';

export interface EndpointTestInput { provider: ProviderId; baseUrl?: string; apiKey?: string; allowPaid?: boolean }

/** `answered`: the model that answered the test message; `untried`: none was sent, it costs money and paid use is off. */
export interface EndpointTestResult { models: string[]; answered?: string; untried?: 'paid' }

export interface EndpointTestDeps {
  engine(id: EngineId): Engine;
  /** Throwaway account id → its key while the test runs (AccountService.apiKey reads it). */
  keys: Map<string, string>;
  /** Reads the value behind a handle. */
  secrets: Pick<SecretPort, 'read'>;
  now(): number;
  /** Demo/test mode: the fake engine serves 'compatible' (as for accounts). */
  demo?: boolean;
  settings?: PaidSettings;
  /** The model a chat would take on this account (routing/test-model.ts); none: the first one listed. */
  chatModel?(account: Account, listed: readonly EngineModel[]): Promise<ChatModel | undefined>;
  timeoutMs?: number;
}

const HTTP_ENGINES: ReadonlySet<EngineId> = new Set<EngineId>(['openai', 'anthropic', 'compatible']);
/** At most this many model ids come back (the form shows the count and a few names). */
export const TEST_MODELS = 200;
/** At most this many models are asked while the provider refuses them one by one (a free Gemini key: each of its Pro models). */
const TEST_TRIES = 8;
/** A server on this PC loads its model first, which can take minutes on a small one. */
const LOCAL_TIMEOUT_MS = 180_000;
const KEY_REFUSED = 'Check that your API key has access to this model and your API account has enough credit, or try another key.';
const KEY_LIMITED = 'Wait a moment and try again, or check your API limits and credit with the provider.';

/** `as`: the agent that asks – its handle is resolved as that agent (a refusal ends the test before anything is sent); absent: the person's own Test. */
export async function testEndpoint(input: EndpointTestInput, deps: EndpointTestDeps, as?: string): Promise<EndpointTestResult> {
  const engineId = engineFor(input.provider);
  if (!engineId || !HTTP_ENGINES.has(engineId)) throw new WorkforceError('bad_request', 'Only an API endpoint can be tested.');
  const baseUrl = input.baseUrl?.trim() || undefined;
  try { endpointFor({ provider: input.provider, baseUrl }); }
  catch (error) { throw new WorkforceError('bad_request', error instanceof Error ? error.message : 'Enter a valid server URL.'); }
  const key = handleId(input.apiKey) ? await handleValue(input.apiKey!, deps.secrets, as) : input.apiKey?.trim().slice(0, 4096) || undefined;
  mustFit(key, { provider: input.provider, baseUrl }); // before anything is sent
  const local = LOCAL_PROVIDERS.has(input.provider);
  const account: Account = {
    id: `test_${randomUUID()}`, provider: input.provider, label: 'Test', auth: local ? 'local' : key ? 'api_key' : 'none', baseUrl,
    state: 'unknown', priority: 0, enabled: true, detected: false, createdAt: deps.now(),
  };
  if (key) deps.keys.set(account.id, key);
  try {
    const engine = deps.engine(deps.demo && input.provider === 'compatible' ? 'fake' : engineId);
    const listed = await engine.listModels(account).catch((error: unknown) => {
      throw new WorkforceError('unavailable', error instanceof HttpEngineError ? error.data.message : 'The server did not answer with a model list.');
    });
    const models = listed.map((model) => model.model).slice(0, TEST_MODELS);
    if (!listed.length) return { models };
    if (!input.allowPaid && !paidAllowed(deps.settings) && paidCause(account, deps.now()) !== undefined) return { models, untried: 'paid' };
    const timeoutMs = deps.timeoutMs ?? (local ? LOCAL_TIMEOUT_MS : TRY_TIMEOUT_MS);
    // 24.1.86: a model refused for this key (gone, no quota) says nothing about the key – a chat goes on with the next one, so does Test
    for (let rest = listed, tries = 1; ; tries++) {
      const target = await deps.chatModel?.(account, rest) ?? { model: rest[0].model, effort: rest[0].defaultEffort ?? rest[0].efforts[0] ?? 'low' };
      const signal = AbortSignal.timeout(timeoutMs);
      const result = await engine.run(testTurn({ account, model: target.model, effort: target.effort, cwd: os.tmpdir(), signal, onEvent: () => {}, explain: true }, deps.now(), true));
      if (signal.aborted) throw new WorkforceError('unavailable', `${target.model} did not answer within ${Math.max(1, Math.round(timeoutMs / 1000))} s – try again in a moment.`);
      if (result.stop === 'done' && result.text.trim()) return { models, answered: target.model };
      const others = rest.filter((model) => model.model !== target.model);
      if (result.error?.details?.modelGone !== true || tries >= TEST_TRIES || !others.length) throw new WorkforceError('unavailable', failedText(target.model, result, Boolean(key) && !local));
      rest = others;
    }
  } finally {
    deps.keys.delete(account.id);
  }
}

/** Why the first chat message would fail: what to do, then the provider's own words (our fixed message where no key is at stake). */
function failedText(model: string, result: EngineTurnResult, keyed: boolean): string {
  const error = result.error;
  if (!error) return `${model} answered the test message with nothing – try again in a moment.`;
  const said = typeof error.details?.providerSaid === 'string' ? error.details.providerSaid : undefined;
  const advice = !keyed ? error.message
    : error.code === 'rate_limited' ? KEY_LIMITED
    : error.code === 'forbidden' || error.code === 'bad_request' ? KEY_REFUSED : error.message;
  const refused = keyed && (error.code === 'forbidden' || error.code === 'bad_request' || !!said);
  const outcome = refused ? 'the provider rejected' : 'Autark could not complete';
  return `The model list loaded, but ${outcome} a test message to ${model}. ${advice}${said ? ` The provider said: “${said}”` : ''}`;
}
