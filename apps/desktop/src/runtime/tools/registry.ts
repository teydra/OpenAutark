// The tool registry: one list of Autark tools, the same for every engine (an engine differs only in its direct offer,
// core-sets.ts). shell.exec starts in the CLI engines' env (engines/wf-shim.ts agentEnv).
// Owns: registration (remote tools get the optional `device` argument, acting ones `waitFor`: waits/step.ts, run on the
// PC that runs the step), the per-agent/per-mode offer (sorted, for prompt
// caching) and the one call path: can it work here → company placement (placement.ts placeCompany) → coerce + validate →
// device placement → leak redactor (secrets/guard.ts: a stored secret value arrives as its handle) → idempotency by
// (run, call id): a resend while it runs gets its result, one cut off before its result is told so → run here, on a
// linked PC or in another company on this PC → cut and redact (outputs.ts) → journal (journal.ts). Each call with an id
// is reported to the turn's tool boundary (onCall). A call that could not reach a linked PC wakes the agent once that
// PC is back (devices/back-wake.ts). The same path takes a guest's call (callAsGuest, Einfach-Runde 2 point 24): one a
// linked PC or another company on this PC sends for its agent, run here for that agent in its guest run (tools/guest.ts:
// who, which run, what it may run, its gate first, what goes back). A call refused before it runs (unknown tool, one
// that cannot work here, invalid arguments, a placement or tools.call shape that does not fit) is journaled as a failed
// call with its reason – a guest's is thrown as well, so its caller knows nothing ran; its
// arguments go into the journal only for a tool I can name: the keys its schema declares, its hidden ones masked
// (journal.ts hiddenArgs), and none of a tool with hidden arguments whose arguments were refused (journalable).
// Every tool is reachable in every mode (KI-Runde 17.11.2026: 16 of 17 agents could not reach phone.*): the mode chooses
// only the core set an engine holds directly (core-sets.ts) and its text. A tool that cannot work here is not listed: what
// it needs here is its own worksWhen (phone.*: a linked phone or adb, phone/linked.ts; feedback.report: Trust AI mode),
// read once per offer; a mode that names such a tool keeps it where it says so (setting adb up). Every fact the registry
// reads – needs, hidden and vault arguments, worksWhen, old names – stands on the tool (Einfach-Runde 2, point 12), never in a name list.
// 19.12.2026: a call under an old name or with an old field name is read in today's form first (old-names.ts), so every check,
// the journal and the result are the current tool's; a hidden tool runs but is offered nowhere; a call for a linked PC goes out
// as that PC knows it on any version (ToolDef.wire).
// 02.12.2026 (task_52zcqqxn): a turn whose task someone else ended or gave away runs only wrap-up calls – reading, thinking,
// task and chat tools, closing what it opened (tools/task-taken.ts); every other call is refused and journaled as refused.
// Sicher-Runde 19.11.2026: before a call runs here or goes to another company of this PC, the security gate
// (security/tool-gate.ts) – open, my refusal, or an approval request the call waits for (≤ 2 min); a refused call is
// journaled like any refusal. The receiving PC or company gates the call again with its own settings (identity-sync P2: a
// linked PC from before that did links only for its update). A closed tool stays offered.
// Never: retries external effects, puts secret values or hidden arguments into outputs or the journal, or forwards a call
// to a revoked, unknown or non-PC device.

import { randomUUID } from 'node:crypto';
import type { RuntimeServices, ToolRegistry } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import { compareAppVersions } from '../../shared/model/devices.ts';
import type { ActionDescription, Guest, GuestCall, SurfaceWatch, ToolContext, ToolDef, ToolOutput, ToolSpec, WorksWhen } from './types.ts';
import { DEVICE_ARG, failure, localAgentId } from './types.ts';
import { admit, forGuest, guestContext, guestGate } from './guest.ts'; // Einfach-Runde 2, point 24
import { inCompany, isRecord, onPc, place, placeCompany, safeSelfId, takenSchema, withDeviceArg, type CompanyTarget } from './placement.ts';
import { callCompany } from '../root/companies.ts';
import { coerce, validate } from './validate.ts';
import { finalizeOutput, preview, redactOutput, safeRedact } from './outputs.ts';
import { cachedResult, hiddenArgs, journalArgs, journalResult, journaled, safeItem, safeUpdate } from './journal.ts';
import type { OfferEngine } from './core-sets.ts';
import { CALL_TOOL, beyondOffer, coreNames } from './core-sets.ts';
import { callRefusal, callTarget, cannotWork, unknownTool } from './builtin/tools-meta.ts';
import { nowLine, todaysCall, type TodaysCall } from './old-names.ts';
import { withoutSecretValues } from '../secrets/guard.ts';
import { missed } from '../devices/back-wake.ts'; // B-080
import { gateToolCall, verdictOf } from '../security/tool-gate.ts'; // Sicher-Runde 19.11.2026
import { takenRefusal } from './task-taken.ts'; // 02.12.2026 (task_52zcqqxn)
import { FailedCalls } from './failed-calls.ts';
import { prepareWait, stepThenWait, withWaitArg } from '../waits/step.ts';
import { WAIT_ARG } from '../waits/condition.ts';

export interface ToolRegistryOptions {
  /** Late-bound: the registry is itself part of RuntimeServices. */
  services: () => RuntimeServices;
  /** Hook when a call with a call id starts (true) and ends (false): the turn's tool boundaries (agents/dispatch-boundary.ts). */
  onCall?(ctx: { agentId: string; runId: string; callId: string }, running: boolean): void;
}

/** '*' = everything, 'tasks.*' prefix globs, '!name' excludes. Last matching pattern wins. */
export function matchesPatterns(name: string, patterns: string[] | undefined): boolean {
  if (!patterns || patterns.length === 0) return true;
  let allowed = false;
  for (const raw of patterns) {
    const negate = raw.startsWith('!');
    const pattern = negate ? raw.slice(1) : raw;
    const regex = new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    if (regex.test(name)) allowed = !negate;
  }
  return allowed;
}

/** The first Autark that accepts shell.exec's `why` (3.4.26). */
const WHY_SINCE = '0.3.48';

/**
 * What a guest's caller (a linked PC, another company) reads of a tool's throw: the same error – its class, code, retry time and
 * details stay – with its message masked like the journal's copy (safeRedact: a vault value, a key's shape, a sign-in link's
 * credential). An error whose message needs no masking is thrown as it is; one that cannot be copied is thrown as it is too (the
 * receiver reads code and message only – toErrorData – and an error without a code reads as a plain "internal").
 */
export function maskedThrow(services: RuntimeServices, thrown: unknown): unknown {
  if (!(thrown instanceof Error)) return thrown;
  try {
    const shown = safeRedact(services.secrets, thrown.message);
    if (shown === thrown.message) return thrown;
    const copy: Error = Object.create(Object.getPrototypeOf(thrown), Object.getOwnPropertyDescriptors(thrown));
    Object.defineProperty(copy, 'message', { value: shown, writable: true, configurable: true, enumerable: false });
    if (typeof thrown.stack === 'string') Object.defineProperty(copy, 'stack', { value: thrown.stack.split(thrown.message).join(shown), writable: true, configurable: true, enumerable: false });
    return copy;
  } catch { return thrown; }
}

const WITHHELD_RESULT = 'The earlier result is withheld by this tool’s current output policy. The call was not repeated.';
const CUT_OFF = 'This call already started earlier, but no result was recorded (it was probably cut off), so whether it had an effect is unknown. I check that before doing it again.';

export class Registry implements ToolRegistry {
  private tools = new Map<string, ToolDef>();
  /** Old name → the tool that took it over (ToolDef.replaces). */
  private readonly old = new Map<string, string>();
  private options: ToolRegistryOptions;
  /** Calls running in this process by idempotency key (a resend gets the same result). */
  private readonly running = new Map<string, { tool: ToolDef; call: Promise<ToolOutput> }>();
  /** The same call failing again in a run (failed-calls.ts). */
  private readonly failed = new FailedCalls();

  constructor(options: ToolRegistryOptions) {
    this.options = options;
  }

  register(tool: ToolDef): void {
    if (!/^[a-z][a-z0-9_.-]{0,63}$/.test(tool.name)) throw new Error(`Invalid tool name: ${tool.name}`);
    const surface = tool.watches?.surface;
    if (surface && this.all().some((other) => other.name !== tool.name && other.watches?.surface === surface)) throw new Error(`Tool ${tool.name}: another tool already watches the ${surface}.`);
    const olds = Object.keys(tool.replaces ?? {});
    const taken = this.old.has(tool.name) ? tool.name : olds.find((old) => this.tools.has(old) || (this.old.get(old) ?? tool.name) !== tool.name);
    if (taken) throw new Error(`Tool ${tool.name}: ${taken} is already another tool's name.`);
    for (const old of olds) this.old.set(old, tool.name);
    this.tools.set(tool.name, withWaitArg(withDeviceArg(tool)));
  }

  unregister(name: string): void {
    this.tools.delete(name);
  }

  get(name: string): ToolDef | undefined {
    return this.tools.get(name) ?? this.tools.get(this.old.get(name) ?? '');
  }

  /** The call in today's form (old-names.ts). */
  private today(name: string, args: unknown): TodaysCall {
    return todaysCall((asked) => this.get(asked), name, args);
  }

  /** The watch of a surface, from the one tool that declares it (waits/step.ts). */
  private watcher(surface: SurfaceWatch['surface']): SurfaceWatch | undefined {
    return [...this.tools.values()].find((tool) => tool.watches?.surface === surface)?.watches;
  }

  all(): ToolDef[] {
    return [...this.tools.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  /** Is `tool` offered in `mode`? (Same rule for the offer and for calls: every tool that can work here – its worksWhen.)
   *  `works`: one answer per worksWhen for a whole offer – phone.* reads the devices once per specsFor, not per phone tool. */
  allowed(tool: ToolDef, _agent: Agent, mode: ModeInfo, works: (when: WorksWhen) => boolean = (when) => this.works(when)): boolean {
    if (tool.modes && !tool.modes.includes(mode.key)) return false;
    const when = tool.worksWhen;
    if (!when || works(when)) return true;
    const names = [tool.name, ...Object.keys(tool.replaces ?? {})]; // a saved mode may name it by an old name
    return when.named === true && (mode.tools ?? []).some((pattern) => pattern !== '*' && names.some((name) => matchesPatterns(name, [pattern])));
  }

  /** What a tool needs here holds now (one it cannot read does not). */
  private works(when: WorksWhen): boolean {
    try { return when.here(this.options.services()); } catch { return false; }
  }

  /** B-080: the same tools for every engine (an engine's direct offer is offerFor's core set). */
  specsFor(agent: Agent, mode: ModeInfo): ToolSpec[] {
    const read = new Map<WorksWhen, boolean>(); // one read per condition for the whole offer, however many tools share it
    const works = (when: WorksWhen) => { let holds = read.get(when); if (holds === undefined) read.set(when, holds = this.works(when)); return holds; };
    return this.all()
      .filter((tool) => !tool.hidden && this.allowed(tool, agent, mode, works))
      .map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }));
  }

  /** The engine's direct offer – the mode's core names and the meta tools, out of specsFor (same order); a tool with
   *  `offered` describes itself by what lies beyond the offer (tools.find: the families it reaches). */
  offerFor(agent: Agent, mode: ModeInfo, engine: OfferEngine): ToolSpec[] {
    const direct = coreNames(mode, engine);
    const usable = this.specsFor(agent, mode);
    let more: ToolSpec[] | undefined;
    return usable.filter((spec) => direct.has(spec.name)).map((spec) => {
      const offered = this.tools.get(spec.name)?.offered;
      return offered ? { ...spec, description: offered(more ??= beyondOffer(usable, direct, engine.id), engine.id) } : spec;
    });
  }

  /** `company`: tools.call's own `company` (B-075), apart from the target's arguments. */
  async call(name: string, args: unknown, base: Omit<ToolContext, 'services'>, callId: string, company?: unknown): Promise<ToolOutput> {
    if (name === CALL_TOOL) return this.callThrough(args, base, callId); // B-049 F4
    return this.failed.note(base.runId, name, company === undefined ? args : { company, args }, callId, await this.pipeline(name, args, base, callId, { company })); // the company is part of which call failed
  }

  /**
   * Einfach-Runde 2, point 24: a call that a linked PC (devices/tools.ts) or another company on this PC
   * (builtin/companies.ts) sends for one of its agents – the same pipeline as call(), for that agent, in its guest run,
   * with the guest's admission and gate (tools/guest.ts). A refusal before the tool runs is journaled and thrown.
   */
  async callAsGuest(call: GuestCall, guest: Guest, signal: AbortSignal): Promise<ToolOutput> {
    const services = this.options.services();
    const base = guestContext(services, call, guest, signal);
    const callId = call.callId?.trim() || `g${randomUUID()}`; // an older caller sends none: journaled all the same, never a resend match
    services.log.info('guest tool call', { kind: guest.kind, from: guest.id, tool: call.name, agentId: call.agentId, runId: call.runId, guestRun: base.runId });
    const today = this.today(call.name, call.args); // a caller of an older version says the old name
    const admitted = admit(services, today.tool, { ...call, name: today.name, args: today.args as GuestCall['args'] }, guest);
    if ('error' in admitted) {
      this.refuse(services, base, today.name, today.args, callId, admitted.error);
      throw new WorkforceError('bad_request', safeRedact(services.secrets, admitted.error));
    }
    return forGuest(await this.pipeline(today.name, admitted.args, base, callId, { guest }), guest);
  }

  /** Only a resend of the original tool can share its result. Both journal writes are best effort. */
  private replay(services: RuntimeServices, runId: string, idemKey: string, tool: ToolDef): ToolOutput | Promise<ToolOutput> | undefined {
    const running = this.running.get(idemKey);
    if (running) {
      if (running.tool !== tool || running.tool.suppressResultReplay?.()) return failure(WITHHELD_RESULT);
      // A connector may have enabled projection while the call ran.
      return running.call.then(output => running.tool.suppressResultReplay?.() ? failure(WITHHELD_RESULT) : output);
    }
    let entries;
    try { entries = journaled(services, idemKey); } catch { return failure(WITHHELD_RESULT); }
    if (!entries.length) return undefined;
    const result = entries.find(row => row.idem_key === `${idemKey}:result`);
    if (!result) return failure(CUT_OFF);
    const original = result.name && this.get(result.name);
    if (!original || original !== tool || original.suppressResultReplay?.()) return failure(WITHHELD_RESULT);
    const call = entries.find(row => row.idem_key === idemKey);
    if (result.kind !== 'tool_result' || result.run_id !== runId
      || (call && (call.kind !== 'tool_call' || call.run_id !== runId || call.name !== result.name))) return failure(WITHHELD_RESULT);
    return cachedResult(services, result) ?? failure(WITHHELD_RESULT);
  }

  /** The one call path (see the file header): a call of this runtime's agent, or a guest's (`guest`: never placed elsewhere). */
  private async pipeline(asked: string, askedArgs: unknown, base: Omit<ToolContext, 'services'>, callId: string, through: { company?: unknown; guest?: Guest }): Promise<ToolOutput> {
    const { company, guest } = through;
    const { name, args, tool, was } = this.today(asked, askedArgs);
    const services = this.options.services();
    const ctx: ToolContext = { ...base, services, callId: callId || undefined }; // a nested call never inherits its caller's id
    let refusal: 'bad_request' | 'forbidden' = 'bad_request'; // a guest hears a refusal as one: nothing ran (a gate's is 'forbidden')
    const refuse = (reason: string, argsRefused = false): ToolOutput => {
      const output = this.refuse(services, base, name, args, callId, reason, argsRefused);
      if (guest) throw new WorkforceError(refusal, safeRedact(services.secrets, reason));
      return output;
    };
    if (!tool) return refuse(unknownTool(name, this.all().filter((one) => !one.hidden)));
    // Verify the caller before placement, joining an in-flight call or replaying a result.
    const localOnly = typeof tool.localAgentOnly === 'function' ? tool.localAgentOnly(isRecord(args) ? args : {}) : tool.localAgentOnly === true;
    if (localOnly && (guest || !localAgentId(ctx))) {
      refusal = 'forbidden';
      return refuse(`${name} requires a verified agent of this company.`);
    }

    let mode: ModeInfo | undefined;
    try { mode = services.modes.get(ctx.mode); } catch { mode = undefined; }
    if (mode && !this.allowed(tool, ctx.agent, mode)) return refuse(cannotWork(name, tool));

    const placedIn = guest ? { input: args } : placeCompany(services, tool, args, company); // B-075: `company` – another company of this PC runs it; a guest's never travels on
    if ('error' in placedIn) return refuse(placedIn.error);
    if (localOnly && placedIn.target) return refuse(`${name} runs only in this company.`);
    const takes = takenSchema(tool);
    const given = coerce(placedIn.input, takes); // B-080: "2" where a number fits, an enum value in another case
    const errors = validate(given, takes);
    if (errors.length) {
      const stray = !tool.remote && isRecord(given) && Object.hasOwn(given, DEVICE_ARG) && errors.some((line) => line.startsWith(`${DEVICE_ARG}:`));
      return refuse(stray ? `${name} always runs on this PC, so it takes no "${DEVICE_ARG}".` : `Invalid arguments for ${name}:\n${errors.join('\n')}`, true);
    }
    const fields = (given ?? {}) as Record<string, unknown>;
    const placed: ReturnType<typeof place> = placedIn.target ? { input: fields } : place(services, tool, fields, ctx); // in another company, that one places it
    if ('error' in placed) return refuse(placed.error);
    const { target } = placed;
    const input = withoutSecretValues(services.secrets, placed.input, tool.vaultArgs); // owner 29.10.2026 (secrets/guard.ts)

    // Idempotency: the same (run, call id) never executes twice (engine retries, reconnects): a
    // resend while it runs gets its result; one whose result was never journaled is told so.
    const idemKey = `${ctx.runId}:${callId}`;
    const replay = this.replay(services, ctx.runId, idemKey, tool);
    if (replay) return replay;

    let action: ActionDescription = { summary: name, external: false };
    if (tool.describe) {
      try { action = tool.describe(input, ctx); } catch (error) {
        if (!placedIn.target) return refuse(`Invalid arguments for ${name}: ${toErrorData(error).message}`, true); // in another company its describe read this one's data
      }
    }
    const taken = takenRefusal(tool, input, ctx); // task_52zcqqxn: the turn's task was ended or given away by someone else
    if (taken) return refuse(taken);
    const step = action; // what the gate sees: the step itself (its app, its file), before it is named for another PC or company
    if (target) action = onPc(action, target);
    if (placedIn.target) action = inCompany(action, placedIn.target); // judged external there: its effect is that company's

    // The turn's tool boundary follows this call under its id from here (a resend above is the same call).
    const report = (on: boolean) => { if (callId && !guest) { try { this.options.onCall?.({ agentId: ctx.agent.id, runId: ctx.runId, callId }, on); } catch { /* bookkeeping only */ } } }; // a guest's call is no turn here
    report(true);
    refusal = 'forbidden'; // from here a refusal is a gate's
    const unwelcome = guest && guestGate(ctx); // point 24: what a guest passes first (tools/guest.ts)
    if (unwelcome) return refuse(unwelcome);
    // Sicher-Runde: the security gate; a wait counts as the call running. A call for a linked PC is gated there (the same
    // company's settings); a call into another company of this PC passes this company's gate for its own agent here and that
    // company's gate there (devices/tools.ts, builtin/companies.ts).
    let waited: string | undefined; // 09.12.2026: the step was held for the person's permission and allowed – its result says so first
    if (!target) {
      const early = placedIn.target ? undefined : tool.refusedNow?.(ctx, input); // before the gate: nobody approves what cannot run
      const gated = early ? { refused: early } : await gateToolCall(services.security, tool, input, { ...step, summary: action.summary }, ctx).catch((error: unknown) => ({ refused: toErrorData(error).message }));
      if (gated.refused) { report(false); return refuse(gated.refused); }
      waited = gated.note;
    }
    // Another invocation may have claimed either key while this call waited at a gate.
    const claimed = this.replay(services, ctx.runId, idemKey, tool);
    if (claimed) { report(false); return claimed; }
    const call = this.invoke(services, { tool, args: input, action, ctx, company: placedIn.target, guest, notes: [guest ? undefined : nowLine(tool, was), waited].filter((line) => line !== undefined) }, callId, idemKey, target?.name);
    this.running.set(idemKey, { tool, call });
    try { return await call; } finally { this.running.delete(idemKey); report(false); }
  }

  /**
   * tools.call: its target runs through call() under the target's own name and this call id – the same validation,
   * journal and result as a direct call (tools-meta.ts callRefusal); a target that succeeded and is in no core set (also
   * not the file and web tools an engine without its own gets) is noted for when its session next starts anew (learned.ts).
   */
  private async callThrough(args: unknown, base: Omit<ToolContext, 'services'>, callId: string): Promise<ToolOutput> {
    const services = this.options.services();
    const target = callTarget(args);
    if ('error' in target) return this.failed.note(base.runId, CALL_TOOL, args, callId, this.refuse(services, base, CALL_TOOL, args, callId, target.error));
    const today = this.today(target.name, target.args);
    const refused = callRefusal({ ...base, services, callId: callId || undefined }, today.name);
    if (refused) return this.failed.note(base.runId, CALL_TOOL, args, callId, this.refuse(services, base, today.name, today.args, callId, refused)); // refused here, so call() never counts it too
    return this.call(target.name, target.args, base, callId, target.company);
  }

  /** A call refused before it runs, journaled as a failed call with its reason (once per call id; without one, only answered). */
  private refuse(services: RuntimeServices, base: Omit<ToolContext, 'services'>, name: string, args: unknown, callId: string, reason: string, argsRefused = false): ToolOutput {
    const output = failure(safeRedact(services.secrets, reason)); // a refusal quotes the argument it refused (an address, a value): masked like any result, journaled and answered alike
    if (!callId || !base.runId) return output;
    const idemKey = `${base.runId}:${callId}`;
    const shown = safeRedact(services.secrets, name); // the name asked for is as free as the reason: "Unknown tool" quotes it
    try {
      // Journal.item returns an existing row including its data. Never collide with a result-only record.
      if (this.running.has(idemKey) || journaled(services, idemKey).length) return output;
      safeItem(services, base.runId, { kind: 'tool_call', name: shown, data: { callId, args: preview(services.secrets, this.journalable(name, args, argsRefused)), summary: shown, refused: true }, effectStatus: 'none', idemKey });
      journalResult(services, base.runId, shown, callId, idemKey, output, []);
    } catch { /* the journal is best effort: the refusal is answered all the same */ }
    return output;
  }

  /**
   * The arguments the journal may show for a refused call: of a registered tool (a tools.call unwrapped to its target
   * first), the keys its schema declares, its hidden ones masked. Nothing else is written – no tool I cannot name, no
   * key the schema does not know, nothing of a tool with hidden arguments whose arguments were refused: a password on its
   * way into the vault under a wrong key is not stored yet, so no redactor would know it. The reason line says what happened.
   */
  private journalable(name: string, args: unknown, argsRefused: boolean): Record<string, unknown> {
    const target = name === CALL_TOOL ? callTarget(args) : { name, args };
    if ('error' in target) return {};
    const tool = this.tools.get(target.name);
    if (!tool || !isRecord(target.args)) return {};
    const hidden = hiddenArgs(tool);
    if (hidden && argsRefused) return {};
    const declared = isRecord(tool.inputSchema.properties) ? tool.inputSchema.properties : {};
    return journalArgs(Object.fromEntries(Object.entries(target.args).filter(([key]) => Object.hasOwn(declared, key))), hidden);
  }

  /** run → journal, for a call id that has not started before. A guest's output is redacted, never cut (its caller cuts
   *  and keeps a long one on its own PC), and a throw goes back to it as it is once journaled here (its caller reads it). */
  private async invoke(services: RuntimeServices, call: { tool: ToolDef; args: Record<string, unknown>; action: ActionDescription; ctx: ToolContext; company?: CompanyTarget; guest?: Guest; notes: string[] }, callId: string, idemKey: string, device?: string): Promise<ToolOutput> {
    const { tool, args: input, action, ctx, company, guest, notes } = call;
    const name = tool.name;
    // Summaries are redacted too: a tool may echo a filled value.
    const callData = { callId, args: preview(services.secrets, journalArgs(input, hiddenArgs(tool))), summary: preview(services.secrets, action.summary), category: tool.category, ...(device ? { device } : {}) };
    const callItem = safeItem(services, ctx.runId, { kind: 'tool_call', name, data: callData, effectStatus: action.external ? 'pending' : 'none', idemKey });
    const started = Date.now();
    let output: ToolOutput;
    let thrown: unknown;
    try {
      output = company ? await forward(company, tool, input, ctx) : await this.execute(tool, input, ctx, action);
    } catch (error) {
      thrown = error;
      // A throw after an external call started may still have had an effect: never retry blindly.
      output = { ...failure(thrownText(services, name, error) + (guest ? '' : backLater(ctx, error))), effect: action.external ? { status: 'unknown' } : undefined };
    }
    const { output: shown, blobIds } = guest ? { output: redactOutput(output, services.secrets), blobIds: [] } : await finalizeOutput(output, services, name);
    const finalOutput: ToolOutput = notes.length ? { ...shown, content: [...notes.map((line) => ({ type: 'text' as const, text: line })), ...shown.content] } : shown; // the facts at their source: first lines of what the model reads and the journal keeps
    if (callItem && action.external) {
      const status = finalOutput.effect?.status ?? (finalOutput.isError ? 'failed' : 'confirmed');
      safeUpdate(services, callItem, { effectStatus: status, data: { ...callData, ms: Date.now() - started, externalId: finalOutput.effect?.externalId } });
    }
    journalResult(services, ctx.runId, name, callId, idemKey, finalOutput, blobIds);
    if (guest && thrown !== undefined) throw maskedThrow(services, thrown);
    return finalOutput;
  }

  private async execute(tool: ToolDef, input: Record<string, unknown>, ctx: ToolContext, action: ActionDescription): Promise<ToolOutput> {
    const remote = ctx.deviceId !== undefined && tool.remote && ctx.deviceId !== safeSelfId(ctx.services);
    if (!remote) {
      const stepWait = (args: Record<string, unknown>) => prepareWait(tool, args, ctx, (surface) => this.watcher(surface), (need) => verdictOf(ctx.services.security, tool, need, input, action, ctx));
      const run = async (args: Record<string, unknown>) => normalizeOutput(await tool.run(args, tool.waitsOn ? { ...ctx, stepWait } : ctx));
      const wait = tool.waitsFirst ? undefined : stepWait(input);
      if (!wait) return run(input);
      if ('refused' in wait) return failure(wait.refused);
      return (await stepThenWait(wait, ctx, () => run(wait.args))).output;
    }
    // Nothing ran there when the dial failed or was stopped (reachable: false) or that PC refused the call before
    // its tool ran (PEER_REFUSALS): a plain failure, never unknown.
    let result: unknown;
    // shell.exec's `why` only words that PC's permission ask, and an older Autark refuses the property. Decided before sending:
    // that PC journals its refusal under this callId, so a resend without `why` would only get the refusal back.
    const pc = ctx.services.devices.list().find((device) => device.id === ctx.deviceId);
    const pcName = pc?.name ?? ctx.deviceId;
    const before = (version: string) => compareAppVersions(pc?.caps?.version ?? '', version) < 0;
    const { why: _why, ...withoutWhy } = input;
    const args = input.why !== undefined && before(WHY_SINCE) ? withoutWhy : input;
    const { since, ...known } = tool.wire?.(args) ?? { name: tool.name, args };
    if (since && before(since)) return failure(`PC ${pcName} runs Autark ${pc?.caps?.version ?? 'in an unknown version'}, and this needs ${since} there – nothing ran. The same in single calls works, or update that PC.`);
    try {
      result = await ctx.services.devices.call(ctx.deviceId!, 'tools.call', {
        ...known, agentId: ctx.agent.id, agentName: ctx.agent.name, runId: ctx.runId, callId: ctx.callId, // point 24: a resend gets its result there
        conversationId: ctx.conversationId, taskId: ctx.taskId, mode: ctx.mode,
      }, ctx.signal);
    } catch (error) {
      if (!nothingRan(error)) throw error;
      // An Autark from before `waitFor` refuses the argument itself, as a property it does not know.
      if (input[WAIT_ARG] !== undefined && error.code === 'bad_request' && error.message.includes(`${WAIT_ARG}: unknown property`)) {
        return failure(`PC ${pcName} runs an Autark without ${WAIT_ARG} – nothing ran there. Run the step without it and look afterwards (phone.ui_tree, computer.ui_tree, browser.snapshot), or update that PC.`);
      }
      return failure(error.message + backLater(ctx, error, ctx.deviceId));
    }
    return normalizeOutput(result);
  }
}

/** A known error as it is; a plain throw by its own words, masked and logged ("Something went wrong" leaves nothing to fix). */
function thrownText(services: RuntimeServices, name: string, error: unknown): string {
  const data = toErrorData(error), said = error instanceof Error ? safeRedact(services.secrets, error.message).slice(0, 300) : '';
  if (data.code !== 'internal' || !said) return data.message;
  services.log?.warn('tool threw', { tool: name, error: said });
  return `The tool failed: ${said}`;
}

/**
 * B-080: for a call that could not reach a linked PC (unavailable, reachable false; not a refusal, never this PC): the
 * agent is noted for a wake when that PC is back (devices/back-wake.ts), and the sentence that says so; else ''.
 * `forwardedTo`: the PC a forwarded call went to. An error naming another PC came from that PC's own dial of a third
 * one (a devices.send_file there): this PC may well reach the third PC, so no online change and no wake would come –
 * the plain failure then.
 */
function backLater(ctx: ToolContext, error: unknown, forwardedTo?: string): string {
  if (!(error instanceof WorkforceError) || error.code !== 'unavailable' || error.details?.reachable !== false || error.details.refused) return '';
  const named = typeof error.details.deviceId === 'string' ? error.details.deviceId : undefined;
  if (forwardedTo !== undefined && named !== undefined && named !== forwardedTo) return '';
  const id = named ?? forwardedTo;
  if (!id || id === safeSelfId(ctx.services)) return '';
  return missed(ctx.services, id, { agentId: ctx.agent.id, conversationId: ctx.conversationId, taskId: ctx.taskId }) ? ' I hear it here when it is back.' : '';
}

const PEER_REFUSALS: ReadonlySet<string> = new Set(['forbidden', 'bad_request']); // that PC's or company's checks and arguments (devices/tools.ts, builtin/companies.ts)

/** Nothing ran there: the call never reached it (reachable: false) or it refused before its tool ran (PEER_REFUSALS). */
const nothingRan = (error: unknown): error is WorkforceError => error instanceof WorkforceError && (error.details?.reachable === false || PEER_REFUSALS.has(error.code));

/** B-075: runs a call in another company's runtime on this PC (its companies.tool); the result names that company. */
async function forward(company: CompanyTarget, tool: ToolDef, input: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutput> {
  let result: unknown;
  try {
    result = await callCompany(company.dir, 'companies.tool', {
      name: tool.name, args: input, agentId: ctx.agent.id, agentName: ctx.agent.name, runId: ctx.runId, callId: ctx.callId, mode: ctx.mode, from: company.from,
    }, { signal: ctx.signal });
  } catch (error) {
    if (!nothingRan(error)) throw error;
    return failure(`${company.name}: ${error.message}`);
  }
  const output = normalizeOutput(result);
  return { ...output, content: [{ type: 'text', text: `In ${company.name}:` }, ...output.content] };
}

/** Accepts plain strings or partial outputs from tools/devices and returns a valid ToolOutput. */
function normalizeOutput(value: unknown): ToolOutput {
  if (typeof value === 'string') return { content: [{ type: 'text', text: value }] };
  if (value && typeof value === 'object' && Array.isArray((value as ToolOutput).content)) return value as ToolOutput;
  return { content: [{ type: 'text', text: JSON.stringify(value ?? null) }], structured: value };
}
