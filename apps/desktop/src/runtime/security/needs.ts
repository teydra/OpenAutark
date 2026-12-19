// What an Autark tool says it needs from the security gate: every tool definition carries its own declaration
// (tools/types.ts ToolDef.needs) and security/tool-gate.ts reads it – there is no list of tool names anywhere else.
// A declaration names the switch every call passes, the arguments that name files on this PC and what the call does with
// them, how a web step finds the site it reaches, whether a computer step acts on the app its description names, which
// arguments make up the step for its fingerprint, a step that is the person's own in Secure mode, and the needs that
// depend on the call itself (another agent, a shared skill, the file an export writes).
// A tool without a declaration – a connector's MCP tool, a test's stub – gets the safe default of its category
// (defaultNeeds): publishing → publish, a message out → message, an account or secret → accounts,
// a system change → setup (a connector's: message), and its usual path arguments as files it reads, or writes when it
// changes things.
// Owns: the declaration's shape, the need it yields and the default. Never: reads arguments (tool-gate.ts) or decides (policy.ts).

import type { JobKind, JobScope, SecuritySwitch } from '../../shared/model/security-settings.ts';
import type { SkillInfo } from '../../shared/model/knowledge.ts';
import type { ActionCategory, ToolContext } from '../tools/types.ts';

/**
 * One switch a call needs, with what it is about (web: its site, or what it is when it reaches none – policy.ts CheckInput).
 * `about`: what the step is aimed at when its arguments may leave it out (the meeting link a chat's settings hold) – in its
 * fingerprint, and read again after the person's answer: a step whose aim changed meanwhile does not run (tool-gate.ts).
 * `capture`: a computer step that shows this PC's screen to others – no input, so no app list lets it through (policy.ts).
 */
export interface Need { capability: SecuritySwitch; path?: string; app?: string; site?: string; web?: 'search' | 'tab'; job?: JobKind; scope?: JobScope; about?: string; capture?: true }

/** What the gate knows of the caller: its agent, the PC it runs on, what its description names, the skill a skills.save would write over and the data folder. */
export interface NeedContext { agentId: string; deviceId?: string; resource?: string; skill?: (name: string) => SkillInfo | undefined; data?: string }

/**
 * How a web step finds the site it reaches: 'search' – a web search; 'tab' – a step in the tab already open (its site
 * passed when it was opened; a move to another site is the browser's guard, shared/model/nav-rule.ts); 'open' – the
 * site of its `url` argument (none: no site); 'show' – the same, without a url the person's own live view (a tab).
 * Absent: no site – it asks unless the web is open everywhere (the page's script or a stored link reaches any site).
 */
export type WebReach = 'search' | 'tab' | 'open' | 'show';

/** What a call of a tool needs from the security gate – the tool's own declaration (see the file header). */
export interface ToolNeeds {
  /** The switch every call passes; absent: none – the tool only thinks, plans, reads the company's own data or talks in its chats. */
  gate?: SecuritySwitch;
  /** Its arguments that name files on this PC (a path or a list of paths; a file: URL counts, another URL does not). */
  files?: readonly string[];
  /** What the call does with those files; default: `gate` when that is read or write, else read. */
  access?: 'read' | 'write';
  /** A call that names no file reaches the home folder (a search without a folder). */
  home?: true;
  /** With gate 'web': how the step finds the site it reaches. */
  web?: WebReach;
  /** With gate 'computer': the step acts on the app its description names (ActionDescription.resource). */
  app?: true;
  /** The arguments that are the step itself, for its fingerprint (absent: its file, app or URL, else every argument but free text). */
  effect?: readonly string[];
  /**
   * The switch's need is of a kind the person allows once for the whole job (JobKind; a function: by the call's arguments,
   * undefined where this call is no such kind). Only for steps whose one sentence the person can judge for a whole run –
   * never for a step that types, installs, removes, changes a setting or copies files.
   */
  job?: JobKind | ((args: Record<string, unknown>) => JobKind | undefined);
  /**
   * With job 'use': the app this call acts in, which the person's yes is for. 'look': no app's own place (a home screen)
   * – the step passes as a look. undefined: unknown – the step asks for itself and no yes is kept. Called only when the
   * switch would ask.
   */
  scope?(args: Record<string, unknown>, ctx: ToolContext): Promise<JobScope | 'look' | undefined>;
  /** In Secure mode the step is the person's own: my refusal, with their name. */
  personal?(person: string): string;
  /** Needs that depend on the call itself, after the switch's own. */
  more?(args: Record<string, unknown>, ctx: NeedContext): Need[];
}

/** The usual names of arguments that hold files – what a tool without its own declaration is judged by. */
export const FILE_ARGS: readonly string[] = Object.freeze(['path', 'paths', 'cwd', 'folder', 'dir', 'files']);

const CHANGING: ReadonlySet<ActionCategory> = new Set(['write_local', 'write_system', 'delete']);
const BY_CATEGORY: Partial<Record<ActionCategory, SecuritySwitch>> = { account: 'accounts', secret: 'accounts', publish: 'publish', communicate: 'message' };

/**
 * The safe default for a tool without a declaration, by its category: see the file header. `resource`: what the call's
 * description names – a system change of a connected app (app://…) is a message out, any other is Autark's setup.
 */
export function defaultNeeds(category: ActionCategory, resource?: string): ToolNeeds {
  const gate = category === 'write_system' ? (resource?.startsWith('app://') ? 'message' : 'setup') : BY_CATEGORY[category];
  return { ...(gate ? { gate } : {}), files: FILE_ARGS, access: CHANGING.has(category) ? 'write' : 'read' };
}

/**
 * A connected app's MCP tool: reading needs nothing of its own, anything else sends a message out; its path arguments are
 * files. `priced` (its mcp.json entry names a cost): it spends money first, a read too.
 */
export function appNeeds(read: boolean, priced = false): ToolNeeds {
  const files: ToolNeeds = { files: FILE_ARGS, access: read ? 'read' : 'write' };
  if (priced) return { gate: 'money', ...files, ...(read ? {} : { more: (): Need[] => [{ capability: 'message' }] }) };
  return read ? files : { gate: 'message', ...files };
}
