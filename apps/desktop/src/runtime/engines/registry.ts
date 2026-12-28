// Engine registry: lazy construction of engines from factories, shutdown (each engine ends its idle processes itself).
// Owns: one engine instance per id and the wiring of shared deps (supervisor, finder, keys, the
// ACP agent resolver – which agent command an ACP account starts). The Codex app-server and ACP agents
// start in the empty engine folder (system/paths.ts engineCwd), never in temp: runtime helper turns
// (decisions, compaction) work in temp, and a CLI loads project config from its own process folder.
// B-072: the CLI engines (Codex, Claude Code, ACP) get the agents' env – AUTARK_DATA and the `wf` shim first on
// PATH (wf-shim.ts), built once when the first of them is. Every engine it hands out sends its model only what passed the
// vault's redactor (redactedEngine below – the one choke point at the engine-call boundary).
// Never: routes (router does) or starts processes at construction time (engines start lazily).

import { rm } from 'node:fs/promises';
import path from 'node:path';
import type { EngineId, AccountLimits, Account } from '../../shared/model/providers.ts';
import type { EngineRegistry as EngineRegistryContract } from '../contracts.ts';
import type { Engine, EngineTurnInput, TurnInputItem } from './types.ts';
import type { Supervisor } from '../system/supervisor.ts';
import type { ExecutableFinder } from '../accounts/executables.ts';
import { CodexEngine } from './codex/engine.ts';
import { ClaudeEngine } from './claude/engine.ts';
import type { TriesHost } from './claude/tries.ts';
import { OpenAiEngine } from './http/openai.ts';
import { AnthropicEngine } from './http/anthropic.ts';
import { CompatibleEngine } from './http/compatible.ts';
import { FakeEngine } from './fake.ts';
import { AcpEngine, type AcpResolver } from './acp/engine.ts';
import type { SecurityLookup } from './codex/native-gate.ts';
import type { FetchFn } from './http/common.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { engineCwd } from '../system/paths.ts';
import { gitConfigVars } from './git-signin.ts';
import { agentEnv } from './wf-shim.ts';
import type { ManagedPathStore } from './managed-path.ts';
import type { ToolOutput } from '../tools/types.ts';

export type EngineFactories = Partial<Record<EngineId, () => Engine>>;

export class EngineRegistry implements EngineRegistryContract {
  private readonly factories: EngineFactories;
  private readonly engines = new Map<EngineId, Engine>();
  private readonly redact?: RedactLookup;

  /** `redact`: the vault's redactor each model call's input passes (redactedEngine); without it the engines go as built (narrow tests). */
  constructor(factories: EngineFactories, redact?: RedactLookup) {
    this.factories = factories;
    this.redact = redact;
  }

  get(id: EngineId): Engine {
    let engine = this.engines.get(id);
    if (!engine) {
      const factory = this.factories[id];
      if (!factory) throw new WorkforceError('unavailable', 'This engine is not available.', { details: { engine: id } });
      engine = this.redact ? redactedEngine(factory(), this.redact) : factory();
      this.engines.set(id, engine);
    }
    return engine;
  }

  all(): Engine[] {
    return (Object.keys(this.factories) as EngineId[]).map((id) => this.get(id));
  }

  /** 22.12.2026: the copy of a plan CLI Autark starts changed (engines/cli-update.ts) – its engine, if built, drops what the old one said. */
  async cliChanged(id: EngineId): Promise<void> {
    await this.engines.get(id)?.cliChanged?.();
  }

  async dispose(): Promise<void> {
    await Promise.allSettled([...this.engines.values()].map((engine) => engine.dispose()));
    this.engines.clear();
  }
}

/** How long an unused program of Codex or an ACP agent stays in a phone; elsewhere ten minutes (idleShutdown). */
export const PHONE_IDLE_MS = 2 * 60_000;

/** Default wiring used by the composition root. */
export function createEngineRegistry(deps: {
  supervisor: Supervisor; finder: ExecutableFinder; paths: { temp: string; data: string; accounts?: string }; version: string;
  apiKey: (account: Account, running?: boolean) => Promise<string | undefined>;
  onLimits?: (accountId: string, limits: AccountLimits, source: Pick<Account, 'provider' | 'home'>) => void;
  /** A warning for the runtime log (Codex: why a connection closed; HTTP: a model list that was cut). */
  warn?: (message: string, data: Record<string, unknown>) => void;
  lifecycle?: (message: string, data: Record<string, unknown>) => void;
  fetch?: FetchFn; fake?: boolean;
  /** ACP accounts → the agent to start (undefined: no ACP agent is known yet, turns report it as not installed). */
  acp?: AcpResolver;
  /** Sicher-Runde 19.11.2026: the security service – in Secure mode native tools go through its gate. */
  security?: SecurityLookup;
  /** 0.3.19: the managed-shell marks of native sessions (managed-path.ts) – Claude Code and Codex resume a session after a restart only on a matching mark. */
  managed?: ManagedPathStore;
  /** 2.1.101: this runtime runs in a phone, where Codex's own sandbox cannot and Claude Code refuses bypassPermissions. */
  onPhone?: boolean;
  /** 24.12.2026: Claude Code accounts are asked for newer models than the program names (claude/tries.ts); not in a test profile or the demo. */
  claudeTries?: TriesHost;
}): EngineRegistry {
  const http = { apiKey: deps.apiKey, fetch: deps.fetch, warn: deps.warn };
  const processCwd = engineCwd(deps.paths);
  // Earlier versions wrote rebuilt session copies here; nothing reads them any more, and they hold chat history.
  void rm(path.join(deps.paths.data, 'engine-transcripts'), { recursive: true, force: true }).catch(() => undefined);
  let shared: NodeJS.ProcessEnv | undefined;
  const env = () => (shared ??= agentEnv(deps.paths.data));
  // Android allows few programs at once (system/phone-programs.ts): in a phone one that nothing uses gives its place back soon.
  const idleMs = deps.onPhone ? PHONE_IDLE_MS : undefined;
  const factories: EngineFactories = {
    codex: () => new CodexEngine({ supervisor: deps.supervisor, finder: deps.finder, cwd: processCwd, version: deps.version, onLimits: deps.onLimits, log: deps.warn, env: env(), shellEnv: gitConfigVars(env()), security: deps.security, tempDir: deps.paths.temp, managed: deps.managed, noSandbox: deps.onPhone, idleMs }),
    claude: () => new ClaudeEngine({
      supervisor: deps.supervisor, finder: deps.finder, tempDir: deps.paths.temp, env: env(),
      security: deps.security, managed: deps.managed, lifecycle: deps.lifecycle, onPhone: deps.onPhone, tries: deps.claudeTries,
    }),
    openai: () => new OpenAiEngine(http),
    anthropic: () => new AnthropicEngine(http),
    compatible: () => new CompatibleEngine(http),
    acp: () => new AcpEngine({ supervisor: deps.supervisor, launch: deps.acp ?? (async () => undefined), cwd: processCwd, version: deps.version, env: env(), security: deps.security, idleMs }),
  };
  if (deps.fake) factories.fake = () => new FakeEngine({ record: false });
  // Every model call's input passes the vault's redactor (below), reached through the security service.
  return new EngineRegistry(factories, () => { const security = deps.security?.(); return security?.redact ? (text) => security.redact!(text) : undefined; });
}

// The one choke point between Autark and a model: every engine the registry hands out (engines/registry.ts) passes what
// it is about to send through the vault's redactor first – every stored secret value becomes its handle `secret://<id>`.
// That is the whole input of a model call: the system prompt and the turn's live context, the earlier turns of a fresh
// start, the turn's input, each tool output that goes back (callTool), a steer and a kept conversation's
// start. One pass of the vault's known values over each
// text (secrets/redact.ts: a value under 8 characters only right after a secret label); nothing else is changed, and an
// engine's own tools' outputs never pass Autark (their CLI reads them itself).
// Every mode alike. A redactor that fails leaves the text as it is (the other redaction points still ran before).
// Owns: the redacting wrapper. Never: changes a non-text part (images, ids, signatures, paths of attached files) or logs a value.
/** What the wrapper reads at each call: the vault's redactor, or undefined (nothing known – the text goes as it is). */
export type RedactLookup = () => ((text: string) => string) | undefined;

const MAX_DEPTH = 12;

type Args<K extends 'steer' | 'keepOpen'> = Parameters<NonNullable<Engine[K]>>;

/** `engine` with every text it would send to its model passed through `lookup`'s redactor first. */
export function redactedEngine(engine: Engine, lookup: RedactLookup): Engine {
  const clean = (text: string): string => {
    if (!text) return text;
    try { return lookup()?.(text) ?? text; } catch { return text; }
  };
  const deep = (value: unknown, depth = 0): unknown => {
    if (typeof value === 'string') return clean(value);
    if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => deep(item, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deep(item, depth + 1)]));
  };
  const item = (one: TurnInputItem): TurnInputItem => {
    const said = 'text' in one && typeof one.text === 'string' ? { ...one, text: clean(one.text) } : one;
    return 'instead' in said && typeof said.instead === 'string' ? { ...said, instead: clean(said.instead) } : said; // 2.1.84: a recording's words
  };
  const output = (out: ToolOutput): ToolOutput => ({
    ...out,
    content: out.content.map((part) => (part.type === 'text' ? { ...part, text: clean(part.text) } : part)),
    ...(out.structured === undefined ? {} : { structured: deep(out.structured) }),
  });
  const system = (prompt: EngineTurnInput['system']) => ({
    stable: clean(prompt.stable), volatile: clean(prompt.volatile),
    ...(prompt.live ? { live: { own: clean(prompt.live.own), quoted: clean(prompt.live.quoted) } } : {}),
    ...(prompt.standing ? { standing: clean(prompt.standing) } : {}),
  });
  const run = (input: EngineTurnInput) => engine.run({
    ...input,
    system: system(input.system),
    ...(input.earlier ? { earlier: input.earlier.map((turn) => ({ ...turn, text: clean(turn.text), ...(turn.label ? { label: clean(turn.label) } : {}) })) } : {}),
    input: input.input.map(item),
    callTool: async (name, args, callId) => output(await input.callTool(name, args, callId)),
  });
  const own: Partial<Engine> = {
    run,
    // Each method changes its text and hands every other argument on as it came (`rest`). Listed by hand, steer lost `taken`:
    // no steered line counted as read, its chat ran a second turn, and the person got "I had already answered …" (08.12.2026).
    ...(engine.steer ? { steer: (...[runId, text, ...rest]: Args<'steer'>) => engine.steer!(runId, clean(text), ...rest) } : {}),
    ...(engine.keepOpen ? { keepOpen: (...[input, ...rest]: Args<'keepOpen'>) => engine.keepOpen!({ ...input, system: system(input.system) }, ...rest) } : {}),
  };
  return new Proxy(engine, {
    get(target, key) {
      if (typeof key === 'string' && Object.hasOwn(own, key)) return own[key as keyof Engine];
      const value: unknown = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
