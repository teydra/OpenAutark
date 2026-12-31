// A recording heard by the ChatGPT plan's own hearing model in ONE direct request (2.1.114): the lean Responses call
// (engines/lean-codex.ts) with the recording as input_audio, instead of a whole Codex turn. Measured 22.12.2026 with
// gpt-6.3-astra at low effort: 8.5 s of speech in 4.1 s, 871 tokens in and 92 out – a Codex turn reads its own tools and
// instructions first. The login is picked as a dictation picks it (plan-transcribe.ts), not by the router: which models work
// for the agents is another question than who writes down what the person says. So a plan at its reserve still hears the
// person's dictation and says who spoke (PlanUse 'dictation'); for an agent's reading of a recording it does not.
// Only ever the preferred way, as every lean call: without a plan that hears, or after any failure, the listener goes on.
// One end is no failure: OpenAI's filter stopped the answer (AnswerBlocked). The same request then goes to no other login and
// no other model; each one is a log line with the filter's name, so the log shows how often it happens.
// The same request asks whose turn at one microphone it is (planVoices, shared/voice/voices.ts); that has no second way.
// Owns: the plan's hearing model, that request, the order of the two ways. Never: the prompt or the checks of the answer
// (shared/voice/retake-prompt.ts, voices.ts), a pay-per-use key, or a word of a recording in the log.

import { readFile } from 'node:fs/promises';
import type { RuntimeServices } from '../contracts.ts';
import type { Account, ModelInfo } from '../../shared/model/providers.ts';
import { accountCharge } from '../../shared/model/charge.ts';
import { paidCause } from '../accounts/paid-lock.ts';
import type { PlanUse } from '../../shared/model/plan-reserve.ts';
import type { VoicesAnswer, VoicesAsk } from '../../shared/voice/voices.ts';
import { pcm16Wav } from '../../shared/voice/wav.ts';
import { listenOptions, strongestFirst, type Listener, type ListenInput } from '../decision/listener.ts';
import { AUDIO_INPUT_BYTES, audioFormat } from '../engines/http/base.ts';
import { AnswerBlocked, askLean, leanBody, type LeanDeps, type LeanServices } from '../engines/lean-codex.ts';
import { LISTEN_TIMEOUT_MS } from './listen-transcribe.ts';

/** Whose voice it was matters for the next lines, not a minute later (2.5–4.7 s measured, 22.12.2026). */
const VOICES_TIMEOUT_MS = 30_000;

type Hears = Pick<RuntimeServices, 'accounts' | 'catalog' | 'settings'>;

const runsOn = (model: ModelInfo, account: Pick<Account, 'id' | 'provider'>): boolean =>
  model.provider === account.provider && (!model.accounts.length || model.accounts.includes(account.id));

/** The strongest model that hears on this plan login, or undefined when none does. */
export function planHearingModel(s: Hears, account: Pick<Account, 'id' | 'provider'>): ModelInfo | undefined {
  try { return strongestFirst(listenOptions(s, 'stt').models.filter((model) => runsOn(model, account)))[0]; } catch { return undefined; }
}

/** The plan logins that may hear now for `use`, each with its model, in the accounts' own order. None whose included quota is
 *  gone: hearing never runs into paid extra use, also where paid use is allowed. */
function ways(s: Hears & Pick<RuntimeServices, 'clock'>, avoid: readonly string[], use?: PlanUse): Array<{ account: Account; model: ModelInfo }> {
  return s.accounts.candidates('codex', undefined, use).filter((account) => account.provider === 'codex' && accountCharge(account) === 'plan' && !avoid.includes(account.id))
    .flatMap((account) => { const model = planHearingModel(s, account); return model && paidCause(account, s.clock.now(), model.model) !== 'extra_usage' ? [{ account, model }] : []; });
}

/** One log line per stopped answer: the filter's name, never a word of the recording. */
const blocked = (s: LeanServices, purpose: string, model: ModelInfo, error: AnswerBlocked, ms: number): void =>
  s.log.warn('lean call blocked', { purpose, model: model.id, filter: error.filters.join(', '), ms });

/** What the plan's hearing model heard, or undefined: no plan login hears now, the recording is no WAV of its size, or every try failed. Throws AnswerBlocked. */
async function planHeard(s: LeanServices, input: ListenInput, deps: LeanDeps, use?: PlanUse): Promise<Awaited<ReturnType<Listener>> | undefined> {
  if (audioFormat(input.audio.mime, input.audio.name) !== 'wav') return undefined;
  let open: ReturnType<typeof ways>;
  try { open = ways(s, input.avoid ?? [], use); } catch { return undefined; }
  if (!open.length) return undefined;
  const sound = await readFile(input.audio.path);
  input.signal?.throwIfAborted();
  if (sound.length > AUDIO_INPUT_BYTES) return undefined;
  const audio = { type: 'input_audio' as const, audio_url: `data:audio/wav;base64,${sound.toString('base64')}` };
  const said = { system: s.secrets.redact(input.system), input: s.secrets.redact(input.prompt), effort: input.effort };
  const timeout = AbortSignal.timeout(LISTEN_TIMEOUT_MS);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;
  for (const { account, model } of open) {
    const started = s.clock.now();
    try {
      const heard = await askLean(s, account, model, JSON.stringify(leanBody(said, model, [audio])), signal, deps);
      s.log.info('lean call', { purpose: 'hearing', model: model.id, ...heard.usage, ms: s.clock.now() - started });
      return { text: heard.text, modelId: model.id, accountId: account.id, paid: false };
    } catch (error) {
      input.signal?.throwIfAborted();
      if (error instanceof AnswerBlocked) { blocked(s, 'hearing', model, error, s.clock.now() - started); throw error; }
      s.log.warn('lean call failed', { purpose: 'hearing', model: model.id, error: error instanceof Error ? error.message : 'unknown' });
      if (timeout.aborted) return undefined;
    }
  }
  return undefined;
}

/** Whose turns these are, asked on the first plan login that answers; its words and names stay out of the log. */
export async function planVoices(s: LeanServices, ask: VoicesAsk, signal: AbortSignal, deps: LeanDeps = {}): Promise<VoicesAnswer> {
  let open: ReturnType<typeof ways>;
  try { open = ways(s, [], 'dictation'); } catch { return 'none'; }
  if (!open.length) return 'none';
  const parts = ask.pieces.flatMap((piece) => [
    { type: 'input_text' as const, text: piece.text },
    { type: 'input_audio' as const, audio_url: `data:audio/wav;base64,${Buffer.from(pcm16Wav([piece.pcm])).toString('base64')}` },
  ]);
  const said = { system: ask.system, input: s.secrets.redact(ask.input), schema: ask.schema, effort: 'low' as const };
  const until = AbortSignal.any([signal, AbortSignal.timeout(VOICES_TIMEOUT_MS)]);
  for (const { account, model } of open) {
    const started = s.clock.now();
    try {
      const heard = await askLean(s, account, model, JSON.stringify(leanBody(said, model, parts)), until, deps);
      s.log.info('lean call', { purpose: 'speakers', model: model.id, ...heard.usage, ms: s.clock.now() - started });
      return { text: heard.text };
    } catch (error) {
      if (signal.aborted) return 'failed';
      if (error instanceof AnswerBlocked) { blocked(s, 'speakers', model, error, s.clock.now() - started); return 'failed'; }
      s.log.warn('lean call failed', { purpose: 'speakers', model: model.id, error: error instanceof Error ? error.message : 'unknown' });
      if (until.aborted) return 'failed';
    }
  }
  return 'failed';
}

/** `listener` behind the direct request: it hears what the plan's own model did not – unless a filter stopped that answer (AnswerBlocked). */
export function planFirst(s: LeanServices, listener: Listener, deps: LeanDeps = {}, use?: PlanUse): Listener {
  return async (input) => {
    const heard = await planHeard(s, input, deps, use).catch((error: unknown) => { if (error instanceof AnswerBlocked) throw error; return undefined; });
    input.signal?.throwIfAborted();
    return heard ?? listener(input);
  };
}