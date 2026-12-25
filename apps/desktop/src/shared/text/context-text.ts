// The Context view's content (CEO 23.12.2026: "einfach nur ein Bildschirm und da wird einfach der komplette Text draufgegeben"): the
// last request an agent's model was sent (runtime/context/model-request.ts, the one source), written out whole as one text.
// Two steps that know nothing of each other's inside:
//  1. wholeText writes ANY request as text. It knows no provider and no part: every field stands there under its own name with
//     its whole value, text as it is and not as JSON; only what grows (LAST) goes to the end. So a part nobody has seen yet is
//     there too, and nothing can be left out by a rule that misses it.
//  2. overlay reads what stands on the screen – a piece's head line, "messages 3 · role: user · content 1 · type: text" – and
//     says how to draw it: a tint, one row to fold a tool, a call, a result or thinking to, the rail's area. What it does not
//     know stays plain, open text.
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
/** `area`: only lets the rail find it; `failed`: a result that says so; `name` and `line`: the one row a tool, a call, a result or thinking folds to – the piece itself stays whole. */
export interface ContextBlock extends ContextPiece { kind: ContextKind; area?: ContextArea; failed?: true; name?: string; line?: string }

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
/** Beta (CEO 20.12.2026): the agent's line to its chat stands open like one. In any engine's name for the tool, also run through tools.call. */
const CHAT_SEND = /(^|[._])chat(\.|__)send$/;
/** What a folded row leaves to the opened piece: where it stands and its ids. */
const ASIDE = /^(role|type|kind|ok|is_error)$|(^|[._])id$/;
/** The head line of a list inside a piece, where its text begins: "content 1 · type: text · text:". */
const INNER = /^\S+ \d+ · type: \S+ · \S+:\s/;

/** A thought whose engine hands out a summary only (runtime/engines/claude/bodies.ts): its row says so too. */
const SUMMARY = 'thinking_summary';

/** The pieces with how each is drawn. */
export function overlay(text: readonly ContextPiece[]): ContextBlock[] {
  let area: ContextArea | undefined, prompt = false, before = '', role = '', outer: string[] = [];
  return text.map((piece) => {
    const parts = piece.head.split(DOT), marks = new Map<string, string>(), places: string[] = [], types: string[] = [], first: string[] = [];
    let below = '';
    for (const part of parts) {
      const [, key, value] = /^([^\s:]+): (.+)$/.exec(part) ?? [];
      if (key === 'type' || key === 'kind') (places.length > 1 ? types : first).push(value!);
      if (key) marks.set(key, value!); else if (part.endsWith(':') && !/\s/.test(part)) below = part.slice(0, -1); else places.push(part.replace(/ \d+:?$/, ''));
    }
    // A message's later parts stand under its place only; its role and type are those its first part named.
    const same = parts[0] === before;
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
    if (!FOLDS.has(kind)) return block;
    const gist = [...marks].filter(([key, value]) => !ASIDE.test(key) && value !== 'null').map(([key, value]) => (/(^|\.)name$/.test(key) ? value : `${key.replace(/^.*\./, '')}: ${value}`));
    return { ...block, name: kind === 'tool' ? parts.find((part) => part.startsWith('tools ')) ?? parts[0]! : call ?? result ?? (work && below === SUMMARY ? 'thinking summary' : work) ?? role, line: oneLine([...gist, piece.body.replace(INNER, '')].join(' ')) };
  });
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

