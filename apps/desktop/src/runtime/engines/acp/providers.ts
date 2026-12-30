// Plan CLIs on the generic ACP engine (PR8): Gemini CLI (Google sign-in), GitHub Copilot CLI and –
// B-044 – Kimi Code (the Kimi membership). One table per CLI: its executable; the ACP launch flag or
// subcommand, read once per executable from its own `--help` (else the known form: `gemini
// --experimental-acp`, `copilot --acp`, `kimi acp`); its sign-in – Gemini CLI through ACP
// authenticate with its Google method (the CLI opens the browser), Copilot CLI with its own /login
// and Kimi Code with `kimi login` (OAuth device code) in a visible terminal (accounts/sign-in.ts);
// and the status probe (ACP initialize + session/new in the neutral folder: the engine's account
// check, and probeSignedIn for detection in a short-lived process). Copilot CLI has no home variable
// Workforce could verify, so it keeps one sign-in per PC in its default home; Kimi Code's documented
// KIMI_CODE_HOME (default ~/.kimi-code) and – AF-024 (Autark-Plus) – Gemini CLI's documented
// GEMINI_CLI_HOME (the root its `.gemini` folder is created in, default the user's home) give each added
// account its own home like CODEX_HOME (`home`; a login found in the default home is adopted as for Codex).
// Google Antigravity (07.12.2026): Google stopped serving personal Google accounts through Gemini CLI on
// 18.06.2026; its successor, the Antigravity CLI, speaks ACP as `agy acp` (antigravity.google/docs, ACP;
// seen with 1.5.25: initialize, `oauth-personal` opens the browser, HTTP MCP only with --process-per-session).
// It keeps its token in the operating system's keyring, so a PC holds one Google sign-in (no home).
// Grok Build (#28, ported from Autark-Plus): xAI's official `grok` CLI for a SuperGrok or X Premium+ subscription,
// ACP over `grok agent stdio` (a fixed command, no `--help` read), `grok login` in a visible terminal, a home per
// account (GROK_HOME, default ~/.grok, login in auth.json). It refuses session/new until the client authenticates with
// its saved sign-in (`cached_token`, offered by initialize only when there is one), so the launch carries `silentAuth`.
// Its launches switch off self-update, memory, goals, subagents, workflows and the Claude/Cursor scanners, which would
// pull the person's CLAUDE.md and ~/.claude MCP servers into every session (GROK_LEAN_ENV). Autark installs the
// classic CLI (x.ai/cli/install.*, 1.0.x), whose sign-in is xAI's own; the "unified" 2.x signs in through Cursor.
// A CLI may read its own project settings in the turn's folder (.gemini/settings.json, Kimi Code's .kimi-code/…) –
// the agent's folder, like every engine's own configuration there. Gemini CLI's launches set its API-key
// and Vertex AI variables empty (GOOGLE_SIGN_IN_ONLY), so a plan account is meant to use only its
// Google sign-in and not bill per use – one more point for the live check.
// B-049 F3 – "our system prompt only, minimal built-in tools", per CLI as far as its docs go (28.10.2026; none of
// the three is installed here, nothing is verified live). Each flag goes only to a CLI whose own `--help` lists
// it (`lean`), so an older CLI starts as before; whether a flag also acts in ACP mode is part of the live check.
// - Gemini CLI: GEMINI_SYSTEM_MD=<file> replaces the whole built-in system prompt ("a full replacement, not a
//   merge"): ACP_SYSTEM_PROMPT, written once into the app's prompt folder (AcpLaunchDeps.promptDir; nothing
//   without it); `--allowed-mcp-server-names workforce` keeps only our hub. Not done: tools.core/tools.exclude,
//   skills.enabled, hooksConfig.enabled and context settings exist only as settings.json keys (a system-defaults
//   file via GEMINI_CLI_SYSTEM_DEFAULTS_PATH would be the way, not built); `-e none` is not in Google's docs;
//   whether GEMINI.md memory is still appended to a replaced prompt is not documented.
// - Copilot CLI: `--no-custom-instructions` (AGENTS.md, CLAUDE.md, GEMINI.md, .github/instructions, ~/.copilot
//   instructions), `--disable-builtin-mcps` (github-mcp-server), `--no-ask-user`, `--excluded-tools=` the built-ins
//   outside the core (COPILOT_EXCLUDED_TOOLS; shell, view/create/edit/apply_patch, glob/grep stay). Not possible:
//   replacing its system prompt (no documented option); `--available-tools` is not used (its effect on MCP tools is
//   undocumented).
// - Kimi Code: `kimi acp` documents no option (--agent-file, --skills-dir belong to the main command), so nothing
//   is passed. Possible later: `$KIMI_CODE_HOME/SYSTEM.md` "fully replaces" the main agent's prompt (and without
//   ${agents_md}/${skills} no AGENTS.md or skill list) – a file in the account's own home, not written today.
// Owns: the table, the launch args from --help, the AcpResolver and the choice of sign-in method.
// Never: reads the CLIs' home or token files, passes provider API keys (childEnv strips them),
// installs a CLI, starts one in the process cwd or the workspace, writes into a CLI home, or passes a flag
// the CLI's `--help` does not list (apart from the known ACP form).

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { signInStopped, type Account, type ProviderId } from '../../../shared/model/providers.ts';
import type { Supervisor } from '../../system/supervisor.ts';
import type { CliId, Executable, ExecutableFinder } from '../../accounts/executables.ts';
import { runCli } from '../../accounts/cli.ts';
import { childEnv } from '../codex/server.ts';
import { AcpProcess, type AcpLaunch } from './process.ts';
import { planDecisions, type PlanDecisions } from './copilot-decisions.ts';
import { quotaReader, type QuotaMemory } from './quota.ts';
import { isAuthError, type AuthMethod } from './protocol.ts';
import { HUB_SERVER, isRecord, str } from '../shared.ts';
import { WorkforceError } from '../../../shared/errors.ts';

export type AcpPlanProvider = 'gemini-cli' | 'antigravity' | 'copilot' | 'kimi-cli' | 'grok-cli';

export interface AcpProviderSpec {
  provider: AcpPlanProvider;
  /** The executable (ExecutableFinder id). */
  cli: Extract<CliId, 'gemini' | 'agy' | 'copilot' | 'kimi' | 'grok'>;
  name: string;
  /**
   * ACP flags (or a subcommand such as `acp`), preferred first: the first one the CLI's `--help` lists is used, else
   * `fallback`. None (and no `lean`): the launch is `fallback` + `fixed` and `--help` is never read.
   */
  flags: string[];
  fallback: string;
  /** Options of the ACP subcommand every launch passes (the CLI's own `--help` does not list them). */
  fixed?: readonly string[];
  /** 'acp': ACP authenticate with the first method `method` matches; 'terminal': the CLI's own sign-in in a window. */
  signIn: 'acp' | 'terminal';
  method?: RegExp;
  /** #28: the auth method that only reuses the sign-in the CLI already holds (AcpLaunch.silentAuth). */
  silentAuth?: RegExp;
  /** Variables every launch of the agent sets (its detection probe included). */
  env?: Readonly<Record<string, string>>;
  /** The variable that points the CLI at an account's own home (isolated accounts, cli-homes.ts); none = one sign-in per PC. */
  home?: string;
  /** Variables a launch in an account's own home sets too, so its sign-in stays in that home. */
  homeEnv?: Readonly<Record<string, string>>;
  /** B-049 F3: launch options that cut the CLI's own context and tools, each only when the CLI's `--help` lists its flag. */
  lean?: readonly LeanFlag[];
  /** B-049 F3: the variable that replaces the CLI's whole built-in system prompt with a file (ACP_SYSTEM_PROMPT). */
  systemPromptEnv?: string;
}

/** A documented launch option; `flag` must appear in the CLI's own `--help`, else the launch stays as it was (no refusal possible). */
export interface LeanFlag { flag: string; args: readonly string[] }

/**
 * B-049 F3: the system prompt a plan CLI gets instead of its own (one file per CLI, the same for every session of
 * its process): the agent's real instructions travel in each session's first prompt (engine.ts).
 */
export const ACP_SYSTEM_PROMPT = [
  'I am an agent of Autark.',
  'The first message of a session carries my standing instructions in a <my-instructions> block and my live context in a <live> block.',
  'Later messages bring a <live> block with what changed since; each section in it replaces the same section before.',
  'A <system-reminder> block comes from Autark, not from a person: it says what changed of my standing instructions, and what it says holds.',
  'I work with the tools this session offers.',
].join('\n');

/** Copilot CLI's built-in tools outside the execution core (docs.github.com cli-command-reference, 28.10.2026). */
export const COPILOT_EXCLUDED_TOOLS: readonly string[] = ['web_fetch', 'task', 'list_agents', 'read_agent', 'write_agent', 'skill'];

/**
 * Gemini CLI set up for an API key or Vertex AI (Application Default Credentials) bills per use, so
 * a plan account would spend money as if free. Its launches set the key and the Vertex AI selection
 * empty: childEnv only removes the keys, and the CLI fills only unset variables from its own .env
 * files (~/.gemini/.env, ~/.env, folders above its cwd) – to confirm in the live check. A CLI set up
 * that way then asks for the Google sign-in. GOOGLE_CLOUD_PROJECT stays (a Code Assist licence's
 * Google sign-in needs it).
 */
export const GOOGLE_SIGN_IN_ONLY: Readonly<Record<string, string>> = {
  GEMINI_API_KEY: '', GOOGLE_API_KEY: '', GOOGLE_GENAI_USE_VERTEXAI: '', GOOGLE_APPLICATION_CREDENTIALS: '', GOOGLE_CLOUD_LOCATION: '',
};

/**
 * #28 (Autark-Plus): Grok Build's own switches, all off – it never updates itself under a turn, keeps no memory, goals,
 * subagents or background workflows of its own, and reads no Claude Code or Cursor skills, rules, agents, MCP servers
 * or hooks. (Key variables are removed by childEnv: a plan account never bills an API key.)
 */
export const GROK_LEAN_ENV: Readonly<Record<string, string>> = {
  GROK_DISABLE_AUTOUPDATER: '1', GROK_MEMORY: '0', GROK_GOAL: '0', GROK_SUBAGENTS: '0', GROK_WORKFLOWS: '0',
  ...Object.fromEntries(['CLAUDE', 'CURSOR'].flatMap((other) => ['SKILLS', 'RULES', 'AGENTS', 'MCPS', 'HOOKS'].map((what) => [`GROK_${other}_${what}_ENABLED`, '0']))),
};

export const ACP_PROVIDERS: Readonly<Record<AcpPlanProvider, AcpProviderSpec>> = {
  'gemini-cli': {
    provider: 'gemini-cli', cli: 'gemini', name: 'Gemini CLI', flags: ['--acp', '--experimental-acp'], fallback: '--experimental-acp',
    signIn: 'acp', method: /oauth|google/i, env: GOOGLE_SIGN_IN_ONLY,
    // AF-024 (Autark-Plus): several Google sign-ins side by side. Gemini CLI writes oauth_creds.json unless
    // GEMINI_FORCE_ENCRYPTED_FILE_STORAGE is 'true' – then one keychain entry serves every home (read in 0.72.1).
    home: 'GEMINI_CLI_HOME', homeEnv: { GEMINI_FORCE_ENCRYPTED_FILE_STORAGE: 'false' },
    // B-049 F3: only our hub among MCP servers (no user or extension server); GEMINI_SYSTEM_MD: "a full replacement, not a merge".
    lean: [{ flag: '--allowed-mcp-server-names', args: ['--allowed-mcp-server-names', HUB_SERVER] }], systemPromptEnv: 'GEMINI_SYSTEM_MD',
  },
  // A personal Google account (free or Google AI Pro/Ultra). ADC would bill a Cloud project: off like the keys.
  antigravity: {
    provider: 'antigravity', cli: 'agy', name: 'Google Antigravity', flags: ['acp'], fallback: 'acp', fixed: ['--process-per-session'],
    signIn: 'acp', method: /^oauth-personal\b/i, env: { ...GOOGLE_SIGN_IN_ONLY, AGY_ADC_AUTH: '' },
  },
  copilot: {
    provider: 'copilot', cli: 'copilot', name: 'Copilot CLI', flags: ['--acp'], fallback: '--acp', signIn: 'terminal',
    // B-049 F3: no AGENTS.md/CLAUDE.md/copilot-instructions, no built-in GitHub MCP server, no ask_user, no tools outside the core.
    lean: [
      { flag: '--no-custom-instructions', args: ['--no-custom-instructions'] },
      { flag: '--disable-builtin-mcps', args: ['--disable-builtin-mcps'] },
      { flag: '--no-ask-user', args: ['--no-ask-user'] },
      { flag: '--excluded-tools', args: [`--excluded-tools=${COPILOT_EXCLUDED_TOOLS.join(',')}`] },
    ],
  },
  // kimi.com/code/docs: `kimi acp` (JSON-RPC on stdio), `kimi login` (device code, exit 0/1), KIMI_CODE_HOME.
  // B-049 F3: `kimi acp` documents no option; --agent-file/--skills-dir belong to the main command, so none is passed.
  'kimi-cli': { provider: 'kimi-cli', cli: 'kimi', name: 'Kimi Code', flags: ['acp'], fallback: 'acp', signIn: 'terminal', home: 'KIMI_CODE_HOME' },
  // #28 (Autark-Plus): docs.x.ai/build: `grok agent stdio` (ACP), `grok login`, GROK_HOME.
  'grok-cli': {
    provider: 'grok-cli', cli: 'grok', name: 'Grok Build', flags: [], fallback: 'agent', fixed: ['stdio'],
    signIn: 'terminal', home: 'GROK_HOME', silentAuth: /^cached[_-]?token$/i, env: GROK_LEAN_ENV,
  },
};

/** The variables that point an ACP plan CLI at the account's own home (none for its default home or a CLI without one). */
export function acpHomeEnv(account: Pick<Account, 'provider' | 'home'>): Record<string, string> {
  const spec = acpProvider(account.provider);
  return spec?.home && account.home ? { ...spec.homeEnv, [spec.home]: account.home } : {};
}

export function acpProvider(provider: ProviderId): AcpProviderSpec | undefined {
  return Object.hasOwn(ACP_PROVIDERS, provider) ? ACP_PROVIDERS[provider as AcpPlanProvider] : undefined;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const listedIn = (help: string, flag: string) => new RegExp(`(?<![\\w-])${escaped(flag)}(?![\\w-])`).test(help);

/**
 * The ACP flag a CLI's `--help` lists (preferred first; `--acp` never matches inside `--experimental-acp`), else the
 * known form; then (B-049 F3) each lean option whose flag that `--help` lists.
 */
export function acpArgs(spec: AcpProviderSpec, help: string): string[] {
  const listed = spec.flags.find((flag) => listedIn(help, flag));
  return [listed ?? spec.fallback, ...(spec.fixed ?? []), ...(spec.lean ?? []).filter((lean) => listedIn(help, lean.flag)).flatMap((lean) => lean.args)];
}

/** The sign-in among the agent's ACP methods that `spec.method` names – never an API key or Vertex AI method. */
export function signInMethod(spec: AcpProviderSpec, methods: readonly AuthMethod[]): AuthMethod | undefined {
  if (!spec.method) return undefined;
  return methods.find((method) => {
    const text = `${method.id} ${method.name}`;
    return spec.method!.test(text) && !/api[\s_-]?key|vertex/i.test(text);
  });
}

export interface AcpLaunchDeps {
  finder: ExecutableFinder;
  supervisor: Supervisor;
  /** The neutral folder `--help` runs in (the empty engine folder or the app temp), never the process cwd. */
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /**
   * B-049 F3: a folder of the app's own (never a workspace or a CLI home) for the replacement system prompt
   * files (`<provider>-system.md`); without it no CLI's built-in prompt is replaced.
   */
  promptDir?: string;
  /** Writes such a file, creating its folder (the disk, mode 0600, when not given). */
  writeFile?: (file: string, text: string) => Promise<void>;
  now?: () => number;
}

const writeOwnFile = async (file: string, text: string) => {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, text, { mode: 0o600 });
};

/** AF-024 (Autark-Plus #24): `gemini --help` took 15.5 s after a fresh npm install on Windows; 10 s timed out every time. */
export const HELP_TIMEOUT_MS = 30_000;

/** Launches for ACP plan accounts; `--help` is read once per executable (again after a timeout). */
export class AcpLaunches {
  private readonly deps: AcpLaunchDeps;
  private readonly args = new Map<string, Promise<string[]>>();
  private readonly prompts = new Map<string, Promise<Record<string, string>>>(); // B-049 F3: provider → its prompt variable
  private readonly quotas = new Map<string, QuotaMemory>(); // 2.1.118: provider and home → when its plan was asked last

  private readonly decisions = new Map<string, PlanDecisions>(); // 18.1.22: the same login → its one decision connection

  constructor(deps: AcpLaunchDeps) { this.deps = deps; }

  /** The AcpResolver: the agent an ACP plan account starts (in its own home, if it has one); undefined when its CLI is not installed. */
  async resolve(account: Pick<Account, 'provider' | 'home'>): Promise<AcpLaunch | undefined> {
    const spec = acpProvider(account.provider);
    const exe = spec ? await this.deps.finder.find(spec.cli) : null;
    return spec && exe ? this.launch(spec, exe, acpHomeEnv(account)) : undefined;
  }

  /** `home`: the account's home variable (acpHomeEnv); detection probes the default home without one. */
  async launch(spec: AcpProviderSpec, exe: Executable, home: Record<string, string> = {}): Promise<AcpLaunch> {
    const launch: AcpLaunch = { name: spec.name, command: exe.command, args: [...exe.prefixArgs, ...await this.flags(spec, exe)] };
    const prompt = await this.systemPrompt(spec);
    if (spec.env || Object.keys(home).length || Object.keys(prompt).length) launch.env = { ...spec.env, ...prompt, ...home };
    if (spec.silentAuth) launch.silentAuth = spec.silentAuth;
    const login = `${spec.provider}\n${Object.values(home).join('\n')}`;
    const memory = this.quotas.get(login) ?? {};
    this.quotas.set(login, memory);
    const deps = { supervisor: this.deps.supervisor, cwd: this.deps.cwd, env: childEnv(this.deps.env ?? process.env, launch.env ?? {}), now: this.deps.now };
    const quota = quotaReader(spec.provider, exe, deps, memory);
    if (quota) launch.quota = quota;
    if (spec.provider === 'copilot') {
      launch.decisions = this.decisions.get(login) ?? planDecisions(exe, deps);
      this.decisions.set(login, launch.decisions);
    }
    return launch;
  }

  /**
   * B-049 F3: `{<systemPromptEnv>: <file>}` once ACP_SYSTEM_PROMPT is written (once per provider; again after a
   * failed write). Nothing without a prompt folder or a variable – never a variable that names a missing file
   * (Gemini CLI refuses to start then).
   */
  private systemPrompt(spec: AcpProviderSpec): Promise<Record<string, string>> {
    const variable = spec.systemPromptEnv;
    const dir = this.deps.promptDir;
    if (!variable || !dir) return Promise.resolve({});
    let pending = this.prompts.get(spec.provider);
    if (!pending) {
      const file = path.join(dir, `${spec.provider}-system.md`);
      pending = (this.deps.writeFile ?? writeOwnFile)(file, `${ACP_SYSTEM_PROMPT}\n`)
        .then(() => ({ [variable]: file }), () => { this.prompts.delete(spec.provider); return {}; });
      this.prompts.set(spec.provider, pending);
    }
    return pending;
  }

  private flags(spec: AcpProviderSpec, exe: Executable): Promise<string[]> {
    if (!spec.flags.length && !spec.lean?.length) return Promise.resolve(acpArgs(spec, '')); // nothing `--help` could change
    const key = `${spec.provider}\n${exe.path}`;
    let pending = this.args.get(key);
    if (!pending) {
      const env = childEnv(this.deps.env ?? process.env, {});
      pending = runCli(this.deps.supervisor, exe, ['--help'], { env, cwd: this.deps.cwd, timeoutMs: HELP_TIMEOUT_MS, maxBytes: 64 * 1024, owner: `acp-help:${spec.provider}` })
        .then((result) => {
          if (result.timedOut) this.args.delete(key); // a slow first start: read it again next time
          return acpArgs(spec, `${result.stdout}\n${result.stderr}`);
        }, () => { this.args.delete(key); return acpArgs(spec, ''); });
      this.args.set(key, pending);
    }
    return pending;
  }
}

/**
 * Detection's sign-in probe: a short-lived agent process in the neutral folder, initialize and a
 * throwaway session/new. true = signed in, false = the agent asked for a sign-in, undefined = no
 * answer in time (or it failed otherwise). The process is stopped afterwards, also after a timeout.
 */
export async function probeSignedIn(input: {
  launch: AcpLaunch; supervisor: Supervisor; cwd: string; version: string; env?: NodeJS.ProcessEnv; timeoutMs: number; key: string;
}): Promise<boolean | undefined> {
  let proc: AcpProcess | undefined;
  const answer = (async () => {
    proc = await AcpProcess.start({ key: input.key, launch: input.launch, supervisor: input.supervisor, cwd: input.cwd, version: input.version, env: input.env, idleMs: input.timeoutMs });
    const result = await proc.conn.request('session/new', { cwd: input.cwd, mcpServers: [] }, input.timeoutMs);
    const id = isRecord(result) ? str(result.sessionId) : undefined;
    if (id && proc.info.closeSession) await proc.conn.request('session/close', { sessionId: id }, 2_000).catch(() => undefined);
    return true;
  })().catch((error: unknown) => (isAuthError(error) ? false : undefined));
  void answer.finally(() => proc?.dispose()).catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), input.timeoutMs); timer.unref?.(); });
  try { return await Promise.race([answer, late]); } finally { clearTimeout(timer); }
}

/** How long an ACP sign-in (Google's browser OAuth) waits for the person – the one clock of that sign-in. */
export const ACP_SIGN_IN_MS = 5 * 60_000;

/** The ACP engine's sign-in hooks (AcpEngine.authMethods / authenticate; 'timeout': ACP_SIGN_IN_MS ran out). */
export interface AcpSignInPort {
  authMethods(account: Account): Promise<AuthMethod[]>;
  authenticate(account: Account, methodId?: string): Promise<boolean | 'timeout'>;
  /** Ends the account's agent process with a sign-in waiting in it, so a fresh one can start (AcpEngine.stopSignIn). */
  stopSignIn?(account: Account): Promise<void>;
}

/** How an agent's own sign-in ended: signed in, or not – with the agent's reason when it refused (AF-024). */
export type SignInEnd = { ok: true } | { ok: false; message?: string };

/**
 * AF-024 (Autark-Plus #24): Google stopped serving Gemini CLI for personal Google accounts (free, AI Pro, AI Ultra)
 * on 18.06.2026 – its authenticate then answers "This client is no longer supported for Gemini Code Assist for
 * individuals …" (UNSUPPORTED_CLIENT). Code Assist Standard/Enterprise and API keys still work.
 */
export const GEMINI_PERSONAL_SIGN_IN_GONE = 'Gemini CLI no longer accepts personal Google accounts. Use “Google plan” in Settings → Models if you’re eligible for Antigravity, or connect a Gemini API key.';

/**
 * Google's known sign-in refusals, each with its next step in plain words (08.12.2026). Sources: Gemini CLI's
 * troubleshooting guide (the named-user refusal most often comes from GOOGLE_CLOUD_PROJECT left set on a personal
 * account – we pass that variable through, see above), its setup.ts (the project line) and Antigravity's FAQ (age).
 * A bare "not eligible" stays generic: it could be location or account type.
 */
const SIGN_IN_REFUSALS: ReadonlyArray<readonly [AcpProviderSpec['provider'], RegExp, string]> = [
  ['gemini-cli', /no longer supported for gemini code assist for individuals|unsupported_client/i, GEMINI_PERSONAL_SIGN_IN_GONE],
  ['gemini-cli', /must be a named user on your organization['’]s gemini code assist|lack(?:s)? a gemini code assist licen[cs]e/i,
    'If you use Gemini CLI on your own, remove GOOGLE_CLOUD_PROJECT from this PC and sign in again. In a company, ask your Google Cloud admin for a Gemini Code Assist license.'],
  ['gemini-cli', /this account requires setting the google_cloud_project/i,
    'Gemini CLI needs a Google Cloud project for this account. Ask your Google Cloud admin which project to use, then set GOOGLE_CLOUD_PROJECT to its project ID.'],
  ['antigravity', /\bage (?:is )?(?:unverified|not verified|could not be verified|cannot be verified)\b|\b(?:under 18|at least 18 years old)\b/i,
    'Google Antigravity is only for people 18 or older. If you meet that requirement, verify your age with Google and try again.'],
];

/** What the person reads when an agent refused its sign-in: a known refusal explained, else the agent's own words. */
export function signInRefusal(spec: Pick<AcpProviderSpec, 'provider' | 'name'>, message: string): string {
  const text = message.replace(/\s+/g, ' ').trim();
  const known = SIGN_IN_REFUSALS.find(([provider, pattern]) => provider === spec.provider && pattern.test(text));
  if (known) return known[2];
  return `${spec.name} refused the sign-in: ${text.length > 300 ? `${text.slice(0, 299)}…` : text}`;
}

/**
 * Starts the agent's own sign-in for `account` (ACP authenticate with the spec's method, e.g. Gemini
 * CLI's Google sign-in, which opens the browser). Resolves once it started; `done` ends with the
 * sign-in – with the agent's reason when it answered with an error. Throws 'unavailable' when the CLI
 * cannot start or offers no such method.
 */
export async function startAuthentication(engine: unknown, account: Account, spec: AcpProviderSpec): Promise<{ done: Promise<SignInEnd> }> {
  const port = engine as Partial<AcpSignInPort> | undefined;
  if (typeof port?.authMethods !== 'function' || typeof port.authenticate !== 'function') throw new WorkforceError('unavailable', `${spec.name} is not available.`);
  let methods: AuthMethod[];
  try { methods = await port.authMethods(account); }
  catch (error) { throw new WorkforceError('unavailable', error instanceof Error && error.message ? error.message : `${spec.name} could not start.`); }
  const method = signInMethod(spec, methods);
  if (!method) throw new WorkforceError('unavailable', `${spec.name} offers no sign-in Autark can start. Sign in once in ${spec.name} itself, then check again.`);
  const done = port.authenticate(account, method.id).then(
    (ok): SignInEnd => (ok === true ? { ok: true } : ok === 'timeout' ? { ok: false, message: signInStopped(ACP_SIGN_IN_MS) } : { ok: false }),
    (error: unknown): SignInEnd => (error instanceof Error && error.message ? { ok: false, message: signInRefusal(spec, error.message) } : { ok: false }),
  );
  return { done };
}
