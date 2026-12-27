// How a Claude Code turn starts (B-049 F2): our system prompt in place of Claude Code's, its built-in tools cut to the
// execution core, our hub for everything else. Every turn runs this way; a CLI too old for these flags fails the turn.
// - `--system-prompt-file`: our stable prompt only. The live context never goes there – it comes with the turn's input
//   (content.ts, live-hook.ts), so every session of an agent starts with the same cached system text.
// - `--tools`: an agent turn keeps Read, Edit, Write, Glob, Grep and WebSearch; helpers have none. Commands go through
//   Autark's masked shell.exec, never the native Bash or PowerShell tool. WebFetch remains outside this list.
// - `--disable-slash-commands`, `--settings {"disableAllHooks":true}`: no skills, commands or hooks; nothing is widened.
// - LEAN_ENV: no CLAUDE.md of any level, no auto memory, no git workflow text, none of the orders in built-in tool texts that
//   REMOVED_TOOL_TEXT lists. AGENT_ENV (an agent turn only): the prompt
//   cache is asked for one hour, whatever login the account has. AGENT_ARGS (an agent turn only): `--autocompact`, once the
//   CLI's own `--help` lists it (CliFlags) – an older CLI runs the turn without it.
// - The hub entry loads its tools upfront (`alwaysLoad`) and a hub call runs up to HUB_CALL_MS.
// What Claude Code still adds on its own (run1 recording 12.11.2026, 2.1.322, 191 requests; raw bodies 20.12.2026, 2.1.352): a
// billing header and its identity line ("You are a Claude agent, built on Anthropic's Claude Agent SDK.") as two system blocks
// before ours, and a "WebSearch takes a `mode`…" paragraph after ours; a '# Environment' message (folder, platform, shell, model,
// date); the account's e-mail as a "# userEmail" reminder in the first message; later "The user hasn't heard from you" nudges,
// background-task notices, '# Environment update' messages and file-changed notes; the tools DeferredToolPlaceholder and
// `advisor` (advisor_20260301, defer_loading) beside the built-in ones, whose texts we keep but for REMOVED_TOOL_TEXT.
// The parallel-calls line ("…otherwise you MUST wait for previous calls…") is in no request body: the API adds it.
// The e-mail reminder cannot be switched off with a plan login (live 20.12.2026, 2.1.352, its text unchanged in every run):
// CLAUDE_CODE_USER_EMAIL empty or another address, CLAUDE_CODE_DISABLE_ATTACHMENTS, CLAUDE_CODE_ACCOUNT_CONTENT_VIA_SESSION and
// CLAUDE_CODE_ATTACHMENTS_IN_USER_DATA all leave it, and CLAUDE_CODE_REMOVE_PROMPT_STRINGS reaches tool texts, not messages.
// It comes from the login's own account profile; only bare mode drops it, and bare signs in by API key only.
// Not switched on: CLAUDE_CODE_DISABLE_ATTACHMENTS (it leaves the e-mail and drops DeferredToolPlaceholder and advisor; its
// attachment layer also carries lines steered into a running turn, queued_command); CLAUDE_CODE_SILENT_TURN_REMINDER overrides
// the nudge gate – how it parses "0" is unverified.
// Owns: the start arguments, environment and hub config. Never: widens what a turn may do or drops the hub.

import type { Effort } from '../../../shared/model/providers.ts';
import type { Executable } from '../../accounts/executables.ts';
import { HUB_SERVER } from '../shared.ts';
import type { EngineTurnResult } from '../types.ts';
import { USER_SETTINGS_ONLY } from './status.ts';
import { cliModel } from './models.ts';
import { RUN_TOKENS } from '../../agents/compact.ts';

/** Claude Code compacts this far below the window it is told. */
const CLAUDE_AUTOCOMPACT = RUN_TOKENS + 33_000;

/** Claude Code's built-in tools an agent turn keeps: the execution core and its own web search. Everything else comes from our hub. The same on every platform. */
export const CORE_TOOLS: readonly string[] = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'WebSearch'];
/** Those a `readOnly` agent turn keeps (a private phone call's): none that writes a file. */
export const READING_TOOLS: readonly string[] = CORE_TOOLS.filter((tool) => tool !== 'Edit' && tool !== 'Write');

/**
 * Orders in Claude Code's built-in tool texts that no turn gets (CEO 20.12.2026: no "you must" in what the model sees), each the
 * exact text with its line end. CLAUDE_CODE_REMOVE_PROMPT_STRINGS takes them as a JSON list and cuts them from the tool texts
 * only, never from our prompt or a message (live 20.12.2026, 2.1.352: Edit's line gone, the rest of its text whole, the cache read
 * from the second call on, a line steered into a running turn still arrived). A text a later CLI words otherwise simply stays.
 * The sentence was not even true any more: an Edit of a file never read succeeded and returned the lines around the change.
 * Write's "Overwriting an existing file you haven't Read will fail." stays: it states a fact and orders nothing.
 */
export const REMOVED_TOOL_TEXT: readonly string[] = ['- You must Read the file in this conversation before editing, or the call will fail.\n'];

/**
 * Every turn process: no CLAUDE.md, no auto memory, no built-in git workflow text, no REMOVED_TOOL_TEXT, and a damaged
 * .claude.json is restored from its backup instead of ending every turn of the account (Claude Code 2.1.348+).
 */
export const LEAN_ENV: Readonly<Record<string, string>> = {
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
  CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP: '1', CLAUDE_CODE_REMOVE_PROMPT_STRINGS: JSON.stringify(REMOVED_TOOL_TEXT),
};

/**
 * An agent turn's process on top of LEAN_ENV (KI-Runde 17.11.2026): its session rests up to an hour between turns and is read
 * again whole on every call, so its cache is asked for one hour (Claude Code 2.1.242+). On a plan login that is Claude Code's own
 * default for the main conversation (measured 15.–17.11.2026: all 15,807 calls asked for one hour); on an API-key login it
 * would be five minutes. A helper turn is never resumed and keeps the default.
 * MCP_TIMEOUT (reports 0f6f4f5f, 3391df8a, 8f122e4f, Dec 2026): Claude Code waits 30 s for the hub at startup; with many turns
 * starting at once on a loaded PC the hub answered in up to ~30 s, and a turn that gave up ran its whole first stretch without
 * any workforce tool. HUB_CONNECT_MS: a slow start waits for the hub instead.
 */
export const HUB_CONNECT_MS = 120_000;
export const AGENT_ENV: Readonly<Record<string, string>> = { CLAUDE_CODE_PROMPT_CACHE_TTL: '1h', MCP_TIMEOUT: String(HUB_CONNECT_MS) };

/**
 * An agent turn's own flags (Runde "Halb" 21.11.2026): its session compacts near the run ceiling inside a run, not at about 967k
 * of a 1M window (agents/compact.ts RUN_TOKENS). A helper turn is short and keeps the default.
 */
export const AGENT_ARGS: readonly string[] = ['--autocompact', String(CLAUDE_AUTOCOMPACT)];

/**
 * Asks a turn's process to write every request body into `dir` before it sends it (bodies.ts; documented variable, run live
 * 18.12.2026 on 2.1.351 with new and resumed sessions, a web search and 1.5 MB of context). A CLI that doesn't know it, or
 * can't write there, runs the turn as always.
 */
export const bodiesEnv = (dir: string): Record<string, string> => ({ OTEL_LOG_RAW_API_BODIES: `file:${dir}` });

/** Whether `version` is 2.1.`patch` or newer; a version nobody named is not. */
function since(version: string | undefined, patch: number): boolean {
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')?.slice(1).map(Number);
  if (!parts) return false;
  const [major, minor, own] = parts;
  return major > 2 || (major === 2 && (minor > 1 || (minor === 1 && own >= patch)));
}

/** 2.1.303 is the first version known to take `--thinking-display` (read from its CLI). */
export const takesThinkingDisplay = (version: string | undefined): boolean => since(version, 303);

/** 2.1.358 is the first version seen to send what a host's UserPromptSubmit hook answers as a system message (lab 25.12.2026). */
export const takesLiveHook = (version: string | undefined): boolean => since(version, 358);

/** How long an agent turn waits at most for the CLI's `--help` (it takes under two seconds on a quiet PC). */
export const FIRST_HELP_MS = 15_000;

/**
 * The flags that depend on the installed Claude Code; whether it takes AGENT_ARGS its `--help` says, read once per version (a turn's
 * system/init names it). A first turn without the flag grew to about 470k tokens (23.12.2026), so an agent turn waits for the look
 * (first); once a look failed or took too long none waits again, and the next named version is looked at beside the turns.
 * They belong to one program (of), so another one's answer never counts for it; one replaced at the same path starts anew when the
 * engine hears of it (cliChanged). Not known is no flag.
 */
export class CliFlags {
  private version = ''; // none named yet
  private readonly takes = new Map<string, boolean>(); // by version
  private readonly looks = new Map<string, Promise<void>>(); // running or answered
  private readonly deaf = new Set<string>(); // versions that never asked for the live text
  private patient = true;
  private readonly program: string;

  private constructor(program: string) { this.program = program; }

  /** The flags of the program at `exe`: `now` when they are that one's, else new ones. */
  static of(exe: Executable, now: CliFlags | undefined): CliFlags {
    const program = JSON.stringify([exe.path, exe.command, ...exe.prefixArgs]);
    return now?.program === program ? now : new CliFlags(program);
  }

  /** The flags an agent turn starts with now; summarized thinking so reasoning can be shown. */
  args(): readonly string[] {
    return [...(takesThinkingDisplay(this.version) ? ['--thinking-display', 'summarized'] : []), ...(this.takes.get(this.version) ? AGENT_ARGS : [])];
  }

  /** Whether a turn's own live text goes as a system message (live-hook.ts). A version not named yet is no yes: the first turn after a start sends it in the input. */
  live(): boolean { return takesLiveHook(this.version) && !this.deaf.has(this.version); }

  /** A turn on `version` ran without asking for its live text: from now on that version gets it in the input. */
  missedLive(version: string | undefined): void { this.deaf.add(version ?? this.version); }

  /** Before an agent turn: resolves once args() knows whether the CLI takes AGENT_ARGS, waiting took too long or `stop` aborted (false). */
  async first(help: () => Promise<string>, stop: AbortSignal): Promise<boolean> {
    let done = () => {};
    const stopped = new Promise<void>((resolve) => { done = resolve; });
    stop.addEventListener('abort', done, { once: true });
    try {
      // Again when a helper turn named the version meanwhile: that one's own look counts then.
      while (!stop.aborted && this.patient && !this.takes.has(this.version)) await Promise.race([this.look(this.version, help), stopped]);
    } finally { stop.removeEventListener('abort', done); }
    return !stop.aborted;
  }

  /** A turn named its CLI `version`; `took`: it ran with AGENT_ARGS, which proves them. `help` reads that CLI's `--help` text. */
  seen(version: string | undefined, took: boolean, help: () => Promise<string>): void {
    if (!version) return;
    this.version = version;
    if (took) this.takes.set(version, true);
    if (!this.takes.has(version)) void this.look(version, help);
  }

  /** The one look at `version`; resolves with its answer, its failure or after FIRST_HELP_MS (ending a CLI that hangs can take longer than its own time). */
  private look(version: string, help: () => Promise<string>): Promise<void> {
    const running = this.looks.get(version);
    if (running) return running;
    const look = new Promise<void>((resolve) => {
      const giveUp = () => { this.patient = false; resolve(); };
      const cap = setTimeout(giveUp, FIRST_HELP_MS);
      cap.unref?.();
      void help().then((text) => { if (!this.takes.has(version)) this.takes.set(version, text.includes(AGENT_ARGS[0]!)); resolve(); },
        () => { this.looks.delete(version); giveUp(); }).finally(() => clearTimeout(cap));
    });
    this.looks.set(version, look);
    return look;
  }
}

/** Session settings of every turn (`--settings`): only narrowing keys. A Secure-mode agent turn adds its permission rules (permissions.ts). */
export const LEAN_SETTINGS = '{"disableAllHooks":true}';

/** How every turn process starts: print mode, the JSON streams, the model and its effort (none for a model in `noEffort`). */
export function baseArgs(model: string, effort: Effort, noEffort: ReadonlySet<string>): string[] {
  return ['-p', ...USER_SETTINGS_ONLY, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', cliModel(model), ...(noEffort.has(model) ? [] : ['--effort', effort === 'none' ? 'low' : effort])];
}

/** The prompt and tool flags: our prompt file (none: Claude Code's own), exactly `tools` (none for a helper turn), no commands, no hooks. */
export function promptArgs(promptFile: string | undefined, tools: readonly string[], settings: string = LEAN_SETTINGS): string[] {
  return [...(promptFile ? ['--system-prompt-file', promptFile] : []), '--tools', tools.join(','), '--disable-slash-commands', '--settings', settings];
}

/**
 * The hub entry's `timeout`: without it Claude Code 2.1.303 cuts a hub call after 60 s ("The operation timed out.", live 02.11.2026), while the
 * call goes on here. A tool's own limit and the stall watch stay what ends a call that hangs.
 */
export const HUB_CALL_MS = 60 * 60_000;

/** A process without the hub: no MCP server of the person's either, and nothing it could ask permission for. */
export const NO_HUB: readonly string[] = ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}', '--permission-prompts', 'none'];

/** The hub's MCP config file text: its tools load upfront and startup waits for them (alwaysLoad). */
export function hubConfig(mcp: { url: string; token: string }): string {
  const server = { type: 'http', url: mcp.url, headers: { Authorization: `Bearer ${mcp.token}` }, timeout: HUB_CALL_MS, alwaysLoad: true };
  return JSON.stringify({ mcpServers: { [HUB_SERVER]: server } });
}

/** An exact effort this program can't set: the turn ends before anything is sent. */
export function noExactEffort(): EngineTurnResult {
  return { text: '', stop: 'error', error: { code: 'unavailable', message: 'Claude Code cannot set this exact effort.', details: { local: true, sent: false } } };
}
