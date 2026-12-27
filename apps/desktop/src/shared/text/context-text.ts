// The Context view's content (CEO 23.12.2026: "einfach nur ein Bildschirm und da wird einfach der komplette Text draufgegeben"): the
// last request an agent's model was sent (runtime/context/model-request.ts, the one source), written out whole as one text.
// Steps that know nothing of each other's inside:
//  1. wholeText writes ANY request as text. It knows no provider and no part: every field stands there under its own name with
//     its whole value, text as it is and not as JSON; only what grows (LAST) goes to the end. So a part nobody has seen yet is
//     there too, and nothing can be left out by a rule that misses it.
//  2. overlay reads what stands on the screen – a piece's head line, "messages 3 · role: user · content 1 · type: text" – and
//     says how to draw it: a tint, one row to fold a tool, a call, a result or thinking to, the rail's area. What it does not
//     know stays plain, open text.
//  3. liveSections finds Skills and Models in the newest live block, for the rail's stops, and modelTables the models'
//     table, for a card per model (CEO 25.12.2026).
// Where an engine doesn't hand out its request the snapshot is the app's own record of the session (EngineContext), and says so.
// The same pure functions on PC and phone, and for the file a person copies.
// Owns: the text, the overlay, the plain-text file, the snapshot as JSON and the token estimate. Never: changes, redacts or fetches the snapshot.

type Rec = Record<string, unknown>;
const isRec = (value: unknown): value is Rec => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value]);
const json = (value: unknown): string => JSON.stringify(value, null, 2) ?? String(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

// ---- 1. the whole request as text

/** One stretch of the text: its head line – where it stands and its short fields – and what stands below it. Either can be empty. */
export interface ContextPiece { head: string; body: string }

const DOT = ' · ';
/** What grows with the session stands last, as the model reads it. */
const LAST = ['earlier', 'messages', 'input', 'work'];
/** What a person reads stands below its name, however short. */
const BELOW = /(^|\.)(system|instructions|text|content|input|output|result|thinking|thinking_summary|arguments|args|description)$/;
const SHORT = 80;

const plain = (value: unknown): boolean => value === null || typeof value !== 'object';
/** Values and lists of values, at most `deep` objects inside each other. */
const flat = (value: unknown, deep: number): boolean =>
  plain(value) || (Array.isArray(value) ? value.every(plain) : deep > 0 && Object.values(value as Rec).every((inner) => flat(inner, deep - 1)));
/** A name with a dot, a colon or a space in it could read as a path or a type of its own, so it stands as JSON, with what it holds. */
const NAME = /^[^\s.:·]+$/;
/** An object with little in it, or with text of its own, is opened ("input.command"), so its text stands as it is and not as JSON. */
const opens = (value: unknown): value is Rec =>
  isRec(value) && Object.keys(value).length > 0 && Object.keys(value).every((key) => NAME.test(key)) && (flat(value, 2) || Object.values(value).some((inner) => typeof inner === 'string' && /\s/.test(inner)));
const fields = (value: Rec, at = ''): Array<[string, unknown]> =>
  Object.entries(value).flatMap(([key, inner]): Array<[string, unknown]> => (!NAME.test(key) ? [['', { [key]: inner }]] : opens(inner) ? fields(inner, `${at}${key}.`) : [[at + key, inner]]));

/** A list that gets a piece per entry; one of names or numbers stays in a line. */
const listed = (key: string, value: unknown): value is unknown[] =>
  Array.isArray(value) && value.some((entry) => !plain(entry) || (typeof entry === 'string' && (BELOW.test(key) || /\s/.test(entry))));
const shown = (value: unknown): string => (typeof value === 'string' ? value || '""' : plain(value) || Array.isArray(value) ? JSON.stringify(value) ?? String(value) : json(value));
const isShort = (key: string, value: unknown, text: string): boolean => text.length <= SHORT && !/\s/.test(text) && !(typeof value === 'string' && value && BELOW.test(key));
const under = (key: string, text: string): string => `${key}:${text.includes('\n') ? '\n' : ' '}${text}`;

export const pieceText = ({ head, body }: ContextPiece): string => (head && body ? `${head}\n${body}` : head || body);

/** A list's entries, each a piece of its own. `first`: what stands before the first one – its message's own fields; the others have only the place. */
const entries = (at: string, key: string, items: unknown[], deep: number, first = at): ContextPiece[] => items.flatMap((item, i) => {
  const place = [i ? at : first, `${key} ${i + 1}`].filter(Boolean).join(DOT);
  return isRec(item) && Object.keys(item).length ? pieces(place, item, deep) : [{ head: `${place}:`, body: shown(item) }];
});

/** An object at its place: short fields in the head line, long ones below it, a list's entries after it (deeper ones inside it). */
function pieces(at: string, value: Rec, deep: number): ContextPiece[] {
  const short: string[] = [], long: Array<[string, string]> = [], lists: Array<[string, unknown[]]> = [];
  for (const [key, inner] of fields(value)) {
    if (listed(key, inner)) {
      if (deep < 2) lists.push([key, inner]); else long.push(['', entries('', key, inner, deep + 1).map(pieceText).join('\n')]);
      continue;
    }
    const text = shown(inner);
    if (isShort(key, inner, text)) short.push(`${key}: ${text}`); else long.push([key, text]);
  }
  const own = [at, ...short].filter(Boolean).join(DOT);
  const after = (first: string) => lists.flatMap(([key, items], i) => entries(at, key, items, deep + 1, i ? at : first));
  if (!long.length) return lists.length ? after(own) : [{ head: own, body: '' }];
  const [[key, text], ...rest] = long as [[string, string], ...Array<[string, string]>];
  return [{ head: key ? `${own}${DOT}${key}:` : own, body: [text, ...rest.map(([name, more]) => (name ? under(name, more) : more))].join('\n') }, ...after(at)];
}

/** The snapshot whole, in its order. Text that is no JSON (the end of a request too long to keep) stays as it is. */
export function wholeText(raw: string): ContextPiece[] {
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return raw ? [{ head: '', body: raw }] : []; }
  if (!isRec(body) || !Object.keys(body).length) return [{ head: '', body: json(body) }];
  const grows = (key: string) => LAST.indexOf(key.split('.')[0]!);
  const short: string[] = [], out: ContextPiece[] = [];
  for (const [key, value] of fields(body).sort(([a], [b]) => grows(a) - grows(b))) {
    if (listed(key, value)) { out.push(...entries('', key, value, 1)); continue; }
    const text = shown(value);
    if (isShort(key, value, text) && grows(key) < 0) short.push(`${key}: ${text}`); else out.push({ head: key && `${key}:`, body: text });
  }
  return short.length ? [{ head: short.join(DOT), body: '' }, ...out] : out;
}

// ---- 2. the overlay: how a piece is drawn, read from its head line

export type ContextArea = 'system' | 'tools' | 'chat';
export type ContextKind = 'system' | 'tool' | 'user' | 'agent' | 'call' | 'result' | 'work' | 'plain';
/**
 * `area`: only lets the rail find it; `failed`: a result that says so; `name` and `line`: the folded row of a tool, a call, a
 * result or thinking – the piece itself stays whole; `tools`: how many tools a tool's row stands for. A `name` without a `line`
 * is what an open piece is called, over its head line.
 */
export interface ContextBlock extends ContextPiece { kind: ContextKind; area?: ContextArea; failed?: true; name?: string; line?: string; tools?: number }

/** A tool by its short name: Autark's "mcp__workforce__tasks__save" is tasks.save, another server's "mcp__other__do_it" other.do_it, any other name as it is. */
export const toolName = (name: string): string => (name.startsWith('mcp__') ? name.replace(/^mcp__(workforce__)?/, '').replace(/__/g, '.') : name);

/** The most characters of a folded piece's line. */
export const LINE = 300;
/** A text as one line of at most LINE characters, never cut inside a character. */
export function oneLine(text: string): string {
  const flatText = text.slice(0, LINE * 8).replace(/\s+/g, ' ').trim();
  if (flatText.length <= LINE) return flatText;
  const end = /[\uD800-\uDBFF]/.test(flatText[LINE - 2]!) ? LINE - 2 : LINE - 1;
  return `${flatText.slice(0, end)}…`;
}

const AREA: Record<string, ContextArea> = { system: 'system', instructions: 'system', tools: 'tools', builtIn: 'tools', earlier: 'chat', messages: 'chat', input: 'chat', work: 'chat' };
const ROLE: Record<string, ContextKind> = { system: 'system', developer: 'system', assistant: 'agent', tool: 'result', user: 'user' };
/** The app's own record (ContextWork) has no roles. */
const OWN: Record<string, ContextKind> = { answer: 'agent', update: 'agent', said: 'user' };
const CALL = /(^|_)(tool_use|calls?)$/, RESULT = /(^|_)(output|tool_result)$/, WORK = /^(redacted_)?thinking$|^(reasoning|thought|plan)$/;
const FOLDS = new Set<ContextKind>(['tool', 'call', 'result', 'work']);
/** The handover an agent wrote when it compacted, as the app opens it: a text of its own, or behind one of the app's two lines in
 *  the same one (runtime/context/fresh-start.ts and projection.ts, which the UI may not import: a test keeps the words alike). */
const HANDOVER = /^(?:(?:What follows is my handover[^\n]*|What came before:)\n\n)?Where I stand:\n/;
/** Beta (CEO 20.12.2026): the agent's line to its chat stands open like one. In any engine's name for the tool, also run through tools.call. */
const CHAT_SEND = /(^|[._])chat(\.|__)send$/;
/** What a folded row leaves to the opened piece: where it stands, its ids, and settings that say nothing of what it is. */
const ASIDE = /^(role|type|kind|ok|is_error|strict|eager_input_streaming|cache_control\..+)$|(^|[._])id$/;
/** The head line of a list inside a piece, where its text begins: "content 1 · type: text · text:". */
const INNER = /^\S+ \d+ · type: \S+ · \S+:\s/;

/** A thought whose engine hands out a summary only (runtime/engines/claude/bodies.ts): its row says so too. */
const SUMMARY = 'thinking_summary';
/** A tool's name and what names a result's call, under each provider's own field. */
const TOOL_NAME = ['name', 'function.name'];
const ANSWERS = ['tool_use_id', 'tool_call_id', 'call_id'];
/** Where a tool's description begins inside its text, and the first field after it. */
const DESCRIBED = /(^|\n)(function\.)?description:[ \n]/;
const SCHEMA_FIELD = /\n(function\.)?(input_schema|inputSchema|parameters|output_schema|strict)[.:]/;
/** The tools a namespace (Codex) holds: each has its own head line in the namespace's text. */
const NAMESPACED = /^tools \d+ · (?:[^\n]*? · )?name: (\S+)/gm;

/** The line Claude Code puts first in its system prompt. */
const BILLING = 'x-anthropic-billing-header:';
/** What it sends along for the provider only. Any other part of a request that has no kind stays open. */
const TECHNICAL = new Set(['betas', 'context_management', 'data_flow']);

/** A function with nothing long in it stands as JSON under "function:" (Chat Completions): its fields, read from there. */
function held(body: string): Rec {
  try { const value: unknown = JSON.parse(body); return isRec(value) ? value : {}; } catch { return {}; }
}

/** The pieces with how each is drawn. */
export function overlay(text: readonly ContextPiece[]): ContextBlock[] {
  let area: ContextArea | undefined, prompt = false, before = '', role = '', outer: string[] = [], answered: string | undefined;
  const called = new Map<string, string>(); // a call's id → its tool, for the row of its result
  return text.map((piece, index) => {
    const parts = piece.head.split(DOT), marks = new Map<string, string>(), places: string[] = [], types: string[] = [], first: string[] = [];
    let below = '';
    for (const part of parts) {
      const [, key, value] = /^([^\s:]+): (.+)$/.exec(part) ?? [];
      if (key === 'type' || key === 'kind') (places.length > 1 ? types : first).push(value!);
      if (key) marks.set(key, value!); else if (part.endsWith(':') && !/\s/.test(part)) below = part.slice(0, -1); else places.push(part.replace(/ \d+:?$/, ''));
    }
    // A message's later parts stand under its place only; its role and type are those its first part named.
    // "earlier N" is a whole turn instead: each input and work item gets its own piece, not the previous item's role or type.
    const same = places[0] !== 'earlier' && parts[0] === before;
    role = marks.get('role') ?? (same ? role : '');
    if (!same || first.length) outer = first;
    before = parts[0]!;
    const all = [...outer, ...types], type = all.at(-1) ?? '', top = places[0] ?? below, own = places.at(-1) ?? below;
    const says = (word: RegExp) => [...all, own].find((one) => word.test(one));
    const call = says(CALL), result = says(RESULT), work = says(WORK);
    let kind: ContextKind = top === 'tools' ? 'tool' : call ? 'call' : result ? 'result' : work ? 'work' : own === 'tools' ? 'tool' // Codex: a developer item of its input holds them
      : ROLE[role] ?? OWN[type] ?? (AREA[top] === 'system' ? 'system' : own === 'input' && !type ? 'user' : 'plain');
    if (kind === 'call' && ['name', 'function.name', 'input.name'].some((key) => CHAT_SEND.test(marks.get(key) ?? ''))) kind = 'agent';
    // The system prompt can be a message; one after the prompt and the tools belongs to the chat.
    area = kind === 'system' && area !== 'chat' && (area === 'system' || !prompt) ? 'system' : AREA[kind === 'tool' ? 'tools' : top] ?? area;
    prompt ||= area === 'system';
    const block: ContextBlock = { ...piece, kind, ...(area ? { area } : {}), ...(marks.get('is_error') === 'true' || marks.get('ok') === 'false' ? { failed: true as const } : {}) };
    const fn = below === 'function' ? held(piece.body) : {};
    const named = TOOL_NAME.map((key) => marks.get(key)).find(Boolean) ?? str(fn.name), tool = named && toolName(named);
    if (call && tool) for (const id of [marks.get('id'), marks.get('call_id')]) if (id) called.set(id, tool);
    // A result's later parts answer the same call.
    answered = kind === 'result' ? tool ?? called.get(ANSWERS.map((key) => marks.get(key)).find(Boolean) ?? '') ?? (same ? answered : undefined) : undefined;
    // What the program says of itself comes folded, so a phone opens on what a person can rework (CEO 25.12.2026).
    if (kind === 'plain' && !index && !piece.body) return { ...block, name: 'request settings', line: oneLine(piece.head) };
    const field = top.split('.')[0]!;
    if (kind === 'plain' && TECHNICAL.has(field)) return { ...block, name: field, line: oneLine(piece.body || piece.head) };
    if (kind === 'system' && piece.body.startsWith(BILLING)) return { ...block, name: 'billing header', line: oneLine(piece.body.slice(BILLING.length)) };
    // The handover is named, whoever's turn it is (CEO 25.12.2026: it is the agent's own words, he looks for it). A line to a chat is no handover.
    if (!FOLDS.has(kind)) return !call && HANDOVER.test(piece.body) ? { ...block, name: 'My handover' } : block;
    const gist = [...marks].filter(([key, value]) => !ASIDE.test(key) && !TOOL_NAME.includes(key) && value !== 'null').map(([key, value]) => (/(^|\.)name$/.test(key) ? value : `${key.replace(/^.*\./, '')}: ${value}`));
    if (kind === 'tool') {
      const inside = type === 'namespace' ? [...piece.body.matchAll(NAMESPACED)].map((found) => toolName(found[1]!)) : [];
      const found = DESCRIBED.exec(piece.body), from = below.endsWith('description') ? 0 : found ? found.index + found[0].length : -1;
      const about = from >= 0 ? piece.body.slice(from).split(SCHEMA_FIELD)[0]! : str(fn.description) ?? gist.join(' ');
      const bare = type && type !== 'function' ? type : parts.find((part) => part.startsWith('tools ')) ?? parts[0]!; // a provider's own tool has only its type
      return { ...block, name: tool ?? bare, line: inside.length ? inside.join(', ') : oneLine(about), tools: own === 'tools' ? inside.length || 1 : 0 };
    }
    const name = kind === 'call' ? tool ?? call : kind === 'result' ? answered && `${answered} result` : work && below === SUMMARY ? 'thinking summary' : work;
    return { ...block, name: name ?? result ?? role, line: oneLine([...gist, piece.body.replace(INNER, '')].join(' ')) };
  });
}

// ---- 3. the live block's parts that have a stop of their own

/** A part of a live block that the rail has a stop for: the block it stands in, where in that block's text it begins (its heading) and what comes after it begins, and how many it lists. */
export interface LiveRange { name: 'skills' | 'models'; block: number; at: number; to: number }
export interface LiveSection extends LiveRange { count: number; more?: LiveRange[] }

/** Claude Code can put its own label in front of each live block. */
const LIVE = /(?<=(?:^|\n\n)(?:UserPromptSubmit hook additional context: )?)<live>\n[\s\S]*?\n<\/live>(?=\n|$)/g;
/** A tool result holds one only where the app brought it again after a compaction (agents/live-again.ts): any other there is a file or a text the agent read. */
const AGAIN = 'as things are now:\n\n';
/** A models table in a text (its header line begins "model | "): where it stands, its columns and each model's cells. */
export interface ModelTable { from: number; to: number; columns: string[]; rows: string[][] }

export function modelTables(text: string): ModelTable[] {
  const out: ModelTable[] = [];
  for (const header of text.matchAll(/^model \| .+$/gm)) {
    const columns = header[0].split(' | '), rows: string[][] = [];
    let to = header.index! + header[0].length;
    while (text[to] === '\n') {
      const end = text.indexOf('\n', to + 1), cells = text.slice(to + 1, end < 0 ? text.length : end).split(' | ');
      if (cells.length !== columns.length) break;
      rows.push(cells);
      to = end < 0 ? text.length : end;
    }
    if (rows.length) out.push({ from: header.index!, to, columns, rows });
  }
  return out;
}

const SECTIONS: Array<[LiveSection['name'], RegExp, (section: string) => number]> = [
  ['skills', /^# My skills$/gm, (section) => section.split('\n').filter((line) => line.startsWith('- ')).length],
  ['models', /^# Models$/gm, (section) => modelTables(section)[0]?.rows.length ?? 0],
];

/** A recorded callback belongs to one turn. Its first input can also carry the turn's short fields (work: []). */
function hookTurn({ kind, head }: ContextBlock) {
  if (kind !== 'plain' || !/(?:^| · )input \d+ · type: UserPromptSubmit · text:$/.test(head)) return undefined;
  return head.startsWith('input ') ? 'current' : /^earlier \d+\b/.exec(head)?.[0];
}

/** Each part as the newest live block that has it says it, in the text's order: later blocks leave out what did not change. */
export function liveSections(blocks: readonly ContextBlock[]): LiveSection[] {
  const newest = new Map<LiveSection['name'], LiveSection>();
  // A large catalogue can take more than one hook callback. One system message on the wire, or consecutive
  // UserPromptSubmit inputs in the app record. No continuation across messages or in a person's quoted text.
  let tail: { section: LiveSection; block: number; end: number } | undefined;
  blocks.forEach((piece, block) => {
    const { kind, body } = piece;
    if (kind === 'agent' || kind === 'work' || kind === 'tool' || !body.includes('<live>')) return;
    const turn = hookTurn(piece);
    for (const live of body.matchAll(LIVE)) {
      if ((kind === 'call' || kind === 'result') && !body.slice(0, live.index).endsWith(AGAIN)) continue;
      const close = live.index! + live[0].length - '\n</live>'.length;
      const label = 'UserPromptSubmit hook additional context: ';
      const hooked = kind === 'system' && body.slice(live.index! - label.length, live.index) === label;
      const previous = tail;
      tail = undefined;
      const end = close + '\n</live>'.length;
      if (previous && ((hooked && previous.block === block && /^\n{2,}$/.test(body.slice(previous.end, live.index! - label.length)))
        || (turn && previous.block + 1 === block && live.index === 0 && previous.end === blocks[previous.block]!.body.length
          && hookTurn(blocks[previous.block]!) === turn))) {
        const at = live.index! + '<live>\n'.length, blank = body.indexOf('\n\n', at), last = blank < 0 || blank > close;
        const rows = body.slice(at, last ? close : blank).split('\n');
        if (rows.every((row) => /^- \S+ – "/.test(row))) {
          const { section } = previous;
          section.count += rows.length;
          (section.more ??= []).push({ name: 'skills', block, at, to: last ? close + 1 : blank + 2 });
          if (last) tail = { section, block, end };
        }
      }
      for (const [name, heading, count] of SECTIONS) {
        const found = [...live[0].matchAll(heading)].at(-1);
        if (!found) continue;
        const at = live.index! + found.index!, blank = body.indexOf('\n\n', at), last = blank < 0 || blank > close; // a section ends at the next blank line, the last one with the block
        const section = { name, block, at, to: last ? close + 1 : blank + 2, count: count(body.slice(at, last ? close : blank)) };
        newest.set(name, section);
        if (name === 'skills' && last && (hooked || turn)) tail = { section, block, end };
      }
    }
  });
  return [...newest.values()].sort((a, b) => a.block - b.block || a.at - b.at);
}

// ---- the file, the JSON, the size

/** The whole context as one plain-text file: the text of the screen. */
export const contextFile = (head: string, text: readonly ContextPiece[]): string => `${[head, ...text.map(pieceText)].join('\n\n')}\n`;

/** The snapshot as pure JSON, for a person's file (CEO wish T14): the request whole, nothing added; undefined when only its cut end is kept. */
export function contextJson(raw: string): string | undefined {
  try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return undefined; }
}

/** About how many tokens the snapshot holds (4 characters a token); the provider's own count may differ. */
export const contextTokens = (raw: string): number => Math.round(raw.length / 4);

// ---- the app's own record

/** A tool as the engine names it to its model; its schema under the engine's own field (`input_schema`: Claude Code's). */
export interface ContextTool { name: string; description?: string; input_schema?: unknown; inputSchema?: unknown }
export type ContextWork =
  | { kind: 'update' | 'thought' | 'plan' | 'said' | 'answer' | 'compacted'; text: string }
  /** `cut`: only a part of the arguments is kept; `script`: called from a script of the engine that is not recorded itself. */
  | { kind: 'call'; name: string; args?: string; cut?: true; script?: true; result?: string; ok?: boolean };
/** One turn of an engine's session: what went in, then what the agent did. */
export interface ContextTurn { input: Array<string | { type: 'UserPromptSubmit'; text: string } | { role: 'developer'; text: string }>; work: ContextWork[] }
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
export function engineInput(body: unknown): { system?: string; earlier: ContextTurn[]; input: ContextTurn['input']; builtIn?: string[] } | undefined {
  if (!isRec(body)) return undefined;
  const params = isRec(body.params) ? body.params : undefined;
  const line = isRec(body.stdin) && isRec(body.stdin.message) ? body.stdin.message.content : body.stdin;
  const given = line ?? params?.input ?? params?.prompt ?? (isRec(body.system) ? body.input : undefined);
  if (given === undefined) return undefined;
  const own = isRec(body.system) ? body.system : undefined;
  let prompt = str(body.system) ?? str(body.baseInstructions) ?? str(own?.stable);
  // Codex takes a developer message before the user input. Claude Code takes hook answers after it; only its own
  // request body can show what role it gave them. Keep those replies distinct from the user's text.
  const input: ContextTurn['input'] = [...texts(own?.standing), ...texts(own?.volatile), ...texts(given)].map((text) => {
    const inside = prompt === undefined ? INSTRUCTIONS.exec(text) : null;
    if (!inside) return text;
    prompt = inside[1];
    return text.slice(inside[0].length);
  }).filter((text) => text.trim());
  if (isRec(body.developer)) input.unshift(...texts(body.developer.content).map((text) => ({ role: 'developer' as const, text })));
  for (const text of texts(body.hook)) input.push({ type: 'UserPromptSubmit', text });
  const builtIn = list(body.builtIn).map(String);
  return { ...(prompt ? { system: prompt } : {}), earlier: givenTurns(body.earlier), input, ...(builtIn.length ? { builtIn } : {}) };
}

