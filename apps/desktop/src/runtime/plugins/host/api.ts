// The one object a plugin's function gets: export default (autark) => { … }. What it can do stands in the type Autark;
// everything else Autark can do goes through `autark.rpc`, the open interface (docs/OPEN_API.md).
// A slip in how it is called throws at once, with what to write instead, so the message names the author's own line.
// Runs in the plugin's process. Owns: the object, what the plugin registered with it, and the checks of that. Never: the
// pipe and the life of the process (host-main.ts).

import { mkdirSync } from 'node:fs';
import { format } from 'node:util';
import { inputSchema } from './input.ts';
import { Slip } from './problem.ts';
import { isRecord, type Offers } from './protocol.ts';

/* eslint-disable @typescript-eslint/no-explicit-any -- an author reads and passes on whatever the interface gives */

/** What a tool gets beside its input. `signal` fires when whoever asked no longer waits; the rest names who asked. */
export interface Asked { signal: AbortSignal; agentId?: string; chatId?: string; [more: string]: unknown }
/** The answer: a text, a number, an object; nothing at all is fine too. */
export type ToolRun = (input: any, asked: Asked) => unknown;

/** The turn an agent is about to begin, as a hook gets it. */
export interface Turn {
  agent: { id: string; name: string };
  /** Where it was written to; a turn that comes from no chat has none. */
  chat?: { id: string; title: string };
  /** What woke it: 'message', 'task', 'schedule', 'answer' and others; more may come. */
  reason: string;
  /** What is new for it: the unread lines of the chat, or else the note that woke it. Can be empty. */
  text: string;
}
/** A text, a list of texts, or nothing; `false` and `null` are nothing too, so `busy && 'It is busy.'` works. */
export type TurnText = string | false | null | undefined | void | Array<string | false | null | undefined>;
export type TurnRun = (turn: Turn, asked: Asked) => TurnText | Promise<TurnText>;

export interface ToolSpec { name: string; about: string; input?: Record<string, unknown>; run: ToolRun }
export interface ProviderSpec {
  id: string; name: string; protocol: string; url: string; models?: unknown[];
  /** Asked for when Autark needs it: the key, or the key and until when it holds (a time in ms). */
  key?: () => unknown;
}

export interface Autark {
  /** The plugin's name: its folder. */
  readonly id: string;
  /** Its folder on this PC. */
  readonly dir: string;
  /** The path of a folder for the files it writes, outside its own one: a change there asks for no new yes. It is there once it is asked for; an update keeps it, Remove deletes it. */
  readonly data: string;
  /** What the person entered for the `settings` in plugin.json, for example `const { town, token } = autark.settings`. Without a value a name is missing; a change starts the plugin again. */
  readonly settings: Readonly<Record<string, any>>;
  /** A call of the fixed list a plugin has (security/plugin-calls.ts), for example rpc('messages.send', { … }). */
  rpc(method: string, params?: unknown): Promise<any>;
  /** Hears an event of Autark, for example on('message.created', (data) => …). The answer takes it off again. on('stop', …) runs before the plugin ends. */
  on(event: string, listener: (data: any) => unknown): () => void;
  /** A tool every agent can use. */
  tool(name: string, about: string, run: ToolRun): void;
  tool(name: string, about: string, input: Record<string, unknown>, run: ToolRun): void;
  tool(spec: ToolSpec): void;
  /** Something the plugin's own dashboard can call. */
  method(name: string, run: ToolRun): void;
  /** 'turn': before an agent's turn, the text it returns is added, marked as the plugin's. It has 2 seconds; a turn during a call does not ask. */
  hook(name: 'turn', run: TurnRun): void;
  /** Models from somewhere else. */
  provider(spec: ProviderSpec): void;
  /** What the plugin remembers: one value, up to 256 KB. */
  state: { get(): Promise<any>; set(value: unknown): Promise<void> };
  /** Keys the plugin gets by itself, for example at a login: kept encrypted, one text for each name. `undefined`: there is none; null takes one out. */
  secret: { get(name: string): Promise<string | undefined>; set(name: string, value: string | null): Promise<void> };
  /** A line in the plugin's log; console.log does the same. */
  log(...values: unknown[]): void;
}

const NAME = /^[a-z][a-z0-9_-]{0,39}$/;
const PROVIDER_ID = /^[a-z][a-z0-9-]{0,39}$/;
const PROTOCOLS = ['openai-chat', 'openai-responses', 'anthropic', 'decision'];

type Listener = (data: any) => unknown;

/** What the plugin has registered. */
export class Registered {
  readonly tools = new Map<string, { about: string; input: Record<string, unknown>; run: ToolRun }>();
  readonly methods = new Map<string, ToolRun>();
  /** With the place where it was registered: a wrong or late answer has no line of its own. */
  readonly turns: Array<{ run: TurnRun; place: Error }> = [];
  readonly providers = new Map<string, ProviderSpec>();
  readonly listeners = new Map<string, Set<Listener>>();

  /** The events of Autark it listens to; 'stop' is a word between the plugin and its process. */
  events(): string[] { return [...this.listeners.keys()].filter((event) => event !== 'stop'); }
  /** Listening is waiting for something: the process stays for it. */
  stays(): boolean { return this.turns.length > 0 || this.events().length > 0; }

  offers(): Offers {
    return {
      tools: [...this.tools].map(([name, { about, input }]) => ({ name, about, input })),
      methods: [...this.methods.keys()],
      turn: this.turns.length > 0,
      providers: [...this.providers.values()].map(({ id, name, protocol, url, models }) => ({ id, name, protocol, url, ...(models ? { models } : {}) })),
      stays: this.stays(),
    };
  }
}

export interface ApiDeps {
  id: string;
  dir: string;
  data: string;
  settings: Record<string, unknown>;
  call(method: string, params: unknown): Promise<unknown>;
  log(text: string): void;
  /** Something was registered or taken off. */
  changed(): void;
}

export function createAutark(deps: ApiDeps, own: Registered): Autark {
  const free = (kind: string, name: string, taken: boolean): void => {
    if (taken) throw new Slip(`There are two ${kind}s with the name "${name}". Give one of them another name.`);
  };
  const tool = (...args: unknown[]): void => {
    const { name, about, input, run } = toolOf(args);
    nameOf('tool', name);
    if (typeof run !== 'function') throw new Slip(`The tool "${name}" has no function. Write: autark.tool('${name}', 'What it does.', (input) => …)`);
    if (typeof about !== 'string' || !about.trim()) throw new Slip(`The tool "${name}" says nothing about what it does. An agent picks it by that sentence: autark.tool('${name}', 'What it does.', (input) => …)`);
    free('tool', name as string, own.tools.has(name as string));
    own.tools.set(name as string, { about: about.trim(), input: inputSchema(name as string, input), run: run as ToolRun });
    deps.changed();
  };
  return {
    id: deps.id,
    dir: deps.dir,
    get data() { mkdirSync(deps.data, { recursive: true }); return deps.data; },
    settings: Object.freeze({ ...deps.settings }),
    rpc: (method, params) => deps.call(method, params),
    on(event, listener) {
      if (typeof event !== 'string' || !event) throw new Slip('on(…) starts with the name of the event: autark.on(\'message.created\', (data) => …)');
      if (typeof listener !== 'function') throw new Slip(`on('${event}') has no function. Write: autark.on('${event}', (data) => …)`);
      const all = own.listeners.get(event) ?? new Set<Listener>();
      all.add(listener);
      own.listeners.set(event, all);
      deps.changed();
      return () => {
        if (all.delete(listener) && !all.size && own.listeners.get(event) === all) own.listeners.delete(event);
        deps.changed();
      };
    },
    tool,
    method(name, run) {
      if (typeof name !== 'string' || !name || name.length > 80) throw new Slip('method(…) starts with a name: autark.method(\'list\', (input) => …)');
      if (typeof run !== 'function') throw new Slip(`The method "${name}" has no function. Write: autark.method('${name}', (input) => …)`);
      free('method', name, own.methods.has(name));
      own.methods.set(name, run);
      deps.changed();
    },
    hook(name, run) {
      if (name !== 'turn') throw new Slip(`There is no hook "${String(name)}". The one there is: autark.hook('turn', () => 'A line for the agent.')`);
      if (typeof run !== 'function') throw new Slip('hook(\'turn\') has no function. Write: autark.hook(\'turn\', () => \'A line for the agent.\')');
      own.turns.push({ run, place: new Error() });
      deps.changed();
    },
    provider(spec) {
      const checked = providerOf(spec);
      free('provider', checked.id, own.providers.has(checked.id));
      own.providers.set(checked.id, checked);
      deps.changed();
    },
    state: {
      async get() {
        const answer = await deps.call('plugins.state', { id: deps.id });
        return isRecord(answer) ? answer.state : undefined;
      },
      async set(value) { await deps.call('plugins.keep', { id: deps.id, state: value ?? null }); },
    },
    secret: {
      async get(name) {
        const answer = await deps.call('plugins.secret', { id: deps.id, name });
        return isRecord(answer) && typeof answer.value === 'string' ? answer.value : undefined;
      },
      async set(name, value) {
        if (value === undefined) throw new Slip(`secret.set('${String(name)}') has no value. To take a key out: autark.secret.set('${String(name)}', null)`);
        await deps.call('plugins.secret', { id: deps.id, name, value });
      },
    },
    log: (...values) => deps.log(format(...values)),
  };
}

/** (name, about, run), (name, about, input, run) or one object with these. */
function toolOf(args: unknown[]): { name: unknown; about: unknown; input?: unknown; run: unknown } {
  if (isRecord(args[0])) {
    const { name, about, description, input, run } = args[0];
    return { name, about: about ?? description, input, run };
  }
  const [name, about, third, fourth] = args;
  return args.length > 3 ? { name, about, input: third, run: fourth } : { name, about, run: third };
}

function nameOf(kind: string, name: unknown): void {
  if (typeof name !== 'string' || !name) throw new Slip(`A ${kind} needs a name: autark.${kind}('weather', 'Tells the weather.', (input) => …)`);
  if (NAME.test(name)) return;
  const better = name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 40);
  throw new Slip(`The ${kind} name "${name.slice(0, 80)}" does not work: small letters, digits, - and _ only, a letter first, at most 40.${NAME.test(better) ? ` "${better}" would.` : ''}`);
}

function providerOf(spec: unknown): ProviderSpec {
  const o = isRecord(spec) ? spec : {};
  const id = typeof o.id === 'string' ? o.id : '';
  if (!PROVIDER_ID.test(id)) throw new Slip(`A provider needs an id of small letters, digits and -, for example 'my-models'${id ? `; "${id.slice(0, 60)}" is not one` : ''}.`);
  const name = typeof o.name === 'string' && o.name.trim() ? o.name.trim() : id;
  if (typeof o.protocol !== 'string' || !PROTOCOLS.includes(o.protocol)) throw new Slip(`The provider "${id}" needs a protocol: ${PROTOCOLS.map((one) => `'${one}'`).join(', ')}.`);
  if (typeof o.url !== 'string' || !/^https?:\/\//.test(o.url)) throw new Slip(`The provider "${id}" needs a url that starts with https:// or http://.`);
  if (o.models !== undefined && !Array.isArray(o.models)) throw new Slip(`The models of the provider "${id}" have to be a list.`);
  if (o.key !== undefined && typeof o.key !== 'function') throw new Slip(`The key of the provider "${id}" has to be a function that gives it: key: () => …`);
  return { id, name, protocol: o.protocol, url: o.url, ...(o.models ? { models: o.models as unknown[] } : {}), ...(o.key ? { key: o.key as () => unknown } : {}) };
}
