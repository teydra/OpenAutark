// Quick decisions on a GitHub Copilot plan: the CLI's headless server (`--headless --stdio`, JSON-RPC with Content-Length, the one its
// SDK starts) answers `decisions.ask` with the plan's own sign-in. A public preview since 12.12.2026, for every Copilot plan.
// Built from the SDK's types; a CLI without the feature names no decision model in `models.list`, and then this stays off.
// Owns: that one process per login, its connection, the translation from and to the shape of OpenAI's /v1/decisions, the rest after
// a refusal. Never: a token or who is signed in, what is asked or how sure is sure enough (moonwalk/quick.ts), a word of it in a log.

import { againIn, PACE } from '../../../shared/flow/again.ts';
import { runCli } from '../../accounts/cli.ts';
import type { Executable } from '../../accounts/executables.ts';
import type { Lease } from '../../system/supervisor.ts';
import { isRecord } from '../shared.ts';
import { atLeast, frame, QUOTA_TIMEOUT_MS, type QuotaDeps } from './quota.ts';

/** The first version whose headless server is known to answer without opening a sign-in (as for the quota). */
const SINCE = [1, 0, 80] as const;
/** The process ends by itself so long after the last question. */
export const DECISIONS_IDLE_MS = 5 * 60_000;
/** A CLI without decision models is asked again after this long: it may have been updated. */
export const DECISIONS_ABSENT_MS = 60 * 60_000;
/** What `decisions.ask` allows as its own deadline. */
const DEADLINE = { least: 250, most: 30_000, usual: 3_000 };
const MAX_BYTES = 1024 * 1024;
const OWNER = 'copilot-decisions';

/** The decision model of a plan, asked in the shape of OpenAI's /v1/decisions. */
export interface PlanDecisions {
  /** Starts the connection where it is not there yet; returns at once. */
  warm(): void;
  /** Whether a question can go out right now. */
  ready(): boolean;
  /** The answer, or undefined where the connection is not open or the request is larger than the model takes. Rejects when it failed. */
  ask(body: Record<string, unknown>, signal?: AbortSignal, timeoutMs?: number): Promise<Record<string, unknown> | undefined>;
}

interface Limits { maxQuestions: number; minOptions: number; maxOptions: number; maxRequestBytes: number }
interface Model { id: string; limits: Limits }
interface Pending { resolve(value: unknown): void; reject(error: Error): void }

/** An error the server answered with; `kind` is its category (`rateLimited`, `timeout`, ...). */
class DecisionError extends Error {
  readonly kind: string;
  readonly retryAfterMs?: number;
  constructor(kind: string, retryAfterMs?: number) { super(`Copilot decision: ${kind}`); this.kind = kind; this.retryAfterMs = retryAfterMs; }
}

const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const most = (value: unknown): number => (typeof value === 'number' && value > 0 ? value : 0);

/** The model for quick presses among `models.list`: Luna, else the plan's default, else the first. */
export function decisionModel(listed: unknown): Model | undefined {
  const models = records(isRecord(listed) ? listed.decisionModels : undefined).filter(({ id, limits }) => typeof id === 'string' && isRecord(limits));
  const found = models.find(({ id }) => /luna/i.test(String(id))) ?? models.find(({ isDefault }) => isDefault === true) ?? models[0];
  if (!found) return undefined;
  const limits = found.limits as Record<string, unknown>;
  return { id: String(found.id), limits: {
    maxQuestions: most(limits.maxQuestions), minOptions: most(limits.minOptions), maxOptions: most(limits.maxOptions), maxRequestBytes: most(limits.maxRequestBytes),
  } };
}

/** `body` (OpenAI's shape) as the parameters of `decisions.ask`; undefined where the model does not take that much. */
export function toCopilot(body: Record<string, unknown>, { id, limits }: Model, timeoutMs = DEADLINE.usual): Record<string, unknown> | undefined {
  const asked = records(body.questions);
  if (!asked.length || asked.length > limits.maxQuestions) return undefined;
  const questions = asked.map((one) => (one.type === 'choice'
    ? { kind: 'choice', name: one.name, instructions: one.instructions, options: records(one.choices).map(({ value, description }) => ({ value, ...(description ? { description } : {}) })) }
    : { kind: 'boolean', name: one.name, instructions: one.instructions }));
  if (questions.some(({ options }) => options && (options.length < limits.minOptions || options.length > limits.maxOptions))) return undefined;
  const params = { model: id, context: { kind: 'text', text: body.input }, questions, timeoutMs: Math.min(Math.max(timeoutMs, DEADLINE.least), DEADLINE.most) };
  return Buffer.byteLength(JSON.stringify(params)) > limits.maxRequestBytes ? undefined : params;
}

/** The answer of `decisions.ask` in OpenAI's shape. A tie is no choice: its confidence is 0. */
export function fromCopilot(result: unknown): Record<string, unknown> {
  const { answers, usage } = isRecord(result) ? result : {};
  return {
    answers: records(answers).map(({ kind, name, probability, value, tied, confidence, probabilities }) => {
      if (kind === 'boolean') return { type: 'predicate', name, probability };
      if (kind === 'choice') return { type: 'choice', name, choice: value, confidence: tied === true ? 0 : confidence, probabilities };
      return { type: 'refusal', name };
    }),
    ...(isRecord(usage) ? { usage: { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens } } : {}),
  };
}

/** The JSON-RPC messages in a stream of `Content-Length` frames, handed on one by one. False once it holds more than it may. */
function frames(onMessage: (message: Record<string, unknown>) => void): (chunk: Buffer) => boolean {
  let rest = Buffer.alloc(0);
  return (chunk) => {
    rest = Buffer.concat([rest, chunk]);
    for (;;) {
      const head = /Content-Length: *(\d+)[^]*?\r\n\r\n/i.exec(rest.toString('latin1'));
      const from = head ? head.index + head[0].length : 0, to = from + Number(head?.[1] ?? 0);
      if (!head || rest.length < to) return rest.length <= MAX_BYTES && to - from <= MAX_BYTES;
      const text = rest.subarray(from, to).toString('utf8');
      rest = rest.subarray(to);
      let message: unknown;
      try { message = JSON.parse(text); } catch { continue; }
      if (isRecord(message)) onMessage(message);
    }
  };
}

/** One running server: its requests by number, and its end. */
class Connection {
  model?: Model;
  private readonly lease: Lease;
  private readonly pending = new Map<number, Pending>();
  private last = 0;
  private ended = false;
  private readonly onEnd: (connection: Connection) => void;

  constructor(exe: Executable, deps: QuotaDeps, onEnd: (connection: Connection) => void) {
    this.onEnd = onEnd;
    this.lease = deps.supervisor.spawn({
      command: exe.command, args: [...exe.prefixArgs, '--headless', '--no-auto-update', '--stdio'], owner: OWNER, kind: 'light', cwd: deps.cwd,
      env: { ...deps.env, COPILOT_CLI_ENABLED_FEATURE_FLAGS: 'DECISIONS_API' }, stdio: ['pipe', 'pipe', 'ignore'],
      idleMs: DECISIONS_IDLE_MS, onIdle: () => this.end(),
    });
    const { child } = this.lease;
    child.once('error', () => this.end());
    child.once('close', () => this.end());
    child.stdin?.on('error', () => this.end());
    const read = frames((message) => this.take(message));
    child.stdout?.on('data', (chunk: Buffer) => { if (!this.ended && !read(chunk)) this.end(); });
    this.lease.touch();
  }

  request(method: string, params: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
    if (this.ended || signal?.aborted) return Promise.reject(new DecisionError(this.ended ? 'closed' : 'cancelled'));
    this.lease.touch();
    const id = ++this.last;
    return new Promise((resolve, reject) => {
      const settle = (done: () => void) => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); this.pending.delete(id); done(); };
      const cancel = () => settle(() => reject(new DecisionError('cancelled')));
      const timer = setTimeout(() => settle(() => reject(new DecisionError('timeout'))), timeoutMs);
      timer.unref?.();
      signal?.addEventListener('abort', cancel, { once: true });
      this.pending.set(id, { resolve: (value) => settle(() => resolve(value)), reject: (error) => settle(() => reject(error)) });
      this.send({ id, method, params });
    });
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const one of [...this.pending.values()]) one.reject(new DecisionError('closed'));
    this.onEnd(this);
    void this.lease.release();
  }

  private send(message: Record<string, unknown>): void { this.lease.child.stdin?.write(frame({ jsonrpc: '2.0', ...message })); }

  private take(message: Record<string, unknown>): void {
    if (typeof message.method === 'string') { // the server may ask its host something; there is nothing here to answer with
      if (message.id !== undefined) this.send({ id: message.id, error: { code: -32601, message: 'Method not found' } });
      return;
    }
    const waiting = this.pending.get(Number(message.id));
    if (!waiting) return;
    if (!isRecord(message.error)) return waiting.resolve(message.result);
    const { kind, retryAfterMs } = isRecord(message.error.data) ? message.error.data : {};
    waiting.reject(new DecisionError(typeof kind === 'string' ? kind : 'unknown', typeof retryAfterMs === 'number' ? retryAfterMs : undefined));
  }
}

/** The decisions of the plan `exe` is signed in to. Nothing starts before `warm`. */
export function planDecisions(exe: Executable, deps: QuotaDeps): PlanDecisions {
  const now = deps.now ?? Date.now;
  let connection: Connection | undefined;
  let opening = false, known = false, tries = 0, until = 0;

  const rest = (error: unknown) => {
    const { kind, retryAfterMs } = error instanceof DecisionError ? error : { kind: 'unknown', retryAfterMs: undefined };
    if (kind === 'cancelled' || kind === 'timeout') return; // late once is not broken: whoever asks counts those
    until = now() + againIn(++tries, PACE.work, retryAfterMs);
  };

  const connect = async () => {
    known ||= atLeast((await runCli(deps.supervisor, exe, ['--version'], { env: deps.env, cwd: deps.cwd, timeoutMs: QUOTA_TIMEOUT_MS, maxBytes: 64 * 1024, owner: OWNER })).stdout, SINCE);
    if (!known) { until = now() + DECISIONS_ABSENT_MS; return; }
    const started = new Connection(exe, deps, (ended) => { if (connection === ended) connection = undefined; });
    try {
      started.model = decisionModel(await started.request('models.list', {}, QUOTA_TIMEOUT_MS));
    } catch (error) { started.end(); throw error; }
    if (started.model) connection = started;
    else { until = now() + DECISIONS_ABSENT_MS; started.end(); }
  };

  return {
    warm() {
      if (connection || opening || now() < until) return;
      opening = true;
      // an opening that hangs is no late answer: it rests like every other failure
      void connect().catch((error: unknown) => rest(error instanceof DecisionError && error.kind === 'timeout' ? undefined : error)).finally(() => { opening = false; });
    },
    ready: () => connection !== undefined && now() >= until,
    async ask(body, signal, timeoutMs = DEADLINE.usual) {
      const at = connection;
      const params = at?.model && now() >= until ? toCopilot(body, at.model, timeoutMs) : undefined;
      if (!at || !params) return undefined;
      try {
        const answer = fromCopilot(await at.request('decisions.ask', params, Number(params.timeoutMs) + 500, signal));
        tries = 0;
        return answer;
      } catch (error) { rest(error); throw error; }
    },
  };
}
