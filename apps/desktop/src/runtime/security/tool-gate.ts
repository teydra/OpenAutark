// An Autark tool call's pass through the security gate – called where a call runs: tools/registry.ts for this company's
// agents on this PC (and, for a call into another company of this PC, as this company's gate for its own agent), and the
// same for a linked PC's or another company's call it runs here as a guest (callAsGuest: the caller's agent, this
// company's settings). What a call needs comes from the tool's own declaration (ToolDef.needs, security/needs.ts;
// a tool without one gets its category's default): its switch – with the site a web step reaches or the app a computer
// step acts on –, the files it names (a declared file argument the switch itself is about is that switch's file: files.read
// reads its path, a search without one reaches the home folder), and what depends on the call. For every tool alike: a
// `file:` URL anywhere in the arguments is a file it reads, and a stored secret named by its handle needs accounts – card
// data money as well. A step the declaration marks as the person's own is refused in Secure mode (devices.connect: a
// linked PC gets a full copy of the company). Every linked PC gates a forwarded call itself (identity-sync P2: one from
// before 0.3.15, which did not, links only for its update).
// A need's fingerprint holds what the step does – its declared effect, path, app or URL – never free text such as a
// reason, so the same step tried again after a late "once" is the same step.
// Owns: reading the declaration into needs, the fingerprints and the receiving side's gate of a forwarded call
// (gateForwarded). Never: names a tool, decides (policy.ts) or waits (service.ts).

import os from 'node:os';
import { fileURLToPath } from 'node:url';
import type { SecretInfo } from '../../shared/model/security.ts';
import type { ActionDescription, ToolContext, ToolDef } from '../tools/types.ts';
import type { SecurityService } from './service.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { siteOfUrl } from '../../shared/model/security-settings.ts';
import { fingerprintOf, isPayment } from './policy.ts';
import { defaultNeeds, type Need, type NeedContext, type ToolNeeds, type WebReach } from './needs.ts';
import { blockedNeed, intakeCallRefusal, intakeRefusal, turnBeganOpen, turnFenced } from '../a2a/intake.ts';

export type { Need, NeedContext } from './needs.ts';

/** Arguments that do not change what a step does (left out of its fingerprint). */
const FREE_TEXT: readonly string[] = ['reason', 'description', 'title', 'note', 'timeoutSeconds', 'timeoutMs', 'motion'];
const HANDLE = /secret:\/\/([A-Za-z0-9_-]{1,128})/g;

const str = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

/** The declaration the gate reads: the tool's own, else its category's default. */
function declared(tool: Pick<ToolDef, 'category' | 'needs'>, action?: Pick<ActionDescription, 'resource'>): ToolNeeds {
  return tool.needs ?? defaultNeeds(tool.category, action?.resource);
}

/** The switches a call needs (empty: none). `secrets`: the catalog, to tell card data from other secrets. */
export function needsOf(tool: Pick<ToolDef, 'category' | 'needs'>, args: Record<string, unknown>, action: ActionDescription, ctx: NeedContext, secrets: () => readonly SecretInfo[] = () => []): Need[] {
  const own = declared(tool, action);
  const access = own.access ?? (own.gate === 'read' || own.gate === 'write' ? own.gate : 'read');
  const needs: Need[] = [];
  const add = (need: Need) => { if (!needs.some((one) => one.capability === need.capability && one.path === need.path)) needs.push(need); };
  const ofFiles = own.gate !== undefined && own.gate === access; // the switch is about the file it names
  if (ofFiles) { // that file as given – or, none named, the switch itself (the home folder for a search)
    const given = (own.files ?? []).flatMap((key) => (Array.isArray(args[key]) ? args[key] as unknown[] : [args[key]]).flatMap((one) => str(one) ?? []));
    needs.push(...(given.length ? given.map((path) => ({ capability: access, path })) : [{ capability: access, ...(own.home ? { path: os.homedir() } : {}) }]));
  } else if (own.gate === 'web') needs.push(webNeed(own.web, args));
  else if (own.gate === 'computer') {
    const app = own.app && action.resource && action.resource !== 'this PC' && action.resource !== ctx.deviceId ? action.resource : undefined;
    needs.push({ capability: 'computer', ...(app ? { app } : {}) });
  } else if (own.gate) needs.push({ capability: own.gate });
  for (const need of own.more?.(args, ctx) ?? []) needs.push(need);
  for (const path of fileUrls(args, 0)) add({ capability: 'read', path });
  if (!ofFiles) for (const key of own.files ?? []) for (const path of pathsIn(args[key])) add({ capability: access, path });
  const ids = handles(args);
  if (ids.length) {
    const catalog = secrets();
    const payment = ids.some((id) => { const info = catalog.find((entry) => entry.id === id); return info ? isPayment({ kind: info.kind, groupKind: info.group?.kind, route: info.route }) : false; });
    if (payment) needs.unshift({ capability: 'money' });
    if (!needs.some((need) => need.capability === 'accounts')) needs.push({ capability: 'accounts' });
  }
  return needs;
}

/** The web need of a step by its declared reach (see WebReach): a search, a step in an open tab, the site of a URL it opens, or no site. */
export function webNeed(reach: WebReach | undefined, args: Record<string, unknown>): Need {
  if (reach === 'search') return { capability: 'web', web: 'search' };
  if (reach === 'tab') return { capability: 'web', web: 'tab' };
  if (reach !== 'open' && reach !== 'show') return { capability: 'web' };
  const url = str(args.url);
  if (!url) return reach === 'show' ? { capability: 'web', web: 'tab' } : { capability: 'web' }; // show without url: my own browser, live
  if (url === 'about:blank') return { capability: 'web', web: 'tab' };
  const site = /^secret:/i.test(url) ? '' : siteOfUrl(url); // a stored link: its site is unknown here
  return site ? { capability: 'web', site } : { capability: 'web' };
}

/** The files one argument names: a path or a list of them (a URL with `//` is none here – a `file:` one counts through fileUrls). */
function pathsIn(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).flatMap((one) => {
    const named = str(one);
    if (!named || /^[a-z][a-z0-9+.-]*:\/\//i.test(named)) return [];
    return [/^file:/i.test(named) ? fromFileUrl(named) : named];
  });
}

/** Every `file:` URL among the string values of `value` (a few levels deep), as a path. */
function fileUrls(value: unknown, depth: number): string[] {
  if (typeof value === 'string') return /^file:/i.test(value.trim()) ? [fromFileUrl(value.trim())] : [];
  if (depth > 4 || !value || typeof value !== 'object') return [];
  return (Array.isArray(value) ? value : Object.values(value)).flatMap((item) => fileUrls(item, depth + 1));
}

function fromFileUrl(url: string): string {
  try { return fileURLToPath(url); } catch { return decodeURIComponent(url.replace(/^file:\/*/i, '')); }
}

/** The secret ids named by handle anywhere in the arguments. */
function handles(args: Record<string, unknown>): string[] {
  let text: string;
  try { text = JSON.stringify(args) ?? ''; } catch { return []; }
  return [...new Set([...text.matchAll(HANDLE)].map((match) => match[1]))];
}

/** One need's fingerprint: the tool, the switch and what the step does with it – never free text. */
export function needFingerprint(tool: Pick<ToolDef, 'name' | 'needs'>, need: Need, args: Record<string, unknown>): string {
  let effect: unknown;
  const keys = tool.needs?.effect;
  if (keys) effect = Object.fromEntries(keys.map((key) => [key, args[key] ?? null]));
  else if (need.path !== undefined) effect = { path: need.path };
  else if (need.capability === 'computer') effect = { app: need.app ?? null };
  else if (str(args.url)) effect = { url: str(args.url) };
  else effect = Object.fromEntries(Object.entries(args).filter(([key]) => !FREE_TEXT.includes(key)));
  return `${fingerprintOf(tool.name, effect)}:${need.capability}`;
}

/**
 * Passes the call through the gate: undefined when it may run, else my text why not (each need in turn). `ctx.agent` is
 * the calling agent (a stand-in for a linked PC's or another company's agent); this runtime's settings decide.
 */
export async function gateToolCall(security: SecurityService | undefined, tool: ToolDef, args: Record<string, unknown>, action: ActionDescription, ctx: ToolContext): Promise<string | undefined> {
  const fenced = intakeLimit(tool, args, action, ctx); // A2A (04.12.2026): the intake agent's fixed limit comes before every mode and switch
  if (fenced) return fenced;
  if (!security) return undefined;
  const personal = declared(tool, action).personal;
  if (personal && modeOf(security) !== 'trust') return personal(personName(ctx));
  const skill = (name: string) => ctx.services.skills?.get(name, ctx.agent.id)?.info;
  let data: string | undefined;
  try { data = ctx.services.paths.data; } catch { data = undefined; }
  const needs = needsOf(tool, args, action, { agentId: ctx.agent.id, deviceId: ctx.deviceId, skill, data }, () => { try { return ctx.services.secrets.list(); } catch { return []; } });
  for (const need of needs) {
    const result = await security.gate({
      agentId: ctx.agent.id, agentName: ctx.agent.name, capability: need.capability, summary: action.summary, fingerprint: needFingerprint(tool, need, args),
      ...(need.path ? { path: need.path } : {}), ...(need.app ? { app: need.app } : {}), ...(need.site ? { site: need.site } : {}), ...(need.web ? { web: need.web } : {}),
      ...(ctx.conversationId ? { chatId: ctx.conversationId } : {}), ...(ctx.taskId ? { taskId: ctx.taskId } : {}), runId: ctx.runId, signal: ctx.signal,
    });
    if (!result.ok) return result.text;
  }
  return undefined;
}

/**
 * The A2A intake agent (runtime/a2a/intake.ts) has a fixed list of tools and may only read: every other call is refused
 * here, in code – in Trust AI mode too and whatever the person's switches say. Undefined for every other agent. A check
 * that cannot be made refuses.
 */
export function intakeLimit(tool: ToolDef, args: Record<string, unknown>, action: ActionDescription, ctx: ToolContext): string | undefined {
  if (!ctx.services.db || !turnFenced(ctx.services, ctx.agent.id, ctx.runId)) return undefined;
  // Felix #412: a request given to this agent while its turn runs – that turn kept the engine's own tools, so none of its calls goes on.
  if (turnBeganOpen(ctx.agent.id, ctx.runId)) return intakeRefusal('a foreign agent\'s request became mine while this turn ran with tools of its own; it waits for my next turn');
  let refused: string | undefined;
  try { refused = intakeCallRefusal(ctx.services, ctx.agent.id, ctx.taskId, tool.name, args); } catch { refused = intakeRefusal('the check of this call failed'); }
  if (refused) return refused;
  let data: string | undefined;
  try { data = ctx.services.paths.data; } catch { data = undefined; }
  const needs = needsOf(tool, args, action, { agentId: ctx.agent.id, deviceId: ctx.deviceId, data }, () => { try { return ctx.services.secrets.list(); } catch { return []; } });
  const blocked = blockedNeed(needs);
  return blocked ? intakeRefusal(`this step needs "${blocked.capability}"`) : undefined;
}

/** The company's mode; undefined when it cannot be read (then the stricter rule holds). */
function modeOf(security: SecurityService): string | undefined {
  try { return security.current().mode; } catch { return undefined; }
}

function personName(ctx: ToolContext): string {
  try { return ctx.services.settings.get().profile.name?.trim() || 'the person'; } catch { return 'the person'; }
}

/**
 * The receiving side of a forwarded call (a linked PC's or another company's: tools/registry.ts callAsGuest, tools/guest.ts):
 * it always names one of the guest's agents, never the person or the system – throws 'forbidden' with my text, which
 * travels back as the call's refusal (nothing ran). The registry then gates it like every call, for that agent, with this
 * runtime's settings (gateToolCall).
 */
export function gateForwarded(agentId: string): void {
  if (agentId === HUMAN_ID || agentId === SYSTEM_ID) throw new WorkforceError('forbidden', 'A call from another PC or company runs for one of its agents, so it names that agent.');
}
