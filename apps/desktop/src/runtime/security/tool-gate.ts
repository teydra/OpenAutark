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
// reason, so the same step tried again after a late "once" is the same step – in the same company: one that runs in
// another company of this PC (tools.call's company) is a step of its own. A step held for the person's answer runs only
// on the aim that answer was about (Need.about read again; the app a 'use' job acts in, looked up again).
// Owns: reading the declaration into needs, the fingerprints and the receiving side's gate of a forwarded call
// (gateForwarded). Never: names a tool, decides (policy.ts) or waits (service.ts).

import os from 'node:os';
import { fileURLToPath } from 'node:url';
import type { SecretInfo } from '../../shared/model/security.ts';
import type { ActionDescription, ToolContext, ToolDef } from '../tools/types.ts';
import { BLOCKED, neverReportDone, type GateRequest, type SecurityService } from './service.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { siteOfUrl } from '../../shared/model/security-settings.ts';
import { fingerprintOf, isPayment, modeOf, personName } from './policy.ts';
import { defaultNeeds, type Need, type NeedContext, type ToolNeeds, type WebReach } from './needs.ts';

export type { Need, NeedContext } from './needs.ts';

/** Arguments that do not change what a step does (left out of its fingerprint). */
const FREE_TEXT: readonly string[] = ['reason', 'why', 'description', 'title', 'note', 'timeoutSeconds', 'timeoutMs', 'motion', 'waitFor'];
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
  } else if (own.gate) {
    const job = typeof own.job === 'function' ? own.job(args) : own.job;
    needs.push({ capability: own.gate, ...(job ? { job } : {}) });
  }
  for (const need of own.more?.(args, { ...ctx, resource: action.resource }) ?? []) needs.push(need);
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
export function pathsIn(value: unknown): string[] {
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

/** One need's fingerprint: the tool, the switch, what the step does with it and the other company it runs in, if any – never free text. */
export function needFingerprint(tool: Pick<ToolDef, 'name' | 'needs'>, need: Need, args: Record<string, unknown>, company?: string): string {
  if (need.job) return `job:${need.capability}:${need.job}${need.job === 'use' && need.scope ? `:${need.scope.id}` : ''}`; // one ask for the job's kind (and app), whichever tool asks first
  let effect: unknown;
  const keys = tool.needs?.effect;
  if (keys) effect = { ...Object.fromEntries(keys.map((key) => [key, args[key] ?? null])), ...(need.path !== undefined ? { path: need.path } : {}), ...(need.about !== undefined ? { about: need.about } : {}) };
  else if (need.path !== undefined) effect = { path: need.path };
  else if (need.capability === 'computer') effect = { app: need.app ?? null };
  else if (str(args.url)) effect = { url: str(args.url) };
  else effect = Object.fromEntries(Object.entries(args).filter(([key]) => !FREE_TEXT.includes(key)));
  return `${fingerprintOf(tool.name, company === undefined ? effect : { company, effect })}:${need.capability}`;
}

/** What one need asks of the gate: the gate (gateToolCall) and a wait that looks again later (verdictOf) build it the same way. */
function requestOf(tool: ToolDef, need: Need, args: Record<string, unknown>, action: ActionDescription, ctx: ToolContext): GateRequest {
  return {
    agentId: ctx.agent.id, agentName: ctx.agent.name, capability: need.capability, summary: action.summary, fingerprint: needFingerprint(tool, need, args, action.company),
    ...(need.path ? { path: need.path } : {}), ...(need.app ? { app: need.app } : {}), ...(need.site ? { site: need.site } : {}), ...(need.web ? { web: need.web } : {}), ...(need.capture ? { capture: true } : {}),
    ...(need.job ? { job: need.job } : {}), ...(need.job === 'use' && need.scope ? { scope: need.scope } : {}),
    ...(action.ask ? { ask: action.ask } : {}),
    ...(ctx.conversationId ? { chatId: ctx.conversationId } : {}), ...(ctx.taskId ? { taskId: ctx.taskId } : {}), runId: ctx.runId, signal: ctx.signal,
  };
}

/** The gate's answer to one need now, without asking anyone (a wait's later look at a file the call was let read: security.check, the gate's own decision). */
export function verdictOf(security: SecurityService | undefined, tool: ToolDef, need: Need, args: Record<string, unknown>, action: ActionDescription, ctx: ToolContext): 'open' | 'ask' | 'closed' {
  return security?.check(requestOf(tool, need, args, action, ctx)) ?? 'open';
}

/** What the gate says of a call: `refused` (my text why not) or, when it may run, the `note` of a step that waited for the person (one line per held step). */
export interface GateOutcome { refused?: string; note?: string }

/**
 * Passes the call through the gate: `refused` when it may not run (each need in turn), else maybe a `note` – the call was
 * held for the person's permission and let through; the registry puts it first in the result. `ctx.agent` is the calling
 * agent (a stand-in for a linked PC's or another company's agent); this runtime's settings decide.
 */
export async function gateToolCall(security: SecurityService | undefined, tool: ToolDef, args: Record<string, unknown>, action: ActionDescription, ctx: ToolContext): Promise<GateOutcome> {
  if (!security) return {};
  const personal = declared(tool, action).personal;
  if (personal && modeOf(security) !== 'trust') return { refused: personal(personName(ctx)) };
  const { needs, needContext } = needsHere(tool, args, action, ctx);
  const notes: string[] = [];
  for (const declaredNeed of needs) {
    const need = await scoped(security, tool, declaredNeed, args, action, ctx);
    const request = requestOf(tool, need, args, action, ctx);
    if (declaredNeed.job && !need.job) request.noLateGrant = true;
    const result = await security.gate(request);
    if (!result.ok) return { refused: result.text };
    // The answer was about the aim shown then (a chat's meeting link the arguments leave out): one that changed meanwhile
    // is a step nobody was asked about – also after a yes that opened the switch, as the person saw the other aim.
    if (result.held && need.about !== undefined && aimNow(tool, need, args, ctx, needContext) !== need.about) return { refused: aimChangedText(personName(ctx)) };
    // A yes for one app never becomes a step in another: the app may have changed while the call waited for the answer
    // (the person answers on the phone itself). Not looked at again when the answer opened the whole switch.
    if (result.held && need.scope && security.check(request) !== 'open') {
      const now = await scopeOf(tool, args, ctx);
      if (typeof now !== 'object' || now.id !== need.scope.id) return { refused: movedText(need.scope.name, personName(ctx)) };
    }
    if (result.note) notes.push(result.note);
  }
  return notes.length ? { note: notes.join(' ') } : {};
}

/** What a call needs, read with what is known here: this agent's skills, this data folder, the secrets' catalog. */
function needsHere(tool: ToolDef, args: Record<string, unknown>, action: ActionDescription, ctx: ToolContext): { needs: Need[]; needContext: NeedContext } {
  const skill = (name: string) => ctx.services.skills?.get(name, ctx.agent.id)?.info;
  let data: string | undefined;
  try { data = ctx.services.paths.data; } catch { data = undefined; }
  const needContext: NeedContext = { agentId: ctx.agent.id, deviceId: ctx.deviceId, skill, data };
  return { needContext, needs: needsOf(tool, args, action, needContext, () => { try { return ctx.services.secrets.list(); } catch { return []; } }) };
}

/** The gate for a wait that looks at its source again (waits/look.ts): the switches as they stand now, and nobody is asked. A
 *  switch that would ask is open to it when the person allowed this very step as the wait was set (`look.asked`). */
export async function lookAgain(security: SecurityService | undefined, tool: ToolDef, args: Record<string, unknown>, action: ActionDescription, ctx: ToolContext): Promise<GateOutcome> {
  if (!security) return {};
  const personal = declared(tool, action).personal;
  if (personal && modeOf(security) !== 'trust') return { refused: personal(personName(ctx)) };
  for (const need of needsHere(tool, args, action, ctx).needs) {
    const verdict = verdictOf(security, tool, need, args, action, ctx);
    if (verdict === 'closed' || (verdict === 'ask' && !ctx.look?.asked)) return { refused: `${BLOCKED} ${personName(ctx)}'s settings no longer allow this look (${need.capability}).` };
  }
  return {};
}

/** The tool's answer on where the step acts; a phone that cannot be asked means unknown. */
async function scopeOf(tool: ToolDef, args: Record<string, unknown>, ctx: ToolContext) {
  return tool.needs?.scope?.(args, ctx).catch(() => undefined);
}

/** A 'use' need with the app it acts in (ToolNeeds.scope) – looked up only when the switch would ask. */
async function scoped(security: SecurityService, tool: ToolDef, need: Need, args: Record<string, unknown>, action: ActionDescription, ctx: ToolContext): Promise<Need> {
  if (need.job !== 'use' || !tool.needs?.scope || security.check(requestOf(tool, need, args, action, ctx)) !== 'ask') return need;
  const found = await scopeOf(tool, args, ctx);
  if (found === 'look') return { ...need, job: 'look' };
  if (found) return { ...need, scope: found };
  const { job: _job, ...step } = need; // unknown app: this step asks for itself, no yes is reused or kept
  return step;
}

/** What a need with an aim (Need.about) is aimed at now: the tool describes the call again; one that cannot is unknown. */
function aimNow(tool: ToolDef, need: Need, args: Record<string, unknown>, ctx: ToolContext, needContext: NeedContext): string | undefined {
  try {
    const action = tool.describe?.(args, ctx);
    return declared(tool, action).more?.(args, { ...needContext, resource: action?.resource }).find((one) => one.capability === need.capability)?.about;
  } catch { return undefined; }
}

function aimChangedText(name: string): string {
  return `${BLOCKED} What this step is aimed at changed while it waited for ${name}'s answer, and that answer was about the earlier aim, so nothing was done. ${neverReportDone(name)} If it is still wanted, I try it again, and ${name} is asked about it as it is now.`;
}

function movedText(app: string, name: string): string {
  return `${BLOCKED} The app in front changed while this step waited for ${name}'s answer, which was about "${app}", so nothing was done. ${neverReportDone(name)} The yes for "${app}" stands for this job: I open it again, look, and then do the step.`;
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
