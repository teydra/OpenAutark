// Who may make an RPC call that changes something (Sicher-Runde 19.11.2026, FX1). The person is an owner session marked
// `person` – the desktop window, main's link, the in-memory person token (protocol.ts) – and the person's paired phone (a
// device scope; the method's transport rule still applies, rpc/table.ts). Everything else with the owner's scope is NOT the person: an
// agent's own `wf` (its id, http/ws.ts) and whatever read <data>/runtime.json (no id: a shell, a script, another
// company's runtime). For those:
// What each method needs is its own declaration (rpc/table.ts add, security/rpc-needs.ts):
// - the person's own steps – the security setup (security.saveTopic, security.answer, settings.update with `security`)
//   and whatever makes a new device or person token (such a token is a person session, REVIEW-2 5) – are refused in every mode ('person'), what hands out power (exports, restore, linked
//   PCs: 'person-secure') in Secure mode – Trust AI stays the open system;
// - an approval request's to-do (client id apr:…, tasks/approval-todo.ts) is not finished, changed or removed through
//   the tasks/todos methods – it ends with the person's answer (REVIEW-2 11);
// - every other method that changes something passes the switch it declares (a tool call of its kind passes the same):
//   an agent's `wf` through the same gate (open, or the approval request and its wait, or closed); a session without an
//   agent's name has nobody to ask for, so only what is open passes. In Trust AI mode the gate opens everything but a feedback set to no;
// - paid use switched on (settings.update) is the person's click in every mode while it is off: an agent's `wf` puts the
//   request to them, a session without an agent's name is refused (22.12.2026, 3.1.44; person-click.ts). The person's own
//   phone does it on its own screen, not from the app on another display, where an agent may be the one who taps (23.12.2026).
// 02.12.2026 (task_52zcqqxn): while a running turn of the calling agent works on a task someone else ended or gave away
// (tasks/taken.ts), its `wf` makes no change that is not open – the same stop as the tool registry's (tools/task-taken.ts):
// in Demo Workshop the key went into the vault and the account was added by `wf call` after the to-do was dropped.
// 25.12.2026: a page of <data>/pages (scope `page`, rpc/page-client.ts) names nobody and is asked for nobody: it has the calls
// listed in page-calls.ts, in both modes and whatever the switches say, and no other.
// 25.12.2026: a plugin's own code (scope `plugin`, plugins/host/process.ts) is never the person and never a trusted caller,
// whatever else its scope carries: it has the calls listed in plugin-calls.ts, in both modes, where the switch a call needs is
// open, and no other. The list is asked before what a method declares, so nothing a method opens for others opens it for a
// plugin. Nobody is asked for it, and the person's own steps are refused to it in Trust AI mode too.
// rpc/table.ts wraps every method's handler with checkCall. answerAs() is the one rule for an answer to a security request
// (security.answer and the request's to-do, tasks/human.ts): 'setting'/'place' only from the owner's window or phone, else 'once'.
// Owns: the person test, the refusals' words and answerAs. Never: a method's need (its registration declares it) or a
// decision (policy.ts).

import type { ClientScope } from '../../shared/api/protocol.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { SECURITY_LABELS, type ApprovalAnswer } from '../../shared/model/security-settings.ts';
import { securityOf } from '../../shared/model/system.ts';
import type { HandlerContext } from '../rpc/table.ts';
import type { SecurityActor } from '../../shared/model/security-log.ts';
import { PAGES_MAY, pageRefusal } from './page-calls.ts';
import { clickDue, clickRefusal, PAID_STEP, tapAgain, tapRefusal } from './person-click.ts';
import { pluginRefusal } from './plugin-calls.ts';
import { fingerprintOf, modeOf, personName } from './policy.ts';
import { resolveNeed, type RpcNeed } from './rpc-needs.ts';
import { approvalIdOf } from '../tasks/approval-todo.ts';
import { takenTurnLine } from '../tasks/taken.ts';

/** The tasks/todos methods that only read a to-do (an approval to-do stays readable). */
const TODO_READS: ReadonlySet<string> = new Set(['tasks.get', 'tasks.list', 'todos.list']);

/** True for the person's own sessions: an owner session marked `person` (never with an agent's id or a plugin's) and their phone. */
export function isPersonScope(scope: ClientScope): boolean {
  if (scope.kind === 'owner') return scope.person === true && scope.agentId === undefined && scope.plugin === undefined;
  return scope.kind === 'device';
}

/** The person's own click on what costs money: their session, and on a phone the app on the phone's own screen, where no agent was at work just now (person-click.ts). */
export const isPersonClick = (scope: ClientScope): boolean => isPersonScope(scope) && tapRefusal(scope) === undefined;

/** The refusal of a call that is not the person's own click: `otherwise`, or, on their phone right after an agent's step, to tap again. */
export const notTheirClick = (scope: ClientScope, otherwise: string): WorkforceError => new WorkforceError('forbidden', (isPersonScope(scope) ? tapAgain(scope) : undefined) ?? otherwise);

/** An owner session that is not the person (an agent's wf, a runtime.json token) – the only sessions this guard looks at. */
export const notPerson = (scope: ClientScope): boolean => scope.kind === 'owner' && !isPersonScope(scope);

/** A Trust agreement's actor must come from the bound local owner session, never the request body. */
export function requireTrustAgreementActor(ctx: Pick<HandlerContext, 'scope' | 'services'>): SecurityActor {
  const scope = ctx.scope;
  if (!scope || scope.kind !== 'owner' || scope.person || scope.main || scope.guest || scope.plugin !== undefined || !scope.agentId
      || !ctx.services.security || securityOf(ctx.services.settings.get()).mode !== 'trust') {
    throw new WorkforceError('forbidden', 'A named local agent session changes agreements only in Trust AI mode.');
  }
  const agent = ctx.services.org.get(scope.agentId);
  if (!agent || agent.archivedAt !== undefined) throw new WorkforceError('forbidden', 'The local agent is archived or no longer known.');
  return { kind: 'agent', id: scope.agentId, name: agent.name };
}

/** True for a proven local agent's own `wf` while this company runs in Trust AI mode. */
export function isTrustAgent(ctx: Pick<HandlerContext, 'scope' | 'services'>): boolean {
  try { requireTrustAgreementActor(ctx); return true; } catch { return false; }
}

/** True while this company runs in Trust AI mode by its settings; a rig without the settings service, or settings that cannot be read, is not. */
export function inTrustMode(ctx: Pick<HandlerContext, 'services'>): boolean {
  try {
    const settings = (ctx.services as { settings?: Partial<Pick<HandlerContext['services']['settings'], 'get'>> } | undefined)?.settings?.get?.();
    return settings !== undefined && securityOf(settings).mode === 'trust';
  } catch { return false; }
}

/**
 * True when Trust AI mode takes one of the person's clicks from this session (CEO 20.12.2026, 2.1.63: "in Trust AI mode
 * the app must not give a reason, it must just do it"): every session with this company's owner token – a named local
 * agent's own `wf` (proven: isTrustAgent) and one that names nobody: the person's token from a command line, a script,
 * and another company's agent, whose `wf --data <this company>` writes as the person here (wf-cli/discover.ts agentOf).
 * Never a guest or a plugin (shared/api/protocol.ts), a paired phone or browser (a device scope) or a linked PC.
 */
export function trustsCaller(ctx: Pick<HandlerContext, 'scope' | 'services'>): boolean {
  const { scope } = ctx;
  if (scope?.kind !== 'owner' || scope.guest || scope.plugin !== undefined) return false;
  return scope.agentId !== undefined ? isTrustAgent(ctx) : inTrustMode(ctx);
}

/**
 * Whose a profile, company or device here is (profiles.*, devices.give …): the person in the app window on this PC, and –
 * CEO 19.12.2026 ("im Trust-AI-Modus geht alles"), 20.12.2026 for a session that names no agent – whoever has this
 * company's owner token in Trust AI mode (trustsCaller). Never a paired phone or browser (a device scope) or a linked PC.
 */
export function atThisPc(ctx: Pick<HandlerContext, 'scope' | 'services'>): boolean {
  const { scope } = ctx;
  return (scope?.kind === 'owner' && scope.desktop === true && isPersonScope(scope)) || trustsCaller(ctx);
}

/**
 * Throws (forbidden, my own words) when this session may not make the call now; waits like a tool call when the gate asks.
 * `declared`: what the method declared at its registration.
 */
export async function checkCall(method: string, declared: RpcNeed, params: unknown, ctx: Pick<HandlerContext, 'scope' | 'services' | 'signal'>): Promise<void> {
  // Refuse in Secure before the generic gate can create an approval request.
  if (method === 'security.saveTrustAgreement') requireTrustAgreementActor(ctx);
  if (!ctx.scope || ctx.scope.kind !== 'owner' || !notPerson(ctx.scope)) return; // no scope: the runtime itself (an internal call)
  const { page, plugin } = ctx.scope;
  const agentId = plugin === undefined ? ctx.scope.agentId : undefined; // a plugin stands for no agent: nobody is asked for it
  if (page) {
    if (declared !== 'open' || !PAGES_MAY.has(method)) throw new WorkforceError('forbidden', pageRefusal(method));
    return;
  }
  const p = params && typeof params === 'object' && !Array.isArray(params) ? params as Record<string, unknown> : {};
  const unlisted = plugin === undefined ? undefined : pluginRefusal(method, p, plugin);
  if (unlisted) throw new WorkforceError('forbidden', unlisted);
  if (method === 'companies.tool') return companyTool(ctx);
  const need = resolveNeed(declared, p, agentId);
  if (approvalTodo(method, p, ctx)) throw new WorkforceError('forbidden', `This to-do is ${personName(ctx)}'s answer to a security request; it ends when they answer it – on their Tasks page or in Settings › Security –, and their answer reaches me as a wake.`);
  if (need.kind === 'open') return;
  const taken = agentId ? takenTurnLine(ctx.services, agentId) : undefined; // task_52zcqqxn: no outside step after its task was taken
  if (taken) throw new WorkforceError('forbidden', `Refused: wf ${method} is an outside step. ${taken}`);
  const name = personName(ctx);
  const security = (ctx.services as Partial<Pick<HandlerContext['services'], 'security'>> | undefined)?.security;
  // Trust AI mode stays the open system (owner 19.11.2026): only the security setup itself, the answers to its requests and
  // the links that mint a person's session are the person's there; exports, restore and linked PCs are theirs in Secure mode.
  // A guest (an agent of a linked PC or of another company, settings.change) never takes them: Trust AI opens this company's own agents.
  if (need.kind === 'person' && (need.always || ctx.scope.guest || plugin !== undefined || modeOf(security) !== 'trust')) {
    throw new WorkforceError('forbidden', personOnlyText(method, name));
  }
  if (need.kind === 'person') return;
  const click = clickDue(need.click, ctx.services?.settings);
  const noClick = click && clickRefusal(click, Boolean(agentId && security), name);
  if (noClick) throw new WorkforceError('forbidden', noClick);
  if (!security) return; // a runtime without the security service (narrow test rigs): nothing to gate by
  const summary = click ? PAID_STEP : method === 'settings.update' ? `Change settings: ${Object.keys(p).join(', ') || 'none'}` : `wf ${method}${need.path ? ` ${need.path}` : ''}`;
  const fingerprint = fingerprintOf(method, params);
  if (!agentId) {
    const verdict = security.check({ agentId: '', capability: need.capability, ...(need.path ? { path: need.path } : {}), fingerprint });
    if (verdict !== 'open' && plugin !== undefined) throw new WorkforceError('forbidden', `A plugin cannot call ${method} here: ${SECURITY_LABELS[need.capability]} is not open on this PC, and ${name} changes that in Settings › Security.`);
    if (verdict !== 'open') throw new WorkforceError('forbidden', `${SECURITY_LABELS[need.capability]} is closed on this PC for a call that names no agent (a wf without its agent, a script with the token from runtime.json): there is nobody the app could ask ${name} for. An agent's own wf asks ${name}; ${name} does it in Autark.`);
    return;
  }
  const result = await security.gate({ agentId, ...(ctx.scope.agentName ? { agentName: ctx.scope.agentName } : {}), capability: need.capability, summary, ...(need.path ? { path: need.path } : {}), ...(need.ask ? { ask: need.ask } : {}), ...(click ? { click: 'paid' as const } : {}), fingerprint, signal: ctx.signal });
  if (!result.ok) throw new WorkforceError('forbidden', result.text);
}

/**
 * companies.tool is how another company's runtime on this PC runs one of ITS agents' tool calls here (tools/registry.ts,
 * with this company's runtime.json token – no agent name, so it cannot be told apart from a shell). Refused for an agent's
 * own wf (named): its own tools it calls directly. What passes is gated inside with the caller's agent and this company's
 * settings (tools/builtin/companies.ts). The declared agent is not checked against this company's agents: a company made
 * from another's export has the same agent ids, and its calls are real ones. Which company sent it says its signature, where
 * this PC has several users (root/company-caller.ts).
 */
function companyTool(ctx: Pick<HandlerContext, 'scope'>): void {
  if (ctx.scope.kind === 'owner' && ctx.scope.agentId) throw new WorkforceError('forbidden', "companies.tool carries another company's tool calls into this one; my own tools I call directly, where the app checks them for me.");
}

/** True when a tasks/todos call that changes something names an approval request's to-do. */
function approvalTodo(method: string, p: Record<string, unknown>, ctx: Pick<HandlerContext, 'services'>): boolean {
  if (!/^(tasks|todos)./.test(method) || TODO_READS.has(method) || typeof p.id !== 'string') return false;
  try { return approvalIdOf(ctx.services.db, p.id) !== undefined; } catch { return false; }
}

/** The refusal of one of the person's own methods, in the calling agent's voice. */
export function personOnlyText(method: string, name: string): string {
  if (method === 'security.answer') return `Answering a security request is ${name}'s own step; their answer reaches me as a wake.`;
  if (method === 'security.saveTopic') return `${name} saves the security texts in Settings › Security. In Trust AI mode I change an agreement in its file under security/trust/ when ${name} clearly wants that change.`;
  if (method === 'security.signFullAutark' || method === 'security.endFullAutark') return `Full Autark is switched on and off by ${name} alone, with their own signature in Settings › Security.`;
  if (method === 'settings.update') return `The security mode and its switches are ${name}'s; they change them in Settings › Security.`;
  return `${method} is ${name}'s own step: the app takes it only from ${name} themselves – Autark's window or their phone –, never from a wf or a script. I tell ${name} what it is for, and they do it there.`;
}

/**
 * The answer a session gives a security request: refused for an owner session that is not the person and for an agent
 * or a linked PC's runtime; 'setting'/'place' (they open a switch) only from the owner's window or phone – a colleague
 * answers 'once' instead. `scope` undefined: the runtime itself (no RPC caller) – the answer stands.
 */
export function answerAs(scope: ClientScope | undefined, answer: ApprovalAnswer): ApprovalAnswer {
  if (!scope) return answer;
  if (notPerson(scope) || scope.kind === 'agent') throw new WorkforceError('forbidden', 'A security request is answered by the person themselves.');
  if (answer !== 'setting' && answer !== 'place') return answer;
  return scope.kind === 'owner' || scope.kind === 'device' ? answer : 'once';
}
