// What an RPC method needs from an owner session that is not the person – an agent's own `wf` (owner scope with its id)
// or anything that read <data>/runtime.json (owner scope without `person`). Every method declares it where it is
// registered (rpc/table.ts add); security/rpc-guard.ts reads the declaration. The kinds:
// - 'open': reads and the team's own work (chats, tasks, to-dos, knowledge …);
// - a switch: a method that changes something passes the switch a tool call of its kind passes (settings, agents, skills,
//   modes … → setup, secrets/accounts/apps → accounts, browser → web, …);
// - 'person': the person's own step in every mode – their own controls (the security setup, its answers, their off switches),
//   the links that mint a device or person token, other people's rights, and the plumbing of their own windows; 'person-secure': the person's own step in Secure mode – what hands out power (the secrets' values, a
//   linked PC, a restore of old data, whose a profile or device is) –, an agent's `wf` in Trust AI mode as any other call. In
//   Trust AI mode agents may do everything (CEO 01.01.2027), so this one is the rule and 'person' the short exception;
// - a function: a need that depends on the call – a file method's path (filePath), chats.export into a folder
//   (exportNeed), the outside link of a chat's meeting (chatNeed), a change of my own agent (ownAgent), a company's
//   removal (crossCompany), what a plugin keeps (pluginData), the security part of settings.update and paid use switched on
//   there (settingsNeed), the GitHub sign-in for git (githubGitNeed);
// - `click` beside a switch: while paid use is off, only the person's own click switches it on, in every mode (person-click.ts).
// Owns: the vocabulary and resolveNeed. Never: decides open/ask (policy.ts), asks or refuses (rpc-guard.ts).

import type { SecuritySwitch } from '../../shared/model/security-settings.ts';
import { meetingName, seatLink } from '../../shared/model/outside-meeting.ts';
import { outsideLinkOf } from '../../shared/model/meeting-addresses.ts';
import { isGitHubGit } from '../../shared/model/github.ts';
import type { AskAbout } from '../../shared/text/permission-words.ts';

/** A declared need, resolved for one call. `ask`: what the person's ask says the step does, when its switch's own sentence would not. */
export type MethodNeed =
  | { kind: 'person'; always?: true }
  | { kind: 'open' }
  | { kind: 'switch'; capability: SecuritySwitch; path?: string; ask?: AskAbout; click?: ClickNeed };

/** A call that switches paid use on: 'paid' – nothing else in it, so one click can answer it; 'mixed' – it changes more beside it. */
export type ClickNeed = 'paid' | 'mixed';

/** What a method declares (see the file header). `agentId`: the calling agent, when the session names one. */
export type RpcNeed = 'open' | 'person' | 'person-secure' | SecuritySwitch | ((params: Record<string, unknown>, agentId?: string) => MethodNeed);

const OPEN: MethodNeed = { kind: 'open' };

/** One call's need from its method's declaration. */
export function resolveNeed(need: RpcNeed, params: Record<string, unknown>, agentId?: string): MethodNeed {
  if (typeof need === 'function') return need(params, agentId);
  if (need === 'open') return OPEN;
  if (need === 'person') return { kind: 'person', always: true };
  if (need === 'person-secure') return { kind: 'person' };
  return { kind: 'switch', capability: need };
}

/** A method on a path of this PC (or of the linked PC in `device`, which gates it once more): reading or changing that path. */
export const filePath = (capability: 'read' | 'write'): RpcNeed => (params) => ({ kind: 'switch', capability, ...(typeof params.path === 'string' ? { path: params.path } : {}) });

/** chats.export: into a folder it names, the write switch for that folder; else the company's own exports folder. */
export const exportNeed: RpcNeed = (params) => (typeof params.dir === 'string' ? { kind: 'switch', capability: 'write', path: params.dir } : OPEN);

/** github.credential: the sign-ins' switch, and the ask names GitHub. Another address gets none (rpc/handlers/github-git.ts), so nobody is asked about it. */
export const githubGitNeed: RpcNeed = (params) => (isGitHubGit(params.protocol, params.host)
  ? { kind: 'switch', capability: 'accounts', ask: { text: 'GitHub sign-in for git', detail: 'git asks for your sign-in at https://github.com, to clone, pull or push.' } }
  : OPEN);

/**
 * chats.create and chats.update: an outside link takes the chat's whole call into that meeting (calls/outside/bridge.ts) –
 * the switch call.outside joins by, and the ask says so: every call there joins it, not one guest; all else is the team's own.
 */
export const chatNeed: RpcNeed = (params) => {
  const settings = params.settings as { outsideLink?: unknown } | null | undefined;
  const link = params.outsideLink || settings?.outsideLink;
  if (!link) return OPEN;
  const text = typeof link === 'string' ? link.trim() : '';
  const meeting = text ? seatLink(outsideLinkOf(text) ?? text) : null;
  return { kind: 'switch', capability: 'message', ask: { verb: 'link', ...(meeting ? { text: meetingName(meeting) } : {}), ...(text ? { detail: `The chat's meeting link: ${text}` } : {}) } };
};

/** A method on one agent: open when it is the calling agent itself (its own instructions, home), else `other`. */
export const ownAgent = (other: SecuritySwitch): RpcNeed => (params, agentId) => (agentId && (params.id ?? params.agentId) === agentId ? OPEN : { kind: 'switch', capability: other });

/**
 * What another company's main calls here with this company's runtime.json token (no agent name): the removal the person
 * started there – open. From an agent's own `wf` (named) it is this company's setup.
 */
export const crossCompany: RpcNeed = (_params, agentId) => (agentId ? { kind: 'switch', capability: 'setup' } : OPEN);

/** plugins.keep: a plugin's page and program (no agent's name) write what is their own – open. From an agent's own `wf` it changes a plugin: setup. */
export const pluginData: RpcNeed = crossCompany;

/** settings.update: its `security` section is the person's own in every mode; any other section is setup, and paid use switched on there is asked for by itself. */
export const settingsNeed: RpcNeed = (params) => (Object.hasOwn(params, 'security') ? { kind: 'person', always: true } : { kind: 'switch', capability: 'setup', ...paidPart(params) });

/** `routing.allowPaidFallback` switched on in a settings patch. Off, back to the default (null) and every other setting: nothing. */
export function paidPart(params: Record<string, unknown>): { click?: ClickNeed; ask?: AskAbout } {
  const routing = params.routing && typeof params.routing === 'object' ? params.routing as Record<string, unknown> : {};
  const value = routing.allowPaidFallback;
  if (value === undefined || value === null || value === false) return {};
  const alone = value === true && Object.keys(params).length === 1 && Object.keys(routing).length === 1;
  return alone ? { click: 'paid', ask: { verb: 'paid' } } : { click: 'mixed' };
}
