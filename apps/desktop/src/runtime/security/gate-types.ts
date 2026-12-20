// What a step asks the gate and what the gate answers: the request, the answer, the folders in force and the service's shape.
// Split from service.ts (its limit is 450 lines), which exports these types again, so callers keep their imports.
// Owns: these types. Never: holds, decides or waits (service.ts, approvals.ts, policy.ts).

import type { Allow, ApprovalAnswer, JobKind, JobScope, SecurityMode, SecuritySettings, SecuritySwitch, WebScope } from '../../shared/model/security-settings.ts';
import type { AskAbout } from '../../shared/text/permission-words.ts';
import type { ApprovalRequest } from '../../shared/api/methods-security-mode.ts';

export interface GateRequest {
  agentId: string;
  capability: SecuritySwitch;
  /** One line, what the agent would do ("Read C:\…\a.pdf", "Run: npm install", "Edit C:\…\x.ts"). */
  summary: string;
  /** The words of the plain sentence the person reads, and the exact step behind "Details" (default: summary). */
  ask?: AskAbout;
  /** A file path (read/write) or an app (computer) the request is about; the service derives the offered place. */
  path?: string;
  app?: string;
  /** web: the site the step reaches, or what it is when it reaches none (policy.ts CheckInput). */
  site?: string;
  web?: 'search' | 'tab';
  /** computer: the step shows the screen to others (policy.ts CheckInput). */
  capture?: true;
  /** A step of a kind the person allows once for the whole run (needs.ts job); its fingerprint names the kind, not the step. */
  job?: JobKind;
  /** With job 'use': the app the yes is for (JobScope). */
  scope?: JobScope;
  /** Same tool + same arguments → same fingerprint ("once" lets one later identical call through). */
  fingerprint: string;
  noLateGrant?: boolean;
  /** Asks even where the switch is open (a browser step the app recognises as paying, browser/commit-gate.ts); closed stays closed. */
  confirm?: true;
  chatId?: string;
  /** The agent's task, when the call belongs to one (the wake after a late answer goes there). */
  taskId?: string;
  /** The turn's run: where chatId/taskId are not given, the service takes them from the run (engines pass only this). */
  runId?: string;
  /** The agent's name where it is not in this company's org (a call from a linked PC or another company). */
  agentName?: string;
  /** The turn ends or is cancelled → stop waiting (the request stays while its run does). */
  signal?: AbortSignal;
}
/** `note` (ok): a step that was held for the person's permission and let through says so – first person, for the agent (tools/registry.ts puts it first in the step's result). `held`: the call waited for the person's answer. */
export type GateResult = { ok: true; note?: string; held?: true } | { ok: false; text: string }; // text: first person, for the agent
export interface FileScope {
  mode: SecurityMode;
  /** 'all' or the absolute folders that are open (the company's own folders first, then the listed ones). */
  read: 'all' | string[];
  write: 'all' | string[];
  commands: Allow;
  web: WebScope;
  /** The sites open when web is 'chosen' (siteOf form; their subdomains count with them; absent: none). */
  sites?: string[];
  /** Folders no agent may change except through the app: <data>/security in Secure mode (empty in Trust AI mode). */
  closed: string[];
  /**
   * Folders whose writes still ask (the gate decides) although they lie inside an open write folder: Autark's setup –
   * <workspace>/skills, and with write 'all' the data folder (the agent's own home there is open at the gate). Empty
   * while `setup` is 'yes'.
   */
  guarded?: string[];
}
export interface SecurityService {
  /** effective(securityOf(settings)) */
  current(): SecuritySettings;
  /** Synchronous: 'open' (go), 'ask' (gate would ask), 'closed' (hard no). */
  check(req: Pick<GateRequest, 'agentId' | 'capability' | 'path' | 'app' | 'site' | 'web' | 'fingerprint'>): 'open' | 'ask' | 'closed';
  /** open → { ok: true } at once; closed → refusal; ask → request + wait ≤ WAIT_MS. */
  gate(req: GateRequest): Promise<GateResult>;
  fileScope(agentId: string): FileScope;
  requests(): ApprovalRequest[];
  answer(id: string, answer: ApprovalAnswer): void;
  /** Looks at the held steps after every settings change and ends a run's requests with the run (compose/services.ts); returns the function that stops it. */
  follow?(): () => void;
  /** After a start: no call waits for a request kept from before, so each ends with its to-do (runtime/main.ts); how many ended. */
  reconcile?(): number;
  /** Apps a "once" opened for the computer helper's guard a moment (computer/service.ts). */
  openApps?(): string[];
  /** `text` as a model may see it: every value the vault knows as its handle (engines/registry.ts, before each model call). */
  redact?(text: string): string;
}
