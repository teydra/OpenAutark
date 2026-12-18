// Owns: the latest request and its feed adapter. Never: reads a session log or stores a credential.
// One last main-lane request per agent. Only the redacted snapshot enters storage and the normal owner-PC feed.
// No provider headers, attachment bytes or guesses from an engine transcript. Phones read via the secure owner RPC.
// A provider request ('http') is kept as sent. An engine with a session of its own ('engine') is handed only the new turn, so
// its row is built from the app's own records: the tools it was offered, the prompt, and each turn of the same session with
// its journaled work (CEO 18.12.2026: what the model really has). It is whole in itself: linked PCs have no run journal of it.
import { readFileSync } from 'node:fs';
import type { ContextPart } from '../../shared/api/methods.ts';
import { engineInput, isEngineContext, type ContextTool, type ContextTurn, type ContextWork, type EngineContext } from '../../shared/text/context-text.ts';
import type { RunItem } from '../../shared/model/runs.ts';
import type { RuntimeServices } from '../contracts.ts';
import { Refused, type Kind } from '../devices/sync/kinds/kind.ts';
import { KvRepo } from '../store/kv.ts';
import { cutText, deviceOf } from '../tools/outputs.ts';

const NS = 'model_request';
const LIMIT = 2_000_000; // leave room in a feed page for its preceding rows and JSON framing
const LONG_TEXT = 20_000; // a single text's share once dropping older items was not enough

/** What the app handed over besides the request: the offered tools and the engine's session; `resumed`: it has earlier turns. */
export interface EngineOffer { tools: readonly ContextTool[]; session?: string; resumed: boolean }
type Capture = { agentId: string; runId: string; model: string; modelName?: string; engine: string; at: number; boundary: 'engine' | 'http'; body: unknown; offer?: EngineOffer };
/** The stored row: `session`, `seq` (the run's journal up to this request) and `open` (its turn still runs) stay in the runtime. */
type Row = ContextPart & { session?: string; seq?: number; open?: boolean };

const bytes = (text: string): number => Buffer.byteLength(JSON.stringify(text));

function redacted(s: RuntimeServices, body: unknown): string {
  // Redact before JSON escaping (including newlines and quotes in secret values), and before any clipping.
  return JSON.stringify(body, (key, value: unknown) => {
    if (typeof value !== 'string') return value;
    if (/^(data|file_data|encrypted_content|dataBase64|authorization|api_key|access_token)$/i.test(key) || /^data:.*?;base64,/i.test(value)) return '[redacted]';
    return s.secrets.redact(value);
  });
}

const isPrompt = (item: unknown): boolean => ['system', 'developer'].includes((item as { role?: string } | null)?.role ?? '');

function shorten(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.length <= LONG_TEXT ? value
      : `${value.slice(0, LONG_TEXT / 2)}\n… [${(value.length - LONG_TEXT).toLocaleString('en')} characters left out here] …\n${value.slice(-LONG_TEXT / 2)}`;
  }
  if (Array.isArray(value)) return value.map(shorten);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shorten(inner)]));
  return value;
}

/** Too long for a row: the oldest turns or messages go first (counted in left_out), then the middle of very long texts; tools and prompt stay. */
function fit(text: string): { text: string; cut?: true } {
  let size = bytes(text);
  if (size <= LIMIT) return { text };
  const body = JSON.parse(text) as Record<string, unknown>;
  let dropped = 0;
  for (const key of ['earlier', 'messages', 'input', 'work']) {
    const items = body[key];
    if (!Array.isArray(items) || (key === 'input' && isEngineContext(body))) continue;
    const keep: unknown[] = [];
    items.forEach((item, i) => {
      // The newest item stays; an engine's earlier turns may all go.
      if (size > LIMIT * 0.9 && !isPrompt(item) && (key === 'earlier' || i < items.length - 1)) { size -= bytes(JSON.stringify(item)); dropped++; } else keep.push(item);
    });
    body[key] = keep;
  }
  if (dropped) body.left_out = (typeof body.left_out === 'number' ? body.left_out : 0) + dropped;
  let short = JSON.stringify(body);
  if (bytes(short) > LIMIT) short = JSON.stringify(shorten(body));
  return { text: bytes(short) > LIMIT ? text.slice(-LIMIT / 4) : short, cut: true };
}

function parsed(text: string): EngineContext | undefined {
  try { const body: unknown = JSON.parse(text); return isEngineContext(body) ? body : undefined; } catch { return undefined; }
}

/** A result's text as the model had it: past the journal's cap from the stored blob, cut the way it was cut for the model. */
function resultText(s: RuntimeServices, data: Record<string, unknown>): string {
  const output = data.output as { content?: Array<{ text?: string }> } | string | undefined;
  const kept = typeof output === 'string' ? output : output?.content ? output.content.map((part) => part.text ?? '[image]').join('\n') : String(data.preview ?? data.summary ?? '');
  const stored = (blob: string) => { const file = s.files!.path(blob); return { file, text: s.secrets.redact(readFileSync(file, 'utf8')) }; };
  try {
    if (typeof data.outputBlob === 'string') {
      const { text } = stored(data.outputBlob);
      try { const whole = JSON.parse(text) as { content?: Array<{ text?: string }> }; if (Array.isArray(whole?.content)) return whole.content.map((part) => part.text ?? '[image]').join('\n'); } catch { /* plain text */ }
      return text;
    }
    const blobs = Array.isArray(data.blobIds) ? data.blobIds as string[] : [];
    if (blobs.length === 1 && output && typeof output === 'object' && output.content?.length === 1) { const { file, text } = stored(blobs[0]!); return cutText(text, file, deviceOf(s.numbers)); }
  } catch { /* no longer stored: the journal's own copy */ }
  return kept;
}

function planText(steps: unknown): string {
  return (Array.isArray(steps) ? steps : []).map((step: unknown) => {
    if (!step || typeof step !== 'object') return `- ${String(step)}`;
    const v = step as Record<string, unknown>;
    return `- ${String(v.text ?? v.step ?? v.title ?? v.content ?? '')}${v.status ? ` (${String(v.status)})` : ''}`;
  }).join('\n');
}

/** What the agent did in a run after the journal's item `after`, in order, each call with its result. */
function workOf(s: RuntimeServices, runId: string, after: number): ContextWork[] {
  const rows: RunItem[] = s.runs.items(runId).filter((row) => row.seq > after);
  const results = new Map(rows.filter((row) => row.kind === 'tool_result').map((row) => [String(row.data.callId), row.data]));
  return rows.flatMap((row): ContextWork[] => {
    const { data } = row;
    if (row.kind === 'tool_call') {
      const result = results.get(String(data.callId));
      return [{ kind: 'call', name: row.name ?? 'tool', args: typeof data.args === 'string' ? data.args : JSON.stringify(data.args ?? {}), ...(result ? { result: resultText(s, result), ...(typeof result.ok === 'boolean' ? { ok: result.ok } : {}) } : {}) }];
    }
    if (row.kind === 'reasoning') return typeof data.summary === 'string' && data.summary.trim() ? [{ kind: 'thought', text: data.summary }] : [];
    if (row.kind === 'plan') return [{ kind: 'plan', text: planText(data.steps) }];
    if (row.kind !== 'note') return [];
    if (data.commentary === true && typeof data.text === 'string') return [{ kind: 'update', text: data.text }];
    if (data.compacted === 'engine') return [{ kind: 'compacted', text: "The engine summarized everything above this point. Its summary isn't known here." }];
    const said = data.said ?? (data.relayed ? data.text : undefined);
    return typeof said === 'string' ? [{ kind: 'said', text: said }] : [];
  });
}

/** The row's work: from the journal while this PC has it, with the answer the row keeps; else as the row holds it. */
function rowWork(s: RuntimeServices, row: Row, context: EngineContext): ContextWork[] {
  let live: ContextWork[] = [];
  try { live = workOf(s, row.runId, row.seq ?? 0); } catch { /* the row's own copy */ }
  return live.length ? [...live, ...context.work.filter((work) => work.kind === 'answer')] : context.work;
}

/** After the engine summarized its session the model no longer has the turns before it. */
function sinceCompaction(turns: ContextTurn[]): ContextTurn[] {
  for (let i = turns.length - 1; i >= 0; i--) {
    const at = turns[i]!.work.findLastIndex((work) => work.kind === 'compacted');
    if (at >= 0) return [{ input: [], work: turns[i]!.work.slice(at) }, ...turns.slice(i + 1)];
  }
  return turns;
}

const ADDS: Record<string, string> = {
  claude: "Claude Code adds short system lines and notes of its own and the text of its built-in tools; they aren't known here.",
  codex: "Codex adds its own tools (shell, file edits) and short instructions; their text isn't known here.",
  fake: '',
};
const ADDS_OTHER = "This engine adds its own system prompt and tools; their text isn't known here.";

function engineContext(s: RuntimeServices, meta: Pick<Capture, 'engine'>, body: unknown, offer: EngineOffer, last: Row | undefined): EngineContext | undefined {
  const given = engineInput(body);
  if (!given) return undefined;
  const before = offer.resumed && last?.boundary === 'engine' && last.engine === meta.engine && last.session === offer.session ? parsed(last.text) : undefined;
  const earlier = before ? sinceCompaction([...before.earlier, { input: before.input, work: last!.open ? rowWork(s, last!, before) : before.work }]) : []; // open: a restart cut that turn off, its work is only in the journal
  const compacted = earlier[0]?.work[0]?.kind === 'compacted';
  const gap = compacted ? undefined : before ? before.gap : offer.resumed ? "Earlier turns of this session aren't recorded here. The model has them." : undefined;
  // Claude Code replays a session's first system prompt; an ACP agent got it with the session's first prompt only.
  const system = meta.engine === 'claude' || !given.system ? before?.system ?? given.system : given.system;
  const unknown = ADDS[meta.engine] ?? ADDS_OTHER;
  const out = compacted ? undefined : (before as { left_out?: number } | undefined)?.left_out;
  return {
    context: 1, tools: offer.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
    ...(given.builtIn ? { builtIn: given.builtIn } : {}), ...(unknown ? { unknown } : {}), ...(system ? { system } : {}), ...(gap ? { gap } : {}),
    ...(out ? { left_out: out } : {}), earlier, input: given.input, work: [],
  };
}

const lastSeq = (s: RuntimeServices, runId: string): number => s.runs.items(runId).reduce((seq, row) => Math.max(seq, row.seq), 0);

function save(s: RuntimeServices, agentId: string, row: Row): void {
  new KvRepo(s.db).set(NS, agentId, row, row.at);
  s.bus.emit('agent.request', { id: agentId });
}

export function recordModelRequest(s: RuntimeServices, { agentId, body, offer, ...meta }: Capture): void {
  const last = new KvRepo(s.db).get<Row>(NS, agentId);
  const context = meta.boundary === 'engine' && offer ? engineContext(s, meta, body, offer, last) : undefined;
  // What was left out of this session before is still missing now.
  const cut = last?.cut && context?.earlier.length && context.earlier[0]!.work[0]?.kind !== 'compacted';
  save(s, agentId, {
    ...meta, ...(cut && { cut }), ...fit(redacted(s, context ?? body)),
    ...(context ? { open: true, seq: lastSeq(s, meta.runId), ...(offer!.session ? { session: offer!.session } : {}) } : {}),
  });
}

/** The engine named its fresh session while the turn runs: the next turn of that session goes on from this row, also after a restart. */
export function bindModelRequest(s: RuntimeServices, agentId: string, runId: string, session: string): void {
  const kv = new KvRepo(s.db);
  const row = kv.get<Row>(NS, agentId);
  if (row?.open && row.runId === runId && row.session !== session) kv.set(NS, agentId, { ...row, session }, row.at);
}

/** The turn ended: its work and answer join the row, so a linked PC and the next turn have them. */
export function finishModelRequest(s: RuntimeServices, { agentId, runId, session, answer, at }: { agentId: string; runId: string; session?: string; answer?: string; at: number }): void {
  const row = new KvRepo(s.db).get<Row>(NS, agentId);
  if (!row?.open || row.runId !== runId) return;
  const { open: _open, cut, ...rest } = row;
  const context = parsed(row.text);
  if (!context) return save(s, agentId, { ...rest, ...(cut && { cut }) }); // too long to keep whole: only its end is here
  const work = [...rowWork(s, row, context), ...(answer?.trim() ? [{ kind: 'answer' as const, text: answer }] : [])];
  save(s, agentId, { ...rest, ...(cut && { cut }), ...fit(redacted(s, { ...context, work })), ...(session ? { session } : {}), at: Math.max(at, row.at) });
}

export function modelRequest(s: RuntimeServices, id: string, summary = false): ContextPart[] {
  const row = new KvRepo(s.db).get<Row>(NS, id);
  if (!row) return [];
  const { session: _session, seq: _seq, open, ...part } = row;
  if (summary) return [{ ...part, text: '' }];
  // A running turn's work so far, from this PC's journal (its own masked copy).
  const context = open ? parsed(part.text) : undefined;
  const work = context ? rowWork(s, row, context) : [];
  return [work.length ? { ...part, ...fit(redacted(s, { ...context, work })) } : part];
}

export function modelRequestKind(s: RuntimeServices): Kind {
  const kv = new KvRepo(s.db);
  return {
    name: NS, events: [['agent.request', false]],
    keys: () => kv.list(NS).map(row => row.key),
    has: id => kv.has(NS, id),
    read(id) {
      const row = kv.get<Row>(NS, id);
      if (!row) return undefined;
      const { session: _session, seq: _seq, open: _open, ...part } = row;
      return part;
    },
    write(id, row) {
      if (typeof row.text !== 'string' || typeof row.runId !== 'string' || typeof row.model !== 'string' || typeof row.engine !== 'string'
        || typeof row.at !== 'number' || (row.boundary !== 'http' && row.boundary !== 'engine')) throw new Refused('Invalid model request');
      const { text, runId, model, modelName, engine, at, boundary, cut } = row;
      kv.set(NS, id, { text, runId, model, ...(typeof modelName === 'string' && { modelName }), engine, at, boundary, ...(cut === true && { cut }) }, row.at);
    },
    drop: id => { kv.delete(NS, id); },
    emit: id => s.bus.emit('agent.request', { id }),
  };
}
