// A guest call (Einfach-Runde 2, point 24): a tool call that a linked PC of mine (devices/tools.ts 'tools.call') or another
// company on this PC (builtin/companies.ts 'companies.tool') sends for one of its agents. It goes through the registry's
// one pipeline (registry.ts callAsGuest) – mode, coerce + validate, leak guard, idempotency, journal – like a call of this
// runtime's own agent, and differs only in what this file says:
// - who it runs for: the calling agent – a linked PC's from my org (it is mine), another company's always a stand-in named
//   with where it comes from ("Jonas (Company B)"), never an agent of this org that happens to have its id;
// - where it is journaled: one guest run here per caller run (guestRunId), written 'done' and never 'running'
//   (RunJournal.guestRun), with the guest as its origin and the caller's run named in its summary; another company's under
//   that company's name (ownerKey), so no agent here reads it as its own work. The caller's own run
//   lives on its PC or in its company and journals the call there as well; a row with that run's id here would claim a
//   run that is not this runtime's (the context ledger copies a run with the PC it ran on, a crash check marks running
//   ones), and a 'running' row would tell the agent's home PC it is busy here. The call's
//   idempotency key is that guest run and the caller's call id: a resend of the same call gets its result, and no key of
//   this runtime's own runs is ever hit;
// - what it may run: from a linked PC only a remote tool; from another company every tool, tools.find too (22.12.2026: how its
//   agent learns what this company has), and a name this company lacks gets this company's closest ones (registry.ts); never
//   tools.call. It runs only here – a `device` that names this PC is dropped, one naming another PC is refused (it never
//   travels on);
// - its gate: first what only a guest passes – its call has not ended yet (a linked PC's while the person's "Stop all" holds
//   here: devices/tools.ts), and it names one of its agents, never the person or the system
//   (security/tool-gate.ts gateForwarded; a device with agents off refused it before, in place – devices/comm-only.ts) –, then the
//   gate every call passes, for that agent with this runtime's settings (tool-gate.ts gateToolCall, in the registry);
// - what goes back: redacted and never cut (the caller cuts a long output and keeps it on its own PC, outputs.ts), and
//   from another company without its structured part (its text parts carry the same, masked).
// A refusal before the tool runs is journaled here and thrown ('bad_request', or 'forbidden' from a gate), so the caller
// knows that nothing ran; a tool that throws is journaled here and its error goes back as it is (the caller reads it as
// before: nothing ran on an unreachable third PC, else an unknown effect).
// Owns: these rules and the stand-in. Never: runs a tool itself (the registry does), forwards a call on, or names a tool.

import { createHash } from 'node:crypto';
import type { RuntimeServices } from '../contracts.ts';
import type { ActionDescription, Guest, GuestCall, ToolContext, ToolDef, ToolOutput } from './types.ts';
import { DEVICE_ARG, ownerKey } from './types.ts';
import { CALL_TOOL } from './core-sets.ts';
import { placePhone, resolveDevice, safeSelfId } from './placement.ts';
import { gateForwarded } from '../security/tool-gate.ts';
import { stopWords } from '../agents/work-stop.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';

const NAME_MAX = 60;

const named = (call: GuestCall): string | undefined => call.agentName?.trim().slice(0, NAME_MAX) || undefined;

/** The calling agent as this runtime's tools see it (see the file header). */
function guestAgent(services: RuntimeServices, call: GuestCall, guest: Guest): ToolContext['agent'] {
  if (guest.kind === 'pc') { try { const own = services.org.get(call.agentId); if (own) return own; } catch { /* a stand-in */ } }
  const name = named(call);
  return {
    id: call.agentId, name: name ? `${name} (${guest.name})` : `Agent from ${guest.name}`, role: '', avatar: { kind: 'initials', value: 'AG' },
    mode: call.mode ?? 'general', skills: [], modelPolicy: {}, status: 'idle', createdBy: 'human', createdAt: 0, updatedAt: 0,
  } as unknown as ToolContext['agent'];
}

/** The run here that journals one caller run's calls: the same id for every call of that run from that guest. */
export function guestRunId(call: Pick<GuestCall, 'runId'>, guest: Pick<Guest, 'kind' | 'id'>): string {
  return `run_g${createHash('sha256').update(`${guest.kind}\n${guest.id}\n${call.runId}`).digest('hex').slice(0, 16)}`;
}

/** That run, written once; a journal without guestRun (a test's fake) journals what it can. */
function openRun(services: RuntimeServices, call: GuestCall, guest: Guest, agentId: string): string {
  const id = guestRunId(call, guest);
  const who = `${named(call) ?? 'An agent'} ${guest.kind === 'pc' ? 'on' : 'in'} ${guest.name}`;
  try {
    services.runs.guestRun?.({ id, agentId, trigger: 'event', origin: { source: `${guest.kind}:${guest.id}`, label: who }, summary: `Tool calls from ${who} (its run ${call.runId})` });
  } catch (error) { services.log.warn('guest run not journaled', { runId: id, error: toErrorData(error).message }); }
  return id;
}

/** The context a guest call runs with: its agent, its guest run, this PC; a linked PC's call also its name (fromPc: what a
 *  linked PC's agent may not do here, e.g. files.search) and its chat and task, which are mine as well; another company's
 *  the company's name (fromCompany: tools.find says how its agent runs a hit). */
export function guestContext(services: RuntimeServices, call: GuestCall, guest: Guest, signal: AbortSignal): Omit<ToolContext, 'services'> {
  const agent = guestAgent(services, call, guest);
  const pc = guest.kind === 'pc';
  const owner = ownerKey({ agent, ...(pc ? {} : { fromCompany: guest.name }) });
  return {
    agent, runId: openRun(services, call, guest, owner), mode: call.mode ?? (pc ? 'computer' : 'general'), deviceId: safeSelfId(services), signal, status: () => undefined,
    ...(pc ? { fromPc: guest.name, ...(call.conversationId ? { conversationId: call.conversationId } : {}), ...(call.taskId ? { taskId: call.taskId } : {}) } : { fromCompany: guest.name }),
  };
}

/** What a guest may run here: the arguments without a `device` that names this PC, or why not (see the file header). */
export function admit(services: RuntimeServices, tool: ToolDef | undefined, call: GuestCall, guest: Guest): { args: Record<string, unknown> } | { error: string } {
  if (guest.kind === 'pc' && !tool?.remote) return { error: `${call.name} does not run on another PC.` };
  if (!tool) return { args: call.args }; // the pipeline refuses it with this company's closest names
  if (tool.name === CALL_TOOL) return { error: `Name the tool to run in this company, not ${tool.name}.` };
  const { [DEVICE_ARG]: device, ...args } = call.args;
  if (device === undefined) return { args };
  if (tool.onPhone) { // the phone it names may hang off this PC only
    const at = placePhone(services, call.args, { deviceId: safeSelfId(services) }, tool.onPc);
    if ('error' in at) return at;
    if (!at.target) return { args: at.input };
  }
  const pc = tool.remote ? resolveDevice(services, device) : undefined; // identity-sync P4: a PC's number (tools/placement.ts)
  if (!pc || 'error' in pc || !pc.self) return { error: 'A call from another PC or company runs on this PC, so it takes no other device.' };
  return { args };
}

/** What a guest passes before the gate every call passes (see the file header): my refusal, or undefined. */
export function guestGate(ctx: ToolContext): string | undefined {
  if (ctx.signal?.aborted) return `Nothing ran here: ${ctx.signal.reason instanceof WorkforceError ? stopWords(ctx.signal.reason.message) : 'the call was stopped before'}.`;
  try { gateForwarded(ctx.agent.id); return undefined; } catch (error) { return toErrorData(error).message; }
}

/** A receiver's one way in: the registry's guest door (a registry without one, a test's fake, takes no guest calls). */
export function callAsGuest(services: RuntimeServices, call: GuestCall, guest: Guest, signal: AbortSignal): Promise<ToolOutput> {
  const tools = services.tools;
  if (!tools.callAsGuest) throw new WorkforceError('unavailable', 'This runtime takes no tool calls from another PC or company right now.');
  return tools.callAsGuest(call, guest, signal);
}

/** What goes back to the guest: another company's without the structured part (the text parts carry the same, masked). */
export function forGuest(output: ToolOutput, guest: Guest): ToolOutput {
  if (guest.kind !== 'company' || output.structured === undefined) return output;
  const { structured: _left, ...rest } = output;
  return rest;
}
