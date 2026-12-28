// Owns: the latest request and its feed adapter. Never: reads a session log or stores a credential.
// One last main-lane request per agent. Only the redacted snapshot enters storage. The company's other PCs get which request it
// was and which PC holds it, not its text (CEO 23.12.2026: "nicht immer zu allen Geräten streamen"): they ask for that when a
// person opens the view (context/context-ask.ts).
// No provider headers, attachment bytes or guesses from an engine transcript. Phones read via the secure owner RPC.
// A provider request ('http') is kept as sent: the app's own API calls, and what Claude Code and Codex write down themselves
// (engines/claude/bodies.ts, engines/codex/recording.ts). An engine that doesn't hand out its request ('engine': ACP agents, a
// Claude Code or Codex that writes none) is handed only the new turn, so its row is the app's own record: the tools it was
// offered under the names it gives them, the prompt, and each turn of the same session with its journaled work (CEO
// 18.12.2026: what the model really has) – and the row says that it is one and what is missing. It is whole in itself:
// linked PCs have no run journal of it.
import { readFileSync } from 'node:fs';
import type { ContextPart } from '../../shared/api/methods.ts';
import { engineInput, isEngineContext, type ContextTurn, type ContextWork, type EngineContext } from '../../shared/text/context-text.ts';
import type { RunItem } from '../../shared/model/runs.ts';
import { isSecretName } from '../../shared/secrets/secret-names.ts';
import type { RuntimeServices } from '../contracts.ts';
import { selfId } from '../devices/sync/home.ts';
import { Refused, type Kind } from '../devices/sync/kinds/kind.ts';
import { isScriptCall } from '../engines/code-mode.ts';
import { HUB_SERVER, toWireName } from '../engines/shared.ts';
import { KvRepo } from '../store/kv.ts';
import { cutText, deviceOf, outputPath } from '../tools/outputs.ts';

const NS = 'model_request';
const LIMIT = 2_000_000; // leave room in a feed page for its preceding rows and JSON framing
const SHARES = [20_000, 5_000, 1_000, 200]; // a single text's share once dropping older items was not enough: the first that fits

/**
 * What the app handed over besides the request: the offered tools and the engine's session; `resumed`: it has earlier turns;
 * `seq`: where the run's journal stood when the engine was sent the turn (journalSeq) – the record itself may come later.
 */
export interface EngineOffer { tools: ReadonlyArray<{ name: string; description?: string; inputSchema?: unknown }>; session?: string; resumed: boolean; seq: number }
type Capture = { agentId: string; runId: string; model: string; modelName?: string; engine: string; at: number; boundary: 'engine' | 'http'; body: unknown; offer?: EngineOffer };
/** The stored row: `session`, `seq` (the offer's: the turn's work comes after it) and `open` (its turn still runs) stay on this PC. */
type Row = ContextPart & { session?: string; seq?: number; open?: boolean };

/**
 * What stands in the text's place on every other PC: which one has it. It is the text itself, no field of its own, so a PC with an
 * older app keeps it, passes it on, shows its sentence to a person – and knows the PC once it is up to date.
 */
const pointer = (pc: string): string => JSON.stringify({ on_pc: pc, note: 'This context is on another PC. It shows here once Autark on this PC is up to date.' });
function pointsTo(text: string): string | undefined {
  if (text.length > 500 || !text.startsWith('{"on_pc":')) return undefined;
  try { const { on_pc } = JSON.parse(text) as { on_pc?: unknown }; return typeof on_pc === 'string' ? on_pc : undefined; } catch { return undefined; }
}

const bytes = (text: string): number => Buffer.byteLength(JSON.stringify(text));

/** `data` holds an attachment's bytes or encrypted thinking; as a tool's own argument it is text like any other. */
const holdsBytes = (part: Record<string, unknown>): boolean =>
  ['media_type', 'mime_type', 'mimeType', 'mime', 'format'].some((key) => typeof part[key] === 'string') || /^(base64|image|audio|input_audio|document|file|redacted_thinking)$/.test(String(part.type));

function redacted(s: RuntimeServices, body: unknown): string {
  // Redact before JSON escaping (including newlines and quotes in secret values), and before any clipping.
  return JSON.stringify(body, function (this: Record<string, unknown>, key, value: unknown) {
    if (typeof value !== 'string') return value;
    // By its name also what Autark's own list of secrets doesn't know, as an MCP server's token in a person's Claude settings.
    if (/^(file_data|encrypted_content|dataBase64)$/i.test(key) || (isSecretName(key, 'app') && !value.startsWith('secret://')) || (key === 'data' && holdsBytes(this)) || /^data:.*?;base64,/i.test(value)) return '[redacted]';
    return s.secrets.redact(value);
  });
}

const isPrompt = (item: unknown): boolean => ['system', 'developer'].includes((item as { role?: string } | null)?.role ?? '');

/** Anthropic sends tool results as user messages, but they still belong with the call. */
function startsTurn(item: unknown): boolean {
  const message = item as { role?: string; content?: unknown } | null;
  return message?.role === 'user' && !(Array.isArray(message.content) && message.content.some((part) => part?.type === 'tool_result'));
}

const leftOut = (count: number): string => `\n… [${count.toLocaleString('en')} characters left out here] …\n`;
const LEFT_OUT = /\n… \[([\d,]+) characters left out here\] …\n/g;
const NOTE_ROOM = leftOut(10 ** 12).length;

/** A text longer than its share keeps its start and end, note included within the share, so the same share cuts it only once;
 *  a note in the part that goes adds what it left out to the new one. */
function shorten(value: unknown, share: number): unknown {
  if (typeof value === 'string') {
    if (value.length <= share) return value;
    const half = Math.max(0, Math.floor((share - NOTE_ROOM) / 2));
    const middle = value.slice(half, value.length - half);
    let count = middle.length;
    for (const earlier of middle.matchAll(LEFT_OUT)) count += Number(earlier[1]!.replaceAll(',', '')) - earlier[0].length;
    return value.slice(0, half) + leftOut(count) + value.slice(value.length - half);
  }
  if (Array.isArray(value)) return value.map((inner) => shorten(inner, share));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shorten(inner, share)]));
  return value;
}

/** Too long for a row: the oldest turns or messages go first (counted in left_out), then the middle of every long text, the prompt's and the tools' too, each with a note how much is left out. It remains JSON ("Copy as JSON") unless even that is too much, as with many thousand texts in one message. */
function fit(text: string): { text: string; cut?: true } {
  let size = bytes(text);
  if (size <= LIMIT) return { text };
  const body = JSON.parse(text) as Record<string, unknown>;
  let dropped = 0;
  for (const key of ['earlier', 'messages', 'input', 'work']) {
    const items = body[key];
    if (!Array.isArray(items) || (key === 'input' && isEngineContext(body))) continue;
    // Engine turns and work are already grouped. On the wire only cut at the next turn:
    // keep the leading prompt, and move any later instructions just before a user with that user.
    const wire = key === 'messages' || key === 'input';
    const first = wire ? items.findIndex((item) => !isPrompt(item)) : 0;
    if (first < 0) continue;
    let from = first;
    for (let i = first + 1; size > LIMIT * 0.9 && i <= (key === 'earlier' ? items.length : items.length - 1); i++) {
      if (wire && !startsTurn(items[i])) continue;
      let end = i;
      while (wire && end > from && isPrompt(items[end - 1])) end--;
      while (from < end) size -= bytes(JSON.stringify(items[from++]));
    }
    dropped += from - first;
    body[key] = [...items.slice(0, first), ...items.slice(from)];
  }
  if (dropped) body.left_out = (typeof body.left_out === 'number' ? body.left_out : 0) + dropped;
  let short = JSON.stringify(body);
  for (const share of SHARES) if (bytes(short) > LIMIT) short = JSON.stringify(shorten(body, share));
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
    if (blobs.length === 1 && output && typeof output === 'object' && output.content?.length === 1) { const id = blobs[0]!; return cutText(stored(id).text, outputPath(s.files!, id), deviceOf(s.numbers)); }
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

/** The name an engine gives one of our tools; its model sees and calls them by it. */
const wireName = (engine: string, name: string): string => (engine === 'claude' ? `mcp__${HUB_SERVER}__${toWireName(name)}` : engine === 'codex' ? toWireName(name) : name);

/** The journal keeps long arguments only in part: an engine's own call says so, ours end in "…". */
function isCut(data: Record<string, unknown>, args: string): boolean {
  if (data.argsChars !== undefined) return true;
  if (!args.endsWith('…')) return false;
  try { JSON.parse(args); return false; } catch { return true; }
}

/** What the agent did in a run after the row's journal item, in order, each call with its result. */
function workOf(s: RuntimeServices, { runId, engine, seq = 0 }: Row, tools: ReadonlySet<string>): ContextWork[] {
  const rows: RunItem[] = s.runs.items(runId).filter((row) => row.seq > seq);
  // Codex's model has a script and its output, not the calls inside; a script that isn't recorded leaves only those (engines/code-mode.ts).
  const scripts = rows.some((row) => row.kind === 'tool_call' && isScriptCall(row.name ?? '', engine));
  const results = new Map(rows.filter((row) => row.kind === 'tool_result').map((row) => [String(row.data.callId), row.data]));
  return rows.flatMap((row): ContextWork[] => {
    const { data } = row;
    if (row.kind === 'tool_call') {
      const inside = data.nested === true || (engine === 'codex' && String(data.callId).startsWith('exec-'));
      if (inside && scripts) return [];
      const result = results.get(String(data.callId));
      const args = typeof data.args === 'string' ? data.args : JSON.stringify(data.args ?? {});
      const name = row.name ?? 'tool', wire = wireName(engine, name);
      return [{ kind: 'call', name: tools.has(wire) ? wire : name, args, ...(isCut(data, args) ? { cut: true } : {}), ...(inside ? { script: true } : {}), ...(result ? { result: resultText(s, result), ...(typeof result.ok === 'boolean' ? { ok: result.ok } : {}) } : {}) }];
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
  try { live = workOf(s, row, new Set(context.tools.map((tool) => tool.name))); } catch { /* the row's own copy */ }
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

/** The one line that says whose record a row is and what it lacks (the demo engine has no request beyond it). */
function recordLine(engine: string): string {
  if (engine === 'fake') return '';
  const [who, missing] = engine === 'claude' ? ['This Claude Code', 'the short system lines and notes it adds are missing']
    : engine === 'codex' ? ['This Codex', 'the instructions and tools it adds itself are missing'] : ['This engine', 'the prompt and tools it adds itself are missing'];
  return `${who} doesn't hand out its request, so from here on this is Autark's own record of the session: ${missing}, and long arguments are shortened.`;
}

function engineContext(s: RuntimeServices, meta: Pick<Capture, 'engine'>, body: unknown, offer: EngineOffer, last: Row | undefined): EngineContext | undefined {
  const given = engineInput(body);
  if (!given) return undefined;
  const before = offer.resumed && last?.boundary === 'engine' && last.engine === meta.engine && last.session === offer.session ? parsed(last.text) : undefined;
  const earlier = before ? sinceCompaction([...before.earlier, { input: before.input, work: last!.open ? rowWork(s, last!, before) : before.work }]) : given.earlier; // open: a restart cut that turn off, its work is only in the journal
  const compacted = earlier[0]?.work[0]?.kind === 'compacted';
  const gap = compacted ? undefined : before ? before.gap : offer.resumed ? "Earlier turns of this session aren't recorded here. The model has them." : undefined;
  // Claude Code replays a session's first system prompt; an ACP agent got it with the session's first prompt only.
  const system = meta.engine === 'claude' || !given.system ? before?.system ?? given.system : given.system;
  const unknown = recordLine(meta.engine);
  const out = compacted ? undefined : (before as { left_out?: number } | undefined)?.left_out;
  return {
    context: 1, tools: offer.tools.map(({ name, description, inputSchema }) => ({ name: wireName(meta.engine, name), description, ...(meta.engine === 'claude' ? { input_schema: inputSchema } : { inputSchema }) })), // Anthropic's field; the others take MCP's
    ...(given.builtIn ? { builtIn: given.builtIn } : {}), ...(unknown ? { unknown } : {}), ...(system ? { system } : {}), ...(gap ? { gap } : {}),
    ...(out ? { left_out: out } : {}), earlier, input: given.input, work: [],
  };
}

/** Where a run's journal stands now. */
export const journalSeq = (s: RuntimeServices, runId: string): number =>s.runs.items(runId).reduce((seq, row) => Math.max(seq, row.seq), 0);

function save(s: RuntimeServices, agentId: string, row: Row): void {
  new KvRepo(s.db).set(NS, agentId, row, row.at);
  s.bus.emit('agent.request', { id: agentId });
}

export function recordModelRequest(s: RuntimeServices, { agentId, body, offer, ...meta }: Capture): void {
  const last = new KvRepo(s.db).get<Row>(NS, agentId);
  const context = meta.boundary === 'engine' && offer ? engineContext(s, meta, body, offer, last) : undefined;
  // What was left out of this session before is still missing now.
  const cut = last?.cut && offer?.resumed && context?.earlier.length && context.earlier[0]!.work[0]?.kind !== 'compacted';
  save(s, agentId, {
    ...meta, ...(cut && { cut }), ...fit(redacted(s, context ?? body)),
    ...(context ? { open: true, seq: offer!.seq, ...(offer!.session ? { session: offer!.session } : {}) } : {}),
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

/** The PC that recorded the agent's last request, where only that is known here; none: its text is here, or there is no request. */
export function recordedOn(s: RuntimeServices, id: string): string | undefined {
  return pointsTo(new KvRepo(s.db).get<Row>(NS, id)?.text ?? '');
}

/** The last request as this PC has it: without its text for a `summary`, and where another PC has that. */
export function modelRequest(s: RuntimeServices, id: string, summary = false): ContextPart[] {
  const row = new KvRepo(s.db).get<Row>(NS, id);
  if (!row) return [];
  const { session: _session, seq: _seq, open, ...part } = row;
  if (summary || pointsTo(part.text)) return [{ ...part, text: '' }];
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
      return { ...part, text: pointsTo(row.text) ? row.text : pointer(selfId(s.db)) };
    },
    compared: ({ text: _text, ...rest }) => rest, // where its text lies is no change of it
    write(id, row) {
      if (typeof row.text !== 'string' || typeof row.runId !== 'string' || typeof row.model !== 'string' || typeof row.engine !== 'string'
        || typeof row.at !== 'number' || (row.boundary !== 'http' && row.boundary !== 'engine')) throw new Refused('Invalid model request');
      const { text, runId, model, modelName, engine, at, boundary, cut } = row; // a PC with an older app still sends the text itself
      kv.set(NS, id, { text, runId, model, ...(typeof modelName === 'string' && { modelName }), engine, at, boundary, ...(cut === true && { cut }) }, row.at);
    },
    drop: id => { kv.delete(NS, id); },
    emit: id => s.bus.emit('agent.request', { id }),
  };
}
