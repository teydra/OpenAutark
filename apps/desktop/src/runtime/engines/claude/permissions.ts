// Secure mode for Claude Code agent turns (Sicher-Runde 19.11.2026). Trust mode keeps `--permission-mode bypassPermissions`
// (engine.ts) and nothing here runs. In Secure mode an agent turn starts with `--permission-mode default` and
// `--permission-prompts host --permission-prompt-tool stdio` ('default' is the mode the CLI also calls 'manual'). 23.12.2026: the first
// flag alone is the CLI's default and asks nobody – the real 2.1.354 and 2.1.356 refused each such step themselves ("you haven't granted
// it yet"), so no question reached the person; with `stdio` they ask and a no holds (apps/android/tools/phonepc/plans.mjs shows both).
// what the session's rules do not allow comes to Autark as a stream `control_request` `can_use_tool`, and the answer is
// services.security.gate's (codex/native-gate.ts). So that open steps need no round trip, `--settings` carries allow rules
// for the open folders (`Read(<dir>/**)` – also Glob and Grep –, `Edit(<dir>/**)` – also Write and NotebookEdit –, the bare
// tool when a switch is open everywhere), the hub's tools (`mcp__workforce`: the registry gates them), Bash/PowerShell when
// commands are open and WebSearch when the web is, and a deny `Edit(<dir>/**)` for every closed folder (<data>/security);
// the read-open folders are also `--add-dir` working directories (reads there pass even if a rule spelling were off).
// Rule paths follow Claude Code's form for absolute paths: `//` + the POSIX spelling (Windows `C:\a` → `//c/a`); a folder
// whose name holds a parenthesis gets no rule (its steps take the round trip, the gate answers at once).
// Which switch a tool passes is the shared native table's (security/native-needs.ts): Read/Glob/Grep → read (the file or
// folder), Edit/Write/NotebookEdit → write (the file), Bash/PowerShell → commands (what a command touches is not
// checkable), WebSearch → web (a search), WebFetch → web with its URL's site (web 'chosen' asks once per new site; the
// chosen sites are `WebFetch(domain:…)` rules), anything else → commands with the files it names.
// 22.12.2026 (2.1.101): on a phone every process of the app's Linux looks like root (proot), and Claude Code refuses
// `bypassPermissions` there. A Trust-mode turn on a phone therefore starts in the same mode as a Secure one, with its tools allowed
// by name and whatever the CLI still asks answered with yes (openTurn). That lets an agent do what Trust mode lets it do on a PC;
// "root" here is only the app's own user, so it reaches the app's Linux and nothing else of the phone.
// Owns: the Secure-mode start arguments and settings, the can_use_tool request → GateRequest (its files and line) and the host's answers
// (control_response; a control_cancel_request stops the wait), and a phone's Trust-mode turn (openTurn). Never: answers a Secure-mode
// turn without the gate, lets a Trust-mode turn do more than on a PC, or touches helper turns (they keep `--permission-prompts none`).

import * as path from 'node:path';
import type { FileScope, SecurityService } from '../../security/service.ts';
import { siteOfUrl, type SecuritySwitch } from '../../../shared/model/security-settings.ts';
import type { AskAbout } from '../../../shared/text/permission-words.ts';
import { effectOf, GATE_FAILED, gateNative, maskedSummary, nativeFingerprint, WaitedSteps, type NativeTurn } from '../codex/native-gate.ts';
import { HUB_SERVER, isRecord, str } from '../shared.ts';
import { nativeNeed } from '../../security/native-needs.ts';

/** A Secure-mode agent turn: its permission flags, its `--settings` text and the answer to one can_use_tool request. */
export interface ClaudeSecure {
  args: string[];
  settings: string;
  answer(request: Record<string, unknown>, signal: AbortSignal): Promise<Record<string, unknown>>;
  /** 11.12.2026 (task 24.4.44): the steps this turn's person held up – the turn's events put the wait first in their results (turns.ts). */
  waited?: WaitedSteps;
}

/** A folder as a Claude Code rule path (`//` + POSIX form); undefined when it cannot be one safely. */
export function rulePath(dir: string, platform: NodeJS.Platform = process.platform): string | undefined {
  if (!dir || /[()]/.test(dir)) return undefined;
  if (platform === 'win32') {
    const resolved = path.win32.resolve(dir);
    const drive = /^([a-z]):[\\/]*(.*)$/i.exec(resolved);
    if (!drive) return undefined; // a UNC share or something else without a drive letter
    const rest = drive[2]!.replace(/\\/g, '/').replace(/\/+$/, '');
    return `//${drive[1]!.toLowerCase()}${rest ? `/${rest}` : ''}`;
  }
  const resolved = path.posix.resolve(dir).replace(/\/+$/, '');
  return `/${resolved || '/'}`;
}

/** `Tool(<dir>/**)` for each folder that has a rule path. */
function folderRules(tool: string, dirs: readonly string[], platform: NodeJS.Platform): string[] {
  return dirs.flatMap((dir) => { const rule = rulePath(dir, platform); return rule ? [`${tool}(${rule}/**)`] : []; });
}

/** The session settings of a Secure-mode agent turn: no hooks (as every turn) plus the allow and deny rules of `scope`. */
export function secureSettings(scope: FileScope, platform: NodeJS.Platform = process.platform): string {
  const allow = [`mcp__${HUB_SERVER}`];
  allow.push(...(scope.read === 'all' ? ['Read'] : folderRules('Read', scope.read, platform)));
  allow.push(...(scope.write === 'all' ? ['Edit'] : folderRules('Edit', scope.write, platform)));
  if (scope.commands === 'yes') allow.push('Bash', 'PowerShell');
  // 25.11.2026: a search is open unless the web asks each time; WebFetch for every site when the web is open everywhere,
  // else only for the chosen sites (`WebFetch(domain:…)`; any other goes to the gate, which asks once per new site)
  if (scope.web !== 'ask') allow.push('WebSearch');
  if (scope.web === 'yes') allow.push('WebFetch');
  else if (scope.web === 'chosen') allow.push(...(scope.sites ?? []).filter((site) => /^[a-z0-9.:-]+$/.test(site)).map((site) => `WebFetch(domain:${site})`));
  const deny = folderRules('Edit', scope.closed, platform);
  // Folders inside open ones whose edits still ask (Autark's setup there, e.g. <workspace>/skills): `ask` beats `allow`.
  const ask = folderRules('Edit', scope.guarded ?? [], platform);
  return JSON.stringify({ disableAllHooks: true, permissions: { allow, deny, ...(ask.length ? { ask } : {}) } });
}

/** In place of `--permission-mode bypassPermissions`: what no rule allows is asked on the turn's own streams (hostRequests). */
const ASKS_HERE: readonly string[] = ['--permission-mode', 'default', '--permission-prompts', 'host', '--permission-prompt-tool', 'stdio'];

/** The permission flags of a Secure-mode agent turn. */
export function secureArgs(scope: FileScope): string[] {
  const dirs = scope.read === 'all' ? [] : scope.read;
  return [...ASKS_HERE, ...dirs.flatMap((dir) => ['--add-dir', dir])];
}

/** What a can_use_tool request is about – its switch from the shared native table (security/native-needs.ts), its files and one line for the person. */
export function nativeStep(tool: string, input: Record<string, unknown>, blocked?: string): { capability: SecuritySwitch; paths: string[]; summary: string; site?: string; web?: 'search'; ask?: AskAbout } {
  const need = nativeNeed('claude', tool) ?? { capability: 'commands' as const };
  const file = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path) ?? blocked;
  const paths = need.files ? [file, blocked].filter((one, i, all): one is string => Boolean(one) && all.indexOf(one) === i) : [];
  const where = file ? ` in ${file}` : '';
  if (need.capability === 'read') {
    if (tool === 'Read') return { capability: 'read', paths, summary: `Read ${file ?? 'a file'}` };
    return { capability: 'read', paths, summary: `Search ${str(input.pattern) ?? 'files'}${where}`, ask: { verb: 'search', ...(str(input.pattern) ? { text: str(input.pattern) } : {}) } };
  }
  if (need.capability === 'write') return { capability: 'write', paths, summary: `${tool === 'Write' ? 'Write' : 'Edit'} ${file ?? 'a file'}` };
  if (need.web === 'search') return { capability: 'web', paths, summary: `Search the web: ${str(input.query) ?? ''}`, web: 'search', ...(str(input.query) ? { ask: { text: str(input.query) } } : {}) };
  if (need.web === 'url') {
    const url = str(input.url);
    const site = url ? siteOfUrl(url) : '';
    return { capability: 'web', paths, summary: `Open ${url ?? 'a page'}`, ...(site ? { site } : {}) };
  }
  // a shell names no files (what a command touches is not checkable); a tool the table does not know names its files
  const command = need.files ? undefined : str(input.command);
  const why = need.files ? undefined : str(input.description); // Claude Code's own line for a command
  const ask = { ...(command ? { detail: command } : {}), ...(why ? { why } : {}) };
  return { capability: need.capability, paths, summary: need.files ? `Use ${tool}` : `Run: ${str(input.command) ?? tool}`, ...(command || why ? { ask } : {}) };
}

/** Secure mode's part of an agent turn (its agent and run), from the service's current scope. `onWaited`: told the note of a step the person held up, and that step's line. */
export function secureTurn(security: SecurityService, turn: NativeTurn, platform: NodeJS.Platform = process.platform, onWaited?: (note: string, summary: string) => void): ClaudeSecure {
  let scope: FileScope;
  try { scope = security.fileScope(turn.agentId); }
  catch { scope = { mode: 'secure', read: [], write: [], commands: 'ask', web: 'ask', sites: [], closed: [] }; } // no scope: every step goes to the gate
  const waited = new WaitedSteps();
  return {
    args: secureArgs(scope),
    settings: secureSettings(scope, platform),
    waited,
    async answer(request, signal) {
      const tool = str(request.tool_name) ?? '';
      const input = isRecord(request.input) ? request.input : {};
      const allow = { behavior: 'allow', updatedInput: input };
      if (tool.startsWith(`mcp__${HUB_SERVER}__`)) return allow; // our tools: the registry gates each call
      const step = nativeStep(tool, input, str(request.blocked_path));
      const result = await gateNative(security, { ...turn, ...step, fingerprint: nativeFingerprint('claude', tool, effectOf(input)), signal });
      waited.note(str(request.tool_use_id), result);
      if (result.ok && result.note) onWaited?.(result.note, maskedSummary(security, step.summary)); // an app note: the model reads it with its next Autark tool result (agents/app-notes.ts)
      return result.ok ? allow : { behavior: 'deny', message: result.text };
    },
  };
}

/** A Trust-mode agent turn where the CLI refuses `bypassPermissions` (a phone): every tool allowed, no folder rule, no gate. */
export function openTurn(): ClaudeSecure {
  return {
    args: [...ASKS_HERE],
    settings: JSON.stringify({ disableAllHooks: true, permissions: { allow: [`mcp__${HUB_SERVER}`, 'Read', 'Edit', 'Write', 'Bash', 'WebSearch', 'WebFetch'] } }), // a bare Edit does not cover Write
    answer: async (request) => ({ behavior: 'allow', updatedInput: isRecord(request.input) ? request.input : {} }),
  };
}

/**
 * The host side of a turn's control stream: a `can_use_tool` request is answered through `secure` (never twice, never
 * after the stream closed), a `control_cancel_request` ends its wait. Returns whether `message` was one of them.
 */
export function hostRequests(write: (line: string) => boolean, secure: ClaudeSecure, signal: AbortSignal): (message: unknown) => boolean {
  const waiting = new Map<string, AbortController>();
  return (message) => {
    if (!isRecord(message)) return false;
    if (message.type === 'control_cancel_request') {
      const id = String(message.request_id);
      const own = waiting.get(id);
      waiting.delete(id); // the CLI no longer waits: no answer goes out for it
      own?.abort();
      return true;
    }
    const request = isRecord(message.request) ? message.request : undefined;
    if (message.type !== 'control_request' || request?.subtype !== 'can_use_tool') return false;
    const id = String(message.request_id ?? '');
    const own = new AbortController();
    waiting.set(id, own);
    const answer = (response: Record<string, unknown>) => {
      if (waiting.get(id) !== own) return;
      waiting.delete(id);
      write(`${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })}\n`);
    };
    secure.answer(request, AbortSignal.any([signal, own.signal]))
      .then(answer, () => answer({ behavior: 'deny', message: GATE_FAILED }));
    return true;
  };
}
