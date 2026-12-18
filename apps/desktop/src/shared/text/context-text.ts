// The Context view's content (CEO 15.12., 17.12. + 18.12.2026: what the model really has, the same on every device): the last
// request an agent's model was sent (runtime/context/model-request.ts, the one source, synced as it is), read as blocks in the
// order the model has them – tools, system prompt, then the chat with the calls and the work between its messages. Every
// provider's body and an engine's recorded context (EngineContext) read the same; ids and request settings are no context and
// stay out. The same pure function on PC and phone, and for the file a person copies.
// Owns: the blocks, their plain-text file and the token estimate. Never: changes, redacts or fetches the snapshot.

export interface ContextTool { name: string; description?: string; inputSchema?: unknown }
export type ContextWork =
  | { kind: 'update' | 'thought' | 'plan' | 'said' | 'answer' | 'compacted'; text: string }
  | { kind: 'call'; name: string; args?: string; result?: string; ok?: boolean };
/** One turn of an engine's session: what went in, then what the agent did. */
export interface ContextTurn { input: string[]; work: ContextWork[] }
/** What an engine with a session of its own has, as far as the app knows it (its raw input alone holds neither tools nor earlier turns). */
export interface EngineContext extends ContextTurn {
  context: 1;
  system?: string;
  tools: ContextTool[];
  /** Tools the engine brings itself: only their names are known. */
  builtIn?: string[];
  /** What the engine adds that the app cannot read. */
  unknown?: string;
  /** Why the turns before `earlier` are missing. */
  gap?: string;
  earlier: ContextTurn[];
}

export interface ContextArg { name: string; type: string; required: boolean; description: string }
export type ContextArea = 'tools' | 'system' | 'chat';
export type ContextBlock = { area: ContextArea; title: string; text: string } & (
  | { kind: 'tool'; args: ContextArg[] }
  | { kind: 'call'; result?: string; ok?: boolean }
  | { kind: 'system' | 'user' | 'agent' | 'work' | 'note' });

export const AREA_TITLES: Record<ContextArea, string> = { tools: 'Tools', system: 'System prompt', chat: 'Chat' };

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value]);
const json = (value: unknown): string => JSON.stringify(value, null, 2) ?? String(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** A tool's name as the app writes it: the wire form's `__` is its dot. */
const toolName = (wire: string): string => wire.replace(/^mcp__workforce__/, '').replaceAll('__', '.');

/** A content part as the model reads it: text raw, an attachment by its kind (its bytes and path are never kept), else its JSON. */
function partText(part: unknown): string {
  if (typeof part === 'string') return part;
  if (!isRec(part)) return json(part);
  if (typeof part.text === 'string') return part.text;
  if (typeof part.refusal === 'string') return part.refusal;
  const type = str(part.type) ?? '';
  if (/image/i.test(type)) return '[image]';
  if (/audio/i.test(type)) return '[audio]';
  if (/file|document/i.test(type)) return '[file]';
  return json(part);
}
const texts = (content: unknown): string[] => list(content).map(partText).filter((text) => text.trim());
const joined = (content: unknown): string => texts(content).join('\n\n');

/** Arguments as `name: value` lines, text unquoted; what is no object stays as it is. */
function argText(value: unknown): string {
  let args = value;
  if (typeof args === 'string') { try { args = JSON.parse(args); } catch { return args as string; } }
  if (!isRec(args)) return args === undefined || args === null ? '' : typeof value === 'string' ? value : json(args);
  return Object.entries(args).map(([key, inner]) => {
    const text = typeof inner === 'string' ? inner : JSON.stringify(inner);
    return `${key}:${text.includes('\n') ? '\n' : ' '}${text}`;
  }).join('\n');
}

function typeOf(schema: unknown): string {
  if (!isRec(schema)) return '';
  if (Array.isArray(schema.enum)) return schema.enum.map(String).join(' | ');
  if ('const' in schema) return String(schema.const);
  const either = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(either)) return [...new Set(either.map(typeOf).filter(Boolean))].join(' | ');
  if (schema.type === 'array') return `${typeOf(schema.items) || 'any'}[]`;
  return list(schema.type).map(String).join(' | ');
}

function argsOf(schema: unknown): ContextArg[] {
  if (!isRec(schema) || !isRec(schema.properties)) return [];
  const required = new Set(list(schema.required));
  return Object.entries(schema.properties).map(([name, inner]) => (
    { name, type: typeOf(inner), required: required.has(name), description: (isRec(inner) && str(inner.description)) || '' }));
}

/** A tool of any provider's list: `{name, description, input_schema}`, OpenAI's `parameters`, or one nested in `function`. */
function toolBlock(raw: unknown): ContextBlock {
  const tool = isRec(raw) && isRec(raw.function) ? raw.function : isRec(raw) ? raw : {};
  const name = str(tool.name) ?? str(tool.type) ?? 'tool';
  return { area: 'tools', kind: 'tool', title: toolName(name), text: str(tool.description) ?? '', args: argsOf(tool.inputSchema ?? tool.input_schema ?? tool.parameters) };
}

const system = (text: string): ContextBlock => ({ area: 'system', kind: 'system', title: AREA_TITLES.system, text });
const user = (text: string, title = 'To the agent'): ContextBlock => ({ area: 'chat', kind: 'user', title, text });
const note = (text: string, area: ContextArea = 'chat'): ContextBlock => ({ area, kind: 'note', title: 'Note', text });
const leftOut = (count: unknown): ContextBlock[] => (typeof count === 'number' && count > 0
  ? [note(`${count.toLocaleString('en')} older ${count === 1 ? 'item is' : 'items are'} left out here: the context is too long to keep whole. The model had ${count === 1 ? 'it' : 'them'}.`)] : []);

/** The messages of a provider request, each call with its result. */
function messageBlocks(items: unknown[]): ContextBlock[] {
  const out: ContextBlock[] = [];
  const calls = new Map<string, Extract<ContextBlock, { kind: 'call' }>>();
  const call = (id: unknown, name: unknown, args: unknown) => {
    const block: Extract<ContextBlock, { kind: 'call' }> = { area: 'chat', kind: 'call', title: toolName(str(name) ?? 'tool'), text: argText(args) };
    if (typeof id === 'string') calls.set(id, block);
    out.push(block);
  };
  const result = (id: unknown, content: unknown, failed?: boolean) => {
    const open = typeof id === 'string' ? calls.get(id) : undefined;
    const block = open ?? { area: 'chat' as const, kind: 'call' as const, title: 'Tool result', text: '' };
    block.result = joined(content);
    if (failed) block.ok = false;
    if (!open) out.push(block);
  };
  const thought = (text: string) => { if (text.trim()) out.push({ area: 'chat', kind: 'work', title: 'Thinking', text }); };
  const said = (role: string, text: string) => {
    if (!text.trim()) return;
    if (role === 'system' || role === 'developer') out.push(out.some((block) => block.area === 'chat') ? user(text, 'System message') : system(text));
    else out.push(role === 'assistant' ? { area: 'chat', kind: 'agent', title: 'Agent', text } : user(text));
  };
  const one = (item: unknown, role: string): void => {
    if (!isRec(item)) return said(role, partText(item));
    switch (item.type) {
      case 'tool_use': return call(item.id, item.name, item.input);
      case 'tool_result': return result(item.tool_use_id, item.content, item.is_error === true);
      case 'function_call': return call(item.call_id, item.name, item.arguments);
      case 'function_call_output': return result(item.call_id, item.output);
      case 'thinking': return thought(str(item.thinking) ?? '');
      case 'reasoning': return thought(joined(item.summary));
      case 'redacted_thinking': return void out.push(note("Thinking the provider keeps encrypted; its text isn't known here."));
    }
    if (typeof item.type === 'string' && /_call_output$/.test(item.type)) return result(item.call_id, item.output);
    if (typeof item.type === 'string' && /_call$/.test(item.type)) { // a provider's own tool: its name is its type
      const { type, id, call_id, status: _status, name, input, arguments: args, ...rest } = item;
      return call(call_id ?? id, name ?? type, input ?? args ?? rest);
    }
    if (typeof item.role !== 'string') return said(role, partText(item));
    if (item.role === 'tool') return result(item.tool_call_id, item.content);
    const thinking = str(item.reasoning_content) ?? str(item.reasoning);
    if (thinking) thought(thinking);
    for (const part of list(item.content)) one(part, item.role);
    for (const made of list(item.tool_calls)) if (isRec(made) && isRec(made.function)) call(made.id, made.function.name, made.function.arguments);
  };
  for (const item of items) one(item, 'user');
  return out;
}

const WORK: Record<Exclude<ContextWork['kind'], 'call'>, (text: string) => ContextBlock> = {
  update: (text) => ({ area: 'chat', kind: 'agent', title: 'Agent, while working', text }),
  answer: (text) => ({ area: 'chat', kind: 'agent', title: 'Agent', text }),
  thought: (text) => ({ area: 'chat', kind: 'work', title: 'Thinking, summarized', text }),
  plan: (text) => ({ area: 'chat', kind: 'work', title: 'Plan', text }),
  said: (text) => user(text, 'To the agent, while it worked'),
  compacted: (text) => note(text),
};
const workBlock = (work: ContextWork): ContextBlock => (work.kind === 'call'
  ? { area: 'chat', kind: 'call', title: toolName(work.name), text: argText(work.args), ...(work.result !== undefined ? { result: work.result } : {}), ...(work.ok !== undefined ? { ok: work.ok } : {}) }
  : WORK[work.kind](work.text));

const turnBlocks = (turn: ContextTurn): ContextBlock[] => [...turn.input.map((text) => user(text)), ...turn.work.map(workBlock)];

export const isEngineContext = (body: unknown): body is EngineContext =>
  isRec(body) && body.context === 1 && Array.isArray(body.tools) && Array.isArray(body.earlier) && Array.isArray(body.input) && Array.isArray(body.work);

const INSTRUCTIONS = /^\s*<my-instructions>\n([\s\S]*?)\n<\/my-instructions>\s*/;

/** What an engine with its own session was handed for one turn: Claude Code's stdin line, Codex's turn/start, an ACP prompt,
 *  the demo engine's input. An ACP agent takes our system prompt inside the first prompt. Undefined: no engine input. */
export function engineInput(body: unknown): { system?: string; input: string[]; builtIn?: string[] } | undefined {
  if (!isRec(body)) return undefined;
  const params = isRec(body.params) ? body.params : undefined;
  const line = isRec(body.stdin) && isRec(body.stdin.message) ? body.stdin.message.content : body.stdin;
  const given = line ?? params?.input ?? params?.prompt ?? (isRec(body.system) ? body.input : undefined);
  if (given === undefined) return undefined;
  const own = isRec(body.system) ? body.system : undefined;
  let prompt = str(body.system) ?? str(body.baseInstructions) ?? str(own?.stable);
  const input = [...texts(own?.volatile), ...texts(given)].map((text) => {
    const inside = prompt === undefined ? INSTRUCTIONS.exec(text) : null;
    if (!inside) return text;
    prompt = inside[1];
    return text.slice(inside[0].length);
  }).filter((text) => text.trim());
  const builtIn = list(body.builtIn).map(String);
  return { ...(prompt ? { system: prompt } : {}), input, ...(builtIn.length ? { builtIn } : {}) };
}

const ORDER: Record<ContextArea, number> = { tools: 0, system: 1, chat: 2 };

/** The snapshot's blocks: tools, system prompt, chat. Text that is no JSON (the end of a request too long to keep) stays as it is. */
export function contextBlocks(raw: string): ContextBlock[] {
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return raw ? [note('Only the end of this request is kept: it was too long.'), user(raw, 'End of the request')] : []; }
  const out: ContextBlock[] = [];
  if (isEngineContext(body)) {
    out.push(...body.tools.map(toolBlock));
    for (const name of body.builtIn ?? []) out.push({ area: 'tools', kind: 'tool', title: name, text: "Built into the engine. Its description isn't known here.", args: [] });
    if (body.unknown) out.push(note(body.unknown, 'tools'));
    if (body.system) out.push(system(body.system));
    if (body.gap) out.push(note(body.gap));
    out.push(...leftOut((body as unknown as Rec).left_out), ...body.earlier.flatMap(turnBlocks), ...turnBlocks(body));
    return out;
  }
  if (!isRec(body)) return [user(json(body), 'Request')];
  out.push(...list(body.tools).map(toolBlock));
  const engine = engineInput(body);
  if (engine) { // a snapshot from before the app recorded an engine's tools and earlier turns
    if (engine.system) out.push(system(engine.system));
    out.push(note("Recorded by an earlier version: the engine's tools and earlier turns show from this agent's next turn."), ...engine.input.map((text) => user(text)));
    return out;
  }
  if (body.system !== undefined && joined(body.system)) out.push(system(joined(body.system)));
  if (typeof body.instructions === 'string' && body.instructions) out.push(system(body.instructions));
  out.push(...leftOut(body.left_out), ...messageBlocks(list(body.messages ?? body.input)));
  if (!out.length) return [user(json(body), 'Request')];
  return out.map((block, i) => ({ block, i })).sort((a, b) => ORDER[a.block.area] - ORDER[b.block.area] || a.i - b.i).map(({ block }) => block);
}

const argLine = (arg: ContextArg): string => `  ${arg.name}${arg.type ? ` (${arg.type}${arg.required ? ', required' : ''})` : arg.required ? ' (required)' : ''}${arg.description ? `: ${arg.description}` : ''}`;

/** A block's whole text, as the file shows it under its title. */
export function blockText(block: ContextBlock): string {
  if (block.kind === 'tool') return [block.text, ...(block.args.length ? ['Arguments:', ...block.args.map(argLine)] : [])].filter(Boolean).join('\n');
  if (block.kind === 'call') return [block.text, ...(block.result !== undefined ? [`${block.ok === false ? 'Failed' : 'Result'}:`, block.result] : [])].filter(Boolean).join('\n');
  return block.text;
}

/** About how many tokens the blocks hold (4 characters a token); the provider's own count may differ. */
export const contextTokens = (blocks: readonly ContextBlock[]): number =>
  Math.round(blocks.reduce((sum, block) => sum + (block.kind === 'note' ? 0 : block.title.length + blockText(block).length), 0) / 4);

/** The whole context as one plain-text file. */
export function contextFile(head: string, blocks: readonly ContextBlock[]): string {
  const out = [head];
  let area: ContextArea | undefined;
  for (const block of blocks) {
    if (block.area !== area) out.push(`\n${'='.repeat(72)}\n${AREA_TITLES[area = block.area].toUpperCase()}\n${'='.repeat(72)}`);
    const title = block.kind === 'call' ? `Tool call: ${block.title}` : block.title;
    out.push(block.kind === 'system' ? `\n${block.text}` : block.kind === 'note' ? `\n(${block.text})` : `\n--- ${title} ---\n${blockText(block)}`);
  }
  return `${out.join('\n')}\n`;
}
