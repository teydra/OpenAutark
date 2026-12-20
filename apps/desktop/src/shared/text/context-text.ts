// The Context view's content (CEO 15.12., 17.12. + 18.12.2026: what the model really has, the same on every device): the last
// request an agent's model was sent (runtime/context/model-request.ts, the one source, synced as it is), read as one text in
// the order the model reads it – system prompt, tools, then the messages as they stand in the request, each part under its own
// name ("tool_use", "function_call") with the fields it has there. Nothing is sorted, merged, renamed, summed up or left out
// (CEO 20.12.2026: "jeden Kontext drin … keine ausgelassen" – Claude Code's own billing header and identity line too); a tool,
// a call, a result and thinking also get one line that says what they are, for the view to stand them folded. Request
// settings (model, limits, cache marks) are no context and stay out. Where an engine doesn't hand out its request the snapshot
// is the app's own record of the session (EngineContext): its parts have plain names ("tool call", "tool result"), no
// provider's, since their names in the request aren't known, and one line says whose record it is before the first turn.
// The same pure function on PC and phone, and for the file a person copies.
// Beta, the chat as a tool call (CEO 20.12.2026): a chat.send call – direct or through tools.call, in any engine's name for it –
// carries the message it posts (`chat`); the view shows that call as the agent's line to its chat (chatShown), as a <chat>
// block read before, while the file and the JSON keep the call as it was sent.
// Owns: the blocks, their plain-text file, the snapshot as JSON and the token estimate. Never: changes, redacts or fetches the snapshot.

/** A tool as the engine names it to its model; its schema under the engine's own field (`input_schema`: Claude Code's). */
export interface ContextTool { name: string; description?: string; input_schema?: unknown; inputSchema?: unknown }
export type ContextWork =
  | { kind: 'update' | 'thought' | 'plan' | 'said' | 'answer' | 'compacted'; text: string }
  /** `cut`: only a part of the arguments is kept; `script`: called from a script of the engine that is not recorded itself. */
  | { kind: 'call'; name: string; args?: string; cut?: true; script?: true; result?: string; ok?: boolean };
/** One turn of an engine's session: what went in, then what the agent did. */
export interface ContextTurn { input: string[]; work: ContextWork[] }
/** The app's record of what an engine with a session of its own has (its raw input alone holds neither tools nor earlier turns). */
export interface EngineContext extends ContextTurn {
  context: 1;
  system?: string;
  tools: ContextTool[];
  /** Tools the engine brings itself: only their names are known. */
  builtIn?: string[];
  /** Whose record this is and what is missing in it. */
  unknown?: string;
  /** Why the turns before `earlier` are missing. */
  gap?: string;
  earlier: ContextTurn[];
}

export type ContextArea = 'system' | 'tools' | 'chat';
/**
 * One part of the text. `area` only lets the rail find it; `title`: its role and type in the request; `ok` false: a failed result.
 * `size`: the characters of a tool or call as it is sent, compact JSON – its text here is indented to be read.
 * `line`: a tool, a call, a result or thinking in one line (a call's name and arguments, a result's first words), cut at
 * LINE characters – what a folded part shows; its `text` is still the whole of it.
 */
export interface ContextBlock { area: ContextArea; kind: 'system' | 'tool' | 'user' | 'agent' | 'call' | 'result' | 'work' | 'note'; title: string; text: string; ok?: false; size?: number; line?: string; chat?: ChatSend }
/** What a chat.send call posts: to whom (its `to` as written, none: the turn's chat), the text, and how it arrives. */
export interface ChatSend { to: string; text: string; how?: 'push' | 'quiet'; files?: number }

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value]);
const json = (value: unknown): string => JSON.stringify(value, null, 2) ?? String(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** What an engine was handed, as text: an attachment by its kind (its bytes and path are never kept). */
function partText(part: unknown): string {
  if (typeof part === 'string') return part;
  if (!isRec(part)) return json(part);
  if (typeof part.text === 'string') return part.text;
  const type = str(part.type) ?? '';
  if (/image/i.test(type)) return '[image]';
  if (/audio/i.test(type)) return '[audio]';
  if (/file|document/i.test(type)) return '[file]';
  return json(part);
}
const texts = (content: unknown): string[] => list(content).map(partText).filter((text) => text.trim());

/** Fields whose list holds content parts: their text is shown as it is, any other part as its JSON. */
const PARTS = new Set(['content', 'output', 'summary']);
const innerPart = (part: unknown): string => (typeof part === 'string' ? part : isRec(part) && typeof part.text === 'string' ? fields(part) : json(part));
const valueText = (key: string, value: unknown): string =>
  (typeof value === 'string' ? value : PARTS.has(key) && Array.isArray(value) ? value.map(innerPart).join('\n') : json(value));
const empty = (value: unknown): boolean => value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length);

/**
 * A part's fields as the request has them: text raw, objects as JSON. Its own text (`text`, or the field named like its type)
 * stands alone, what Chat Completions nests in `function` stands in its place; the type is in the title.
 */
function fields(part: Rec, skip?: string): string {
  return Object.entries(part).flatMap(([key, value]) => {
    if (key === 'type' || key === 'cache_control' || key === skip || empty(value)) return [];
    if (key === 'function' && isRec(value)) return [fields(value)];
    const text = valueText(key, value);
    return [key === 'text' || key === part.type ? text : `${key}:${text.includes('\n') ? '\n' : ' '}${text}`];
  }).join('\n');
}

/** A part's length as it is sent, without its cache mark. */
const sentSize = ({ cache_control: _mark, ...part }: Rec): number => JSON.stringify(part).length;

/** The most characters of a folded part's line. */
export const LINE = 300;
/** A text as one line of at most LINE characters, never cut inside a character. */
export function oneLine(text: string): string {
  const flat = text.slice(0, LINE * 8).replace(/\s+/g, ' ').trim();
  if (flat.length <= LINE) return flat;
  const end = /[\uD800-\uDBFF]/.test(flat[LINE - 2]!) ? LINE - 2 : LINE - 1;
  return `${flat.slice(0, end)}…`;
}
/** The field that says what a part does or holds, before its ids: a call's arguments, a result's content, thinking's text. */
const GIST = ['input', 'arguments', 'action', 'content', 'output', 'thinking', 'summary', 'text', 'refusal', 'data', 'description'];
const compact = (key: string, value: unknown): string =>
  (typeof value === 'string' ? value : PARTS.has(key) && Array.isArray(value) ? value.map(innerPart).join(' ') : JSON.stringify(value) ?? String(value));
/** A part in one line: its name, then what it does or holds. */
function gist(part: Rec): string {
  const own = isRec(part.function) ? part.function : part;
  const key = GIST.find((name) => !empty(own[name]));
  return oneLine([str(own.name), key ? compact(key, own[key]) : fields(own, 'name')].filter(Boolean).join(' '));
}
/** The kinds that stand folded to their line. */
const FOLDS = new Set<ContextBlock['kind']>(['tool', 'call', 'result', 'work']);

/** Our dotted name for a tool's name in any engine's request ("mcp__workforce__chat__send", "chat__send", "chat.send"). */
const ourName = (name: string): string => name.replace(/^mcp__workforce__|^workforce[.:_]+/, '').replace(/__/g, '.');
/** The message of a chat.send call by its name and arguments (JSON text or an object) – also one tools.call runs; undefined: no such call. */
function chatSendOf(name: unknown, given: unknown): ChatSend | undefined {
  let input = given;
  if (typeof input === 'string') try { input = JSON.parse(input); } catch { return undefined; }
  if (typeof name !== 'string' || !isRec(input)) return undefined;
  let own = ourName(name);
  if (own === 'tools.call' && typeof input.name === 'string') { own = ourName(input.name); input = input.args; }
  if (own !== 'chat.send' || !isRec(input) || typeof input.text !== 'string') return undefined;
  const files = list(input.files).length;
  return { to: list(input.to).map(String).join(', '), text: input.text, ...(input.push === true ? { how: 'push' as const } : input.quiet === true ? { how: 'quiet' as const } : {}), ...(files ? { files } : {}) };
}
/** A call part's chat.send message, wherever its provider keeps name and arguments (tool_use, function_call, a tool_calls entry). */
function chatPart(part: Rec): { chat?: ChatSend } {
  const fn = isRec(part.function) ? part.function : isRec(part.functionCall) ? part.functionCall : part;
  const chat = chatSendOf(fn.name, fn.input ?? fn.arguments ?? fn.args);
  return chat ? { chat } : {};
}

/** Beta: a chat.send call as the view shows it – the agent's line to its chat, under whom it went to, open like one; any other block as it is. */
export function chatShown(block: ContextBlock): ContextBlock {
  const { chat, line: _folded, ...rest } = block;
  if (!chat) return block;
  const how = [chat.to ? `chat to ${chat.to}` : 'chat', chat.how, chat.files ? `${chat.files} ${chat.files === 1 ? 'file' : 'files'}` : ''].filter(Boolean).join(' · ');
  return { ...rest, kind: 'agent', title: `assistant · ${how}`, text: chat.text };
}

const note = (text: string): ContextBlock => ({ area: 'chat', kind: 'note', title: 'note', text });
const leftOut = (count: unknown): ContextBlock[] => (typeof count === 'number' && count > 0
  ? [note(`${count.toLocaleString('en')} older ${count === 1 ? 'item is' : 'items are'} left out here: the context is too long to keep whole. The model had ${count === 1 ? 'it' : 'them'}.`)] : []);

/** A tool of any provider's list; a provider's own tool says which one it is. */
function toolBlock(raw: unknown): ContextBlock {
  const tool = isRec(raw) ? raw : {};
  const type = str(tool.type);
  return { area: 'tools', kind: 'tool', title: type && type !== 'function' ? `tool · ${type}` : 'tool', text: fields(tool), size: sentSize(tool), line: gist(tool) };
}

/** A typed part's kind, for its tint; undefined: its role says it. */
function kindOf(type: string): ContextBlock['kind'] | undefined {
  if (/(_calls?|tool_use)$/.test(type)) return 'call';
  if (/(_output|tool_result)$/.test(type)) return 'result';
  return /thinking|reasoning/.test(type) ? 'work' : undefined;
}
const ROLE: Record<string, ContextBlock['kind']> = { system: 'system', developer: 'system', instructions: 'system', assistant: 'agent', tool: 'result' };
/** A message's own fields that are no content. */
const ENVELOPE = new Set(['role', 'type', 'id', 'status', 'cache_control']);

/** The request's messages, part by part as they stand there. A message's first part names its role, the others only their type. */
function messageBlocks(items: unknown[], area: ContextArea = 'chat'): ContextBlock[] {
  const out: ContextBlock[] = [];
  for (const raw of items) {
    const item: Rec = isRec(raw) ? raw : { role: 'user', content: raw };
    const role = str(item.role);
    let sender = role;
    const add = (type: string, text: string, part?: Rec) => {
      if (!text.trim()) return;
      const title = /^(input_|output_)?text$/.test(type) ? sender ?? 'text' : sender ? `${sender} · ${type}` : type;
      const kind = kindOf(type) ?? (role ? ROLE[role] ?? 'user' : 'work');
      out.push({
        area, kind, title, text, ...(part?.is_error === true ? { ok: false } : {}), ...(part && kind === 'call' ? { size: sentSize(part), ...chatPart(part) } : {}),
        ...(FOLDS.has(kind) ? { line: part ? gist(part) : oneLine(text) } : {}),
      });
      sender = undefined;
    };
    if (!role) { add(str(item.type) ?? 'item', fields(item), item); continue; }
    if (role === 'tool') { add('text', fields(item, 'role'), item); continue; }
    for (const [key, value] of Object.entries(item)) {
      if (ENVELOPE.has(key) || empty(value)) continue;
      if (key !== 'content' && key !== 'tool_calls') { add(key, valueText(key, value)); continue; }
      for (const part of list(value)) {
        if (!isRec(part)) add('text', partText(part));
        else add(key === 'content' ? str(part.type) ?? 'text' : key, fields(part), part);
      }
    }
  }
  return out;
}

/** What one sender handed over, in the parts it came in. */
const said = (parts: string[]): ContextBlock[] => parts.map((text, i) => ({ area: 'chat', kind: 'user', title: i ? 'text' : 'user', text }));
const made = (kind: 'agent' | 'work', title: string) => (text: string): ContextBlock => ({ area: 'chat', kind, title, text, ...(kind === 'work' ? { line: oneLine(text) } : {}) });
const WORK: Record<Exclude<ContextWork['kind'], 'call'>, (text: string) => ContextBlock> = {
  update: made('agent', 'assistant'), answer: made('agent', 'assistant'),
  thought: made('work', 'assistant · reasoning, summarized'), plan: made('work', 'assistant · plan'),
  said: (text) => said([text])[0]!, compacted: note,
};
function workBlocks(work: ContextWork): ContextBlock[] {
  if (work.kind !== 'call') return [WORK[work.kind](work.text)];
  let input: unknown = work.args;
  try { input = JSON.parse(work.args ?? ''); } catch { /* cut or no JSON: shown as it is kept */ }
  const title = `assistant · tool call${work.cut ? ' · shortened here' : ''}${work.script ? ' · inside a script' : ''}`;
  const sent = { name: work.name, arguments: input };
  const chat = work.cut ? undefined : chatSendOf(work.name, input); // a shortened call's text is not whole
  const call: ContextBlock = { area: 'chat', kind: 'call', title, text: fields(sent), size: sentSize(sent), line: oneLine(`${work.name} ${work.args ?? ''}`), ...(chat ? { chat } : {}) };
  if (work.result === undefined) return [call];
  const failed = work.ok === false;
  const result: ContextBlock = { area: 'chat', kind: 'result', title: 'tool result', text: fields({ error: failed || undefined, output: work.result }), line: oneLine(work.result) };
  return [call, failed ? { ...result, ok: false } : result];
}
const turnBlocks = (turn: ContextTurn): ContextBlock[] => [...said(turn.input), ...turn.work.flatMap(workBlocks)];

export const isEngineContext = (body: unknown): body is EngineContext =>
  isRec(body) && body.context === 1 && Array.isArray(body.tools) && Array.isArray(body.earlier) && Array.isArray(body.input) && Array.isArray(body.work);

const INSTRUCTIONS = /^\s*<my-instructions>\n([\s\S]*?)\n<\/my-instructions>\s*/;

/** The turns from before that a fresh session was given with their roles (runtime/engines/types.ts EarlierTurn), as the record's turns. */
function givenTurns(value: unknown): ContextTurn[] {
  const out: ContextTurn[] = [];
  for (const turn of list(value)) {
    if (!isRec(turn) || typeof turn.text !== 'string') continue;
    if (turn.role !== 'assistant') { out.push({ input: [turn.text], work: [] }); continue; }
    if (!out.length) out.push({ input: [], work: [] });
    out[out.length - 1]!.work.push({ kind: 'answer', text: turn.text });
  }
  return out;
}

/** What an engine with its own session was handed for one turn: Claude Code's stdin line, Codex's turn/start, an ACP prompt,
 *  the demo engine's input; `earlier`: the turns a fresh session was given before it. An ACP agent takes our system prompt
 *  inside the first prompt. Undefined: no engine input. */
export function engineInput(body: unknown): { system?: string; earlier: ContextTurn[]; input: string[]; builtIn?: string[] } | undefined {
  if (!isRec(body)) return undefined;
  const params = isRec(body.params) ? body.params : undefined;
  const line = isRec(body.stdin) && isRec(body.stdin.message) ? body.stdin.message.content : body.stdin;
  const given = line ?? params?.input ?? params?.prompt ?? (isRec(body.system) ? body.input : undefined);
  if (given === undefined) return undefined;
  const own = isRec(body.system) ? body.system : undefined;
  let prompt = str(body.system) ?? str(body.baseInstructions) ?? str(own?.stable);
  // A standing update that joined Codex's thread as a developer message (engines/codex/engine.ts withStanding) stands first, under its role.
  const developer = isRec(body.developer) ? texts(body.developer.content).map((text) => `--- developer ---\n${text}`) : [];
  const input = [...developer, ...texts(own?.standing), ...texts(own?.volatile), ...texts(given)].map((text) => {
    const inside = prompt === undefined ? INSTRUCTIONS.exec(text) : null;
    if (!inside) return text;
    prompt = inside[1];
    return text.slice(inside[0].length);
  }).filter((text) => text.trim());
  const builtIn = list(body.builtIn).map(String);
  return { ...(prompt ? { system: prompt } : {}), earlier: givenTurns(body.earlier), input, ...(builtIn.length ? { builtIn } : {}) };
}

const isPrompt = (item: unknown): boolean => isRec(item) && (item.role === 'system' || item.role === 'developer');

/** The snapshot's text in blocks: system prompt, tools, then the messages. Text that is no JSON (the end of a request too long to keep) stays as it is. */
export function contextBlocks(raw: string): ContextBlock[] {
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return raw ? [note('Only the end of this request is kept: it was too long.'), { area: 'chat', kind: 'user', title: 'end of the request', text: raw }] : []; }
  const whole: ContextBlock[] = [{ area: 'chat', kind: 'user', title: 'request', text: json(body) }];
  if (!isRec(body)) return whole;
  const tools = list(body.tools).map(toolBlock);
  const system = (content: unknown, role = 'system') => messageBlocks([{ role, content }], 'system');
  if (isEngineContext(body)) {
    const own = body.builtIn?.length ? `Built into the engine, texts not known here: ${body.builtIn.join(', ')}.` : '';
    const record = [body.unknown, own].filter(Boolean).join(' ');
    return [
      ...system(body.system), ...tools, ...(record ? [note(record)] : []), ...(body.gap ? [note(body.gap)] : []),
      ...leftOut((body as unknown as Rec).left_out), ...body.earlier.flatMap(turnBlocks), ...turnBlocks(body),
    ];
  }
  const engine = engineInput(body);
  if (engine) { // a snapshot from before the app recorded an engine's tools and earlier turns
    return [...system(engine.system), ...tools, note("Recorded by an earlier version: the engine's tools and earlier turns show from this agent's next turn."), ...engine.earlier.flatMap(turnBlocks), ...said(engine.input)];
  }
  const items = list(body.messages ?? body.input);
  const first = items.findIndex((item) => !isPrompt(item));
  const lead = first < 0 ? items.length : first; // a provider that takes the system prompt as its first message
  const out = [ // Claude Code's billing header and identity line are its system's first two blocks (engines/claude/lean.ts)
    ...system(body.system), ...system(body.instructions, 'instructions'), ...messageBlocks(items.slice(0, lead), 'system'),
    ...tools, ...leftOut(body.left_out), ...messageBlocks(items.slice(lead)),
  ];
  return out.length ? out : whole;
}

/** About how many tokens the blocks hold (4 characters a token, a tool or call as it is sent); the provider's own count may differ. */
export const contextTokens = (blocks: readonly ContextBlock[]): number =>
  Math.round(blocks.reduce((sum, block) => sum + (block.kind === 'note' ? 0 : block.size ?? block.text.length), 0) / 4);

/** The snapshot as pure JSON, for a person's file (CEO wish T14): the request whole, its settings and cache marks too, nothing added; undefined when only its cut end is kept. */
export function contextJson(raw: string): string | undefined {
  try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return undefined; }
}

/** The whole context as one plain-text file: the same text in the same order under the same names. */
export const contextFile = (head: string, blocks: readonly ContextBlock[]): string =>
  `${[head, ...blocks.map((block) => (block.kind === 'note' ? `\n(${block.text})` : `\n--- ${block.title} ---\n${block.text}`))].join('\n')}\n`;
