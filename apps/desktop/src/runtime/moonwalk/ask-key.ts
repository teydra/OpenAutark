// One Moonwalk question over an Anthropic API key: one streamed request, read while it is being written.
// The engine for keys (engines/http/anthropic.ts) carries a whole agent turn; a job's step needs less and other things: the
// cache on the standing text and on the newest message (the steps before it are then read for a tenth of the price), an answer
// of limited length, no thinking for the smallest question, and the tokens so far when a request breaks in the middle.
// Owns: the request's shape and what its events mean. Never: chooses the account, sends again, or lets the key into an error or a log.

import type { AccountService, Clock, SettingsService } from '../contracts.ts';
import { WorkforceError, type WorkforceErrorData } from '../../shared/errors.ts';
import type { TokenUsage } from '../models/pricing.ts';
import { assertChargeAllowed } from '../accounts/paid-lock.ts';
import { endpointFor, HttpEngineError, postJson, readSse, turnError, type FetchFn } from '../engines/http/common.ts';
import { streamFetch } from '../engines/http/base.ts';
import { declinedError, isRecord, num } from '../engines/shared.ts';
import type { MoonSeat } from './ask-seats.ts';
import type { MoonQuestion } from './types.ts';

/** The longest answer when the question names none, in tokens. */
export const MAX_ANSWER = 1200;

/** How one try ended. No `error`: the model answered; `cut` says the length limit ended it, so its last line may be half. */
export interface MoonTry { cut?: boolean; error?: WorkforceErrorData; stop: 'done' | 'interrupted' | 'error' | 'limit'; usage?: TokenUsage }

/** What the try has used so far, readable while it still runs: a try that is given up is paid for all the same. */
export interface MoonUsed { usage?: TokenUsage }

export interface KeyDeps { accounts: Pick<AccountService, 'apiKey'>; settings: SettingsService; clock: Clock; fetch?: FetchFn }

/** A payment card's number was stored as the key: refused before anything was sent (engines/http/base.ts reads it the same way). */
const isCardKeyRefusal = (error: unknown): error is WorkforceError => error instanceof WorkforceError && error.details?.keyRefused === true;

const CACHE = { cache_control: { type: 'ephemeral' } };

function body(seat: MoonSeat, question: MoonQuestion): Record<string, unknown> {
  const last = question.messages.length - 1;
  return {
    model: seat.model.model,
    max_tokens: question.max ?? MAX_ANSWER,
    stream: true,
    system: [{ type: 'text', text: question.system, ...CACHE }],
    messages: question.messages.map(({ role, content }, at) => ({ role, content: [{ type: 'text', text: content, ...(at === last ? CACHE : {}) }] })),
    ...(seat.effort === 'none' ? { thinking: { type: 'disabled' } } : { output_config: { effort: seat.effort } }),
  };
}

export async function sendByKey(deps: KeyDeps, seat: MoonSeat, question: MoonQuestion, feed: (delta: string) => void, signal: AbortSignal, used: MoonUsed): Promise<MoonTry> {
  try {
    const url = `${endpointFor(seat.account)}/messages`;
    const key = await deps.accounts.apiKey(seat.account.id);
    if (!key) throw new HttpEngineError({ code: 'unavailable', message: 'Add an API key for this connection.', details: { sent: false } });
    // The setting and the account as they are at the moment of sending: a switch since the choice counts.
    assertChargeAllowed(deps.settings, seat.account, 'helper call', { now: deps.clock.now(), model: seat.model.model, work: true });
    const response = await postJson(deps.fetch ?? streamFetch, url, { 'anthropic-version': '2023-06-01', 'x-api-key': key }, body(seat, question), signal);
    const reason = await read(response, feed, used);
    if (reason === 'refusal') throw new HttpEngineError(declinedError(undefined));
    return { stop: 'done', usage: used.usage, cut: reason === 'max_tokens' };
  } catch (error) {
    if (isCardKeyRefusal(error)) return { stop: 'error', error: { code: 'unavailable', message: error.message, details: { keyRefused: true, sent: false } } };
    return { ...turnError(error, signal), usage: used.usage };
  }
}

/** Reads the stream to its end and returns why the model stopped. A stream without that reason was cut off on the way. */
async function read(response: Response, feed: (delta: string) => void, used: MoonUsed): Promise<string> {
  let reason: string | undefined;
  for await (const { data } of readSse(response)) {
    if (!isRecord(data)) continue;
    if (data.type === 'message_start') {
      const u = isRecord(data.message) && isRecord(data.message.usage) ? data.message.usage : {};
      const cacheReadTokens = num(u.cache_read_input_tokens) ?? 0;
      const cacheWriteTokens = num(u.cache_creation_input_tokens) ?? 0;
      used.usage = { inputTokens: (num(u.input_tokens) ?? 0) + cacheReadTokens + cacheWriteTokens, outputTokens: 0, cacheReadTokens, cacheWriteTokens };
    } else if (data.type === 'content_block_delta') {
      const delta = isRecord(data.delta) ? data.delta : {};
      if (delta.type === 'text_delta' && typeof delta.text === 'string') feed(delta.text);
    } else if (data.type === 'message_delta') {
      const out = isRecord(data.usage) ? num(data.usage.output_tokens) : undefined;
      if (out !== undefined && used.usage) used.usage = { ...used.usage, outputTokens: out };
      if (isRecord(data.delta) && typeof data.delta.stop_reason === 'string') reason = data.delta.stop_reason;
    } else if (data.type === 'error') {
      const type = isRecord(data.error) ? data.error.type : undefined;
      if (type === 'rate_limit_error') throw new HttpEngineError({ code: 'rate_limited', message: 'The usage limit of this account was reached.' });
      throw new HttpEngineError({ code: 'unavailable', message: 'The provider is overloaded. Retry later.' });
    }
  }
  if (!reason) throw new HttpEngineError({ code: 'unavailable', message: 'The connection to the model was lost.' });
  return reason;
}
