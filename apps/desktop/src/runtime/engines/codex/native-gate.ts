// The security gate for the CLI engines' own tools (Sicher-Runde 19.11.2026): Claude Code's permission prompts, Codex's
// approval requests and ACP's permission requests each become one GateRequest of services.security (security/service.ts),
// so a native Read, Edit or shell command goes through the same gate as an Autark tool. Only in Secure mode: in Trust mode
// the engines keep today's flags and nothing here runs (no round trip, nothing slower).
// A step that names several files is asked about once – for the first file that is not open (a closed one first). Each
// request carries the turn's run, so a late answer wakes the agent in the chat or task it was working in.
// A step's fingerprint holds only what it does (effectOf: its command, files, URL or query), never free text such as a
// description or title the model writes anew each time – the same step tried again after a late "once" goes through.
// Owns: whether a turn runs secure, the fingerprint of a native step, which of its files the request names, and the gate
// call that never throws. Never: decides (the service does) or speaks a CLI's answer format (each engine does).

import { createHash } from 'node:crypto';
import type { SecuritySwitch } from '../../../shared/model/security-settings.ts';
import type { AskAbout } from '../../../shared/text/permission-words.ts';
import type { GateResult, SecurityService } from '../../security/service.ts';
import { isRecord } from '../shared.ts';
import type { EngineEvent, EngineTurnInput } from '../types.ts';

/** How an engine reaches the service: built after the engines, so it is looked up at each turn (undefined: Trust mode as today). */
export type SecurityLookup = () => SecurityService | undefined;

/** Whose turn a native step belongs to: the agent and its run (the service finds the run's chat and task). */
export interface NativeTurn { agentId: string; runId?: string; attempt?: () => boolean }

/** One registration, including all its in-flight asks. Revocation is final;
 * a successor may reuse the same provider id or run, never this authority. */
export function approvalAttempt(input: Pick<EngineTurnInput, 'signal' | 'beforeDispatch'>,
  bound: { ref: string; generation: number }, registered: () => boolean) {
  const end = new AbortController();
  const signal = AbortSignal.any([input.signal, end.signal]);
  const revoke = () => end.abort();
  const current = () => {
    if (signal.aborted) return false;
    try {
      if (registered()) {
        input.beforeDispatch?.(undefined, bound);
        if (!signal.aborted && registered()) return true;
      }
    } catch { /* a failed fence is a refusal */ }
    revoke();
    return false;
  };
  return { signal, revoke, current };
}

/** The service when the company runs in Secure mode; undefined in Trust mode or without a service (today's flags). */
export function secureService(lookup: SecurityLookup | undefined): SecurityService | undefined {
  try {
    const security = lookup?.();
    return security?.current().mode === 'secure' ? security : undefined;
  } catch { return undefined; }
}

/** The company's security mode now ('trust' without a service): a Codex thread loaded under another mode is opened anew (engine.ts). */
export function securityMode(lookup: SecurityLookup | undefined): string {
  try { return lookup?.()?.current().mode ?? 'trust'; } catch { return 'trust'; }
}

/** Arguments that say what a step does. */
const EFFECT_KEYS: readonly string[] = ['command', 'cmd', 'cwd', 'file_path', 'notebook_path', 'path', 'paths', 'locations', 'url', 'query', 'pattern', 'glob', 'app'];
/** Free text and knobs that never change what a step does. */
const FREE_TEXT: ReadonlySet<string> = new Set(['description', 'title', 'explanation', 'reason', 'why', 'justification', 'summary', 'timeout', 'run_in_background', 'prompt']);

/** What a step does, out of its arguments: the effect keys when it has any, else everything but free text. */
export function effectOf(args: unknown): unknown {
  if (!isRecord(args)) return args ?? null;
  const picked = EFFECT_KEYS.filter((key) => args[key] !== undefined && args[key] !== null).map((key) => [key, args[key]] as const);
  return Object.fromEntries(picked.length ? picked : Object.entries(args).filter(([key]) => !FREE_TEXT.has(key)));
}

/** Same CLI, same tool, same effect → same fingerprint (an answer "once" lets one later identical step through). Keys sorted. */
export function nativeFingerprint(engine: string, tool: string, effect: unknown): string {
  return `${engine}:${tool}:${createHash('sha256').update(stable(effect)).digest('hex').slice(0, 32)}`;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}

/** One native step of an agent's turn. */
export interface NativeStep extends NativeTurn {
  capability: SecuritySwitch;
  /** One line, what the agent would do ("Read C:\…\a.pdf", "Run: npm install"). */
  summary: string;
  /** The files the step names (absolute when the CLI gave them so). */
  paths?: readonly string[];
  /** web (25.11.2026): the site the step reaches (a host), or 'search' for a web search – policy.ts CheckInput. */
  site?: string;
  web?: 'search';
  /** The words of the permission ask: the engine's own purpose line, the exact command. */
  ask?: AskAbout;
  fingerprint: string;
  signal?: AbortSignal;
}

/**
 * Native steps that were held for the person's permission and let through (11.12.2026, task 24.4.44, after #478 did it for
 * Autark's own tools): an engine runs its own tool after its permission callback and reports the result itself, so that
 * result said nothing of the wait – and an agent could claim the step "ran straight away". The gate's `note` (the one text,
 * security/wait-notes.ts) is kept under the step's call id and put first in that call's `tool_end` output, where the ledger
 * and the person's view read the result. One instance per turn; `stamp` is the turn's emit filter.
 */
export class WaitedSteps {
  private readonly notes = new Map<string, string>();

  /** The gate's answer for the step `callId`: a note (held, or let through after an earlier "once") is kept for its result. */
  note(callId: string | undefined, result: GateResult): void {
    if (callId && result.ok && result.note) this.notes.set(callId, result.note);
  }

  /** The event itself; the `tool_end` of a step that waited gets the note as its first line (once). */
  stamp(event: EngineEvent): EngineEvent {
    if (event.type !== 'tool_end') return event;
    const note = this.notes.get(event.callId);
    if (!note) return event;
    this.notes.delete(event.callId);
    return { ...event, output: event.output ? `${note}\n${event.output}` : note };
  }
}

/**
 * The line steered into a running turn from the gate: its text (a refusal, or the note of a step the person held up), marked as
 * the app's own – a steered line reads like a user message, and this one is not the person's. One wording for Codex and Claude Code.
 */
export function gateSteer(text: string): string {
  return `[Autark app – security gate, not a message from the person] The step you just asked approval for: ${text}`;
}

/** The text a step gets when the gate itself failed: nothing ran. */
export const GATE_FAILED = 'BLOCKED – not executed. The app could not check this step, so it did not run and is not done; I try it again later and until then never report it as done.';

/**
 * Asks the gate about one native step. With files: all open → through at once; otherwise the request names the first
 * closed file, else the first one that would be asked about. A gate that throws refuses (GATE_FAILED).
 */
export async function gateNative(security: SecurityService, step: NativeStep): Promise<GateResult> {
  try {
    const paths = (step.paths ?? []).filter((file) => typeof file === 'string' && file.trim() !== '');
    let path: string | undefined;
    if (paths.length) {
      const seen = paths.map((file) => ({ file, state: security.check({ agentId: step.agentId, capability: step.capability, path: file, fingerprint: step.fingerprint }) }));
      const named = seen.find((one) => one.state === 'closed') ?? seen.find((one) => one.state === 'ask');
      if (!named) return { ok: true };
      path = named.file;
    }
    return await security.gate({
      agentId: step.agentId, capability: step.capability, summary: step.summary.slice(0, 300), fingerprint: step.fingerprint,
      ...(path ? { path } : {}), ...(step.site ? { site: step.site } : {}), ...(step.web ? { web: step.web } : {}), ...(step.ask ? { ask: step.ask } : {}),
      ...(step.attempt ? { attempt: step.attempt, noLateGrant: true } : {}),
      ...(step.runId ? { runId: step.runId } : {}), ...(step.signal ? { signal: step.signal } : {}),
    });
  } catch {
    return { ok: false, text: GATE_FAILED };
  }
}
