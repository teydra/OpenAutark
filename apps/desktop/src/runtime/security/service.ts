// The company's security gate (owner 19.11.2026, Sicher-Runde): every Autark tool call (tools/registry.ts via
// tool-gate.ts), every engine's own tool request (engines/*) and an agent's own `wf` calls of the person's methods
// (security/rpc-guard.ts) ask here. Open → on at once; closed for good → my refusal; a closed switch → an approval request
// the person answers (once, always this setting, always this place, decline) – the call waits for it up to WAIT_MS and
// otherwise ends with a text that says the request stays and that the answer wakes me. Each request is also the person's
// to-do with a choice (tasks/approval-todo.ts), so it shows on the Tasks page and is pushed to their phone; answering it ends here.
// 'setting' and 'place' change settings.json's `security` section through SettingsService.update (the person's path).
// FX2 (19.11.): "once" goes to one call of the asking agent only (approvals.ts); a request without chat/task takes them
// from its run (an engine's own tool), so the late answer wakes the agent where it was working; folders handed to the
// engines are real paths (policy.ts realPath).
// 25.11.2026 (Andrea Griffiths' test: a declined command, and the agent still said it was done): every refusal the agent
// reads starts with BLOCKED and ends with neverReportDone() – nothing ran, never report it as done –, and a declined or closed
// step stands as a quiet "Blocked: …" line in the chat it was asked from, whatever the engine tells its model.
// Owns: SecurityService, the requests' life (approvals.ts), the wake after a late answer, the refusal texts, the
// "Blocked" line, the apps a "once" opened for the computer helper a moment and the text a model may see (redact: the
// vault's known values, for the engines' one choke point, engines/redacted.ts). Never: decides (policy.ts), maps tool calls (tool-gate.ts), lets an agent answer.
// 08.12.2026 (Stanislaus, task 3.4.14: "wenn sie nicht wirklich autark arbeitet, dass es eben daran liegt"): a step held
// because of Secure mode – Trust AI would let it through, or only ask where Secure refuses – says so: the "Blocked" line
// names Secure mode, and the agent's refusal carries the reason with where to switch, in full the first time that kind of
// step is held in a chat during this run, short after, so the person hears it once, not on every step.
// 09.12.2026 (a tester's real-engine run: 0 of 4 held answers named Secure mode): the request's own to-do says it too
// (tasks/approval-todo.ts), the refusal text makes the model name "Secure mode" with the English labels, and a settings change
// that opens a held step ends its request and to-do (follow, releaseOpened) – the person's mode switch is the answer.
// 10.12.2026 (Sara's scout round 2 on 0.3.44: eleven asks, 22 clicks, for one read-only phone question; old asks still
// under "Needs you" after a restart): the person is asked once per job, not per step. A step of a job kind (needs.ts job:
// a phone step that only looks, or one that navigates) asks one plain question for the run, and "once" allows that kind
// for the rest of the run (approvals.ts allowJob) – a navigating one only in the app it named (Vera, same day; JobScope);a step a hard rule forbids is refused before the gate (tools/types.ts
// refusedNow). A request lives as long as its run: when the run ends, or the app starts again, nobody waits for it, so
// its to-do ends quietly ("No longer needed – the job has ended") and the agent, whose turn is over, is not woken.

import { statSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { Allow, ApprovalAnswer, ApprovalPlace, JobKind, JobScope, SecurityMode, SecuritySettings, SecuritySwitch, WebScope } from '../../shared/model/security-settings.ts';
import { effective, SECURITY_LABELS, webDomainsOf } from '../../shared/model/security-settings.ts';
import { answerWords, askEndedWords, askStep, blockedWhy, blockedWords, detailOf, permissionLang, plainSentence, type AskAbout, type PermissionLang } from '../../shared/text/permission-words.ts';
import type { ApprovalRequest } from '../../shared/api/methods-security-mode.ts';
import { securityOf } from '../../shared/model/system.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { newId } from '../../shared/ids.ts';
import { KvRepo } from '../store/kv.ts';
import { currentCaller } from '../rpc/caller.ts';
import { Approvals, WAIT_MS, type StoredRequest } from './approvals.ts';
import { closedText, decide, opened, ownFolders, placeOf, realPath, securityFolder, tempFolders, appName, type Places } from './policy.ts';
import { heldEarlierText, waitedText } from './wait-notes.ts';
import { closeApprovalTodo, openApprovalTodo } from '../tasks/approval-todo.ts';
import { actingAs } from '../settings/security-log.ts';

export { WAIT_MS } from './approvals.ts';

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
  /** A step of a kind the person allows once for the whole run (needs.ts job); its fingerprint names the kind, not the step. */
  job?: JobKind;
  /** With job 'use': the app the yes is for (JobScope). */
  scope?: JobScope;
  /** Same tool + same arguments → same fingerprint ("once" lets one later identical call through). */
  fingerprint: string;
  noLateGrant?: boolean;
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
  /** `text` as a model may see it: every value the vault knows as its handle (engines/redacted.ts, before each model call). */
  redact?(text: string): string;
}

/** An app answered "once" stays open to the helper's guard this long (the step it was for runs at once). */
export const ONCE_APP_MS = 2 * 60_000;

type Services = Pick<RuntimeServices, 'settings' | 'paths' | 'clock' | 'log'> & Partial<RuntimeServices>;

const allowsLateGrant = (step: Pick<GateRequest, 'job' | 'noLateGrant'>): boolean => !step.job && !step.noLateGrant;

export class Security implements SecurityService {
  private readonly services: () => Services;
  private readonly waitMs: number;
  private store?: Approvals;
  private readonly onceApps = new Map<string, number>();

  constructor(deps: { services: () => Services; waitMs?: number }) {
    this.services = deps.services;
    this.waitMs = deps.waitMs ?? WAIT_MS;
  }

  current(): SecuritySettings {
    return effective(securityOf(this.services().settings.get()));
  }

  check(req: Pick<GateRequest, 'agentId' | 'capability' | 'path' | 'app' | 'site' | 'web' | 'fingerprint'>): 'open' | 'ask' | 'closed' {
    return decide(this.current(), this.places(), req).verdict;
  }

  redact(text: string): string {
    try { return this.services().secrets?.redact(text) ?? text; } catch { return text; } // the vault not ready: the text goes as it is
  }

  async gate(req: GateRequest): Promise<GateResult> {
    const decision = decide(this.current(), this.places(), req);
    if (decision.verdict === 'open') return { ok: true };
    const name = this.personName();
    if (decision.verdict === 'closed') {
      const where = this.whereFrom(req);
      const secure = decision.why !== 'security' && this.bySecure(req, 'closed'); // Autark's own security setup: its text already says where it is changed
      const lang = this.lang();
      this.blockedLine(where.chatId, req.agentId, this.sentence(req, decision.capability, lang), blockedWhy({ closed: decision.capability, pc: this.pcName(), secure }, lang), req.agentName);
      const reason = secure ? ` ${secureReasonText(decision.capability, name)}` : '';
      return { ok: false, text: `${BLOCKED} ${closedText(decision.why ?? 'security', name, this.pcName())}${reason} ${neverReportDone(name)}` };
    }
    const store = this.approvals();
    if (req.job && store.jobAllowed(req.runId, req.agentId, decision.capability, req.job, req.scope?.id)) return { ok: true }; // allowed for this job already
    if (allowsLateGrant(req) && store.take(req.agentId, req.fingerprint)) return { ok: true, note: heldEarlierText(name) };
    const secure = this.bySecure(req, 'ask');
    const request = store.find(req.agentId, req.fingerprint, req.runId) ?? this.open(req, decision.capability, secure, stepOf(req));
    const answer = await store.wait(request.id, this.waitMs, req.signal);
    if (answer === 'decline') return { ok: false, text: declinedText(request.summary, name) };
    if (answer === 'waiting') return { ok: false, text: waitingText(request, name, this.pcName(), this.lang(), secure ? secureReasonText(decision.capability, name, true) : undefined) };
    if (answer === 'spent' && req.job && store.jobAllowed(req.runId, req.agentId, decision.capability, req.job, req.scope?.id)) return { ok: true, held: true }; // a job's "once" is for every step of it
    if (answer === 'spent') return { ok: false, text: `${name} allowed "${request.summary}" once, and that one time went to the same step running alongside this one; this call did not run.` };
    return { ok: true, held: true, note: answer === 'opened' ? waitedText(name, `${name}'s security settings allowed it`) : waitedText(name, `${name} clicked "${answerWords(request, answer, this.lang())}"`) };
  }

  fileScope(agentId: string): FileScope {
    const settings = this.current();
    const places = this.places();
    const own = ownFolders(places, agentId);
    const secure = settings.mode === 'secure';
    const real = (folders: readonly string[]): string[] => [...new Set(folders.map((folder) => realPath(folder, places.workspace)))]; // the spelling the engines' own checks see
    return {
      mode: settings.mode,
      read: settings.read === 'all' ? 'all' : real([...own.read, ...settings.readFolders]),
      write: settings.write === 'all' ? 'all' : real([...own.write, ...settings.writeFolders]),
      commands: settings.commands,
      web: settings.web,
      sites: webDomainsOf(settings),
      closed: secure ? real([securityFolder(places)]) : [],
      guarded: settings.setup === 'yes' ? [] : real([path.join(places.workspace, 'skills'), ...(settings.write === 'all' ? [places.data] : [])]),
    };
  }

  requests(): ApprovalRequest[] {
    const lang = this.lang();
    return this.approvals().list().map(({ fingerprint: _f, taskId: _t, bySecure: _b, step, scope: _p, noLateGrant: _n, ...shown }) => ({
      ...shown,
      // a request kept from before it had them (the kv table survives an update)
      sentence: shown.sentence || plainSentence({ capability: shown.capability }, lang), detail: shown.detail || shown.summary,
      ...(step && this.trustVerdict({ agentId: shown.agentId, capability: shown.capability, ...step }) === 'open' ? { trustOpens: true as const } : {}),
    }));
  }

  answer(id: string, answer: ApprovalAnswer): void {
    const caller = currentCaller()?.scope;
    if (caller && ((caller.kind === 'owner' && caller.agentId) || caller.kind === 'agent')) throw new WorkforceError('forbidden', 'A security request is answered by the person themselves.');
    const store = this.approvals();
    const request = store.get(id);
    if (!request) throw new WorkforceError('not_found', 'This request is no longer waiting.', { details: { id } });
    if (answer === 'place' && !request.place) throw new WorkforceError('bad_request', 'This request names no place.');
    const s = this.services();
    if (answer === 'setting' || answer === 'place') {
      const patch = { security: opened(securityOf(s.settings.get()), request.capability, answer === 'place' ? request.place : undefined) } as Parameters<typeof s.settings.update>[0];
      actingAs({ kind: 'person', name: this.personName() }, patch, () => s.settings.update(patch)); // the change log names the person
    }
    const settled = store.settle(id, answer);
    if (!settled) return;
    // Only the still-waiting step can authorize a job. A late yes must not authorize a resumed run.
    if (answer === 'once' && settled.waited && request.job && request.runId) store.allowJob(request.runId, request.agentId, request.capability, request.job, request.scope?.id);
    if (answer === 'once' && !settled.waited && allowsLateGrant(request)) store.grant(request.agentId, request.fingerprint);
    if (answer !== 'decline' && request.capability === 'computer' && request.place?.kind === 'app') this.onceApps.set(request.place.value, s.clock.now());
    const lang = this.lang();
    if (request.todoId) closeApprovalTodo(s, request.todoId, answer, answerWords(request, answer, lang));
    if (answer === 'decline') this.blockedLine(request.chatId, request.agentId, request.sentence || request.summary, blockedWhy({ declined: this.personName() }, lang), request.agentName);
    if (!settled.waited) this.wake(request, answer);
  }

  /**
   * Looks at the held steps whenever the settings change (08.12.2026, task 3.4.14: after the person switched to Trust AI the
   * "Allow once" to-dos stayed under Needs you). One microtask later, so a change made by answer() ("Always: …") has settled
   * its own request first. Returns the function that stops it.
   */
  follow(): () => void {
    const s = this.services();
    if (!s.bus) return () => undefined;
    const offSettings = s.bus.on('settings.updated', () => queueMicrotask(() => {
      try { this.releaseOpened(); } catch (error) { s.log.warn('held security requests not looked at', { error: String(error) }); }
    }));
    const offRuns = s.bus.on('run.upserted', (run) => {
      if (!run?.id || !RUN_ENDED.has(run.status)) return;
      try { this.endAsks(this.approvals().endRun(run.id)); } catch (error) { s.log.warn('ended run\'s security requests not closed', { runId: run.id, error: String(error) }); }
    });
    return () => { offSettings(); offRuns(); };
  }

  reconcile(): number {
    const live = (runId: string | undefined): boolean => {
      if (!runId) return false;
      try { const status = this.services().runs?.get(runId)?.status; return status === 'running' || status === 'queued'; } catch { return false; }
    };
    const ended = this.approvals().drop((request) => !live(request.runId));
    this.endAsks(ended);
    return ended.length;
  }

  /** Requests whose job ended unanswered: their to-dos end quietly – nobody is woken, no "Blocked" line (the turn is over). */
  private endAsks(requests: readonly StoredRequest[]): void {
    if (!requests.length) return;
    const s = this.services();
    const label = askEndedWords(this.lang());
    for (const request of requests) if (request.todoId) closeApprovalTodo(s, request.todoId, 'ended', label);
    s.log.info('security requests ended with their job', { count: requests.length });
  }

  /**
   * Every held step the settings now open is allowed: its waiting call goes on, its to-do ends quietly ("Trust AI allows
   * it"), and an agent whose call had already given up is woken once per chat or task – with the steps it may have done by
   * now: the mode switch also writes the Manager a line, so an agent can retry on its own before this wake arrives. No
   * "once" grant is kept (the setting is the permission, a later Secure mode must ask again). A step that still asks, or is
   * closed, stays.
   */
  releaseOpened(): void {
    const store = this.approvals();
    const held = store.list();
    if (!held.length) return;
    const s = this.services();
    const settings = this.current();
    const places = this.places();
    const label = settings.mode === 'trust' ? 'Trust AI allows it' : 'Settings allow it now';
    const woken = new Map<string, StoredRequest[]>();
    for (const request of held) {
      // a request without its step is from before 0.3.42: it has given up long since and expires – never guessed here
      if (!request.step || decide(settings, places, { agentId: request.agentId, capability: request.capability, ...request.step }).verdict !== 'open') continue;
      const settled = store.settle(request.id, 'setting', 'opened'); // no click: a waiting call hears the settings did it
      if (!settled) continue;
      if (request.todoId) closeApprovalTodo(s, request.todoId, 'setting', label);
      if (settled.waited) continue; // a call is still waiting: it goes on by itself, nobody is woken
      const key = `${request.agentId}\u0000${request.chatId ?? ''}\u0000${request.taskId ?? ''}`;
      woken.set(key, [...(woken.get(key) ?? []), request]);
    }
    for (const requests of woken.values()) this.wakeAfterSettings(requests, label === 'Trust AI allows it');
  }

  openApps(): string[] {
    const now = this.services().clock.now();
    for (const [app, at] of this.onceApps) if (now - at > ONCE_APP_MS) this.onceApps.delete(app);
    return [...this.onceApps.keys()];
  }

  // ---------------------------------------------------------------- internals

  private open(req: GateRequest, capability: SecuritySwitch, bySecure: boolean, step: StoredRequest['step']): StoredRequest {
    const s = this.services();
    const isFolder = req.path ? folderExists(path.resolve(s.paths.workspace, req.path)) : false;
    const place = placeOf(capability, { path: req.path, app: req.app, site: req.site, isFolder }, s.paths.workspace);
    const where = this.whereFrom(req);
    const summary = req.summary.replace(/\s+/g, ' ').trim().slice(0, 300) || SECURITY_LABELS[capability];
    const request: StoredRequest = {
      id: newId('apr', s.clock.now()), agentId: req.agentId, agentName: s.org?.get(req.agentId)?.name ?? req.agentName?.slice(0, 80) ?? req.agentId, at: s.clock.now(),
      capability, summary,
      sentence: this.sentence(req, capability, this.lang(), isFolder, place),
      detail: this.redact(detailOf(req.ask, summary)),
      ...(place ? { place } : {}), ...(where.chatId ? { chatId: where.chatId } : {}), fingerprint: req.fingerprint, ...(where.taskId ? { taskId: where.taskId } : {}),
      ...(req.noLateGrant ? { noLateGrant: true } : {}), ...(bySecure ? { bySecure } : {}), ...(step ? { step } : {}), ...(req.runId ? { runId: req.runId } : {}), ...(req.job ? { job: req.job } : {}), ...(req.scope ? { scope: req.scope } : {}),
    };
    const store = this.approvals();
    for (const old of store.add(request)) if (old.todoId) closeApprovalTodo(s, old.todoId, 'decline', 'No longer waiting');
    try {
      const todoId = openApprovalTodo(s, request, bySecure, req.runId);
      if (todoId) store.setTodo(request.id, todoId);
    } catch (error) {
      s.log.warn('security request to-do not made', { id: request.id, error: String(error) });
    }
    s.log.info('security request', { id: request.id, agentId: request.agentId, capability });
    return request;
  }

  /** The language the person reads their asks in. */
  private lang(): PermissionLang { try { return permissionLang(this.services().settings.get().profile.language); } catch { return 'en'; } }

  /** The one sentence the person reads about a step (shared/text/permission-words.ts askStep). */
  private sentence(req: GateRequest, capability: SecuritySwitch, lang: PermissionLang, isFolder?: boolean, place?: ApprovalPlace): string {
    const folder = isFolder ?? (req.path ? folderExists(path.resolve(this.services().paths.workspace, req.path)) : false);
    const who = this.services().org?.get(req.agentId)?.name ?? req.agentName?.slice(0, 80) ?? req.agentId;
    return this.redact(plainSentence(askStep({ ...req, who }, capability, folder, place), lang));
  }

  /** Whether Secure mode itself holds this step: in Trust AI mode the same switches would let it through, or only ask where Secure refuses. */
  private bySecure(req: GateRequest, verdict: 'ask' | 'closed'): boolean {
    const trust = this.trustVerdict(req);
    return trust !== undefined && STRICT[trust] < STRICT[verdict];
  }

  /** While Secure mode is on: what Trust AI mode would say to this step (undefined in Trust AI mode). */
  private trustVerdict(req: Parameters<typeof decide>[2]): 'open' | 'ask' | 'closed' | undefined {
    const raw = securityOf(this.services().settings.get());
    return raw.mode === 'secure' ? decide(effective({ ...raw, mode: 'trust' }), this.places(), req).verdict : undefined;
  }

  /** The chat and task the step belongs to: given with the request, else its run's (an engine's own tool passes only the run). */
  private whereFrom(req: GateRequest): { chatId?: string; taskId?: string } {
    if (req.chatId || req.taskId || !req.runId) return { chatId: req.chatId, taskId: req.taskId };
    try {
      const run = this.services().runs?.get(req.runId);
      return run && run.agentId === req.agentId ? { chatId: run.conversationId, taskId: run.taskId } : {};
    } catch { return {}; }
  }

  /** A late answer: the agent hears it where it asked and does the same step again. */
  private wake(request: StoredRequest, answer: ApprovalAnswer): void {
    const s = this.services();
    const name = this.personName();
    const note = answer === 'decline'
      ? declinedText(request.summary, name)
      :`${name} answered my request "${request.summary}": ${answerWords(request, answer, this.lang())}. ${answer === 'once' && !allowsLateGrant(request)
        ? `The old Yes did not run or authorize the step. I ask again only if I still need it.`
        : `The same step goes through now${answer === 'once' ? ' – once' : ''}.`}`;
    try {
      s.wakes?.wake({
        agentId: request.agentId, reason: 'answer', note, coalesceKey: `security:${request.id}`,
        ...(request.chatId ? { conversationId: request.chatId } : {}), ...(request.taskId ? { taskId: request.taskId } : {}),
        ...(request.chatId || request.taskId ? {} : { origin: { source: 'security', label: 'Security request' } }),
      });
    } catch (error) {
      s.log.warn('security answer wake not queued', { id: request.id, error: String(error) });
    }
  }

  /** The agent hears that its held steps need no answer any more – and does only what is still open. */
  private wakeAfterSettings(requests: StoredRequest[], trust: boolean): void {
    const s = this.services();
    const first = requests[0];
    const steps = requests.slice(0, 5).map((request) => `"${request.summary}"`).join(', ') + (requests.length > 5 ? ` and ${requests.length - 5} more` : '');
    const them = requests.length === 1 ? 'it' : 'them';
    const note = `${this.personName()} changed the security settings: ${trust ? 'Trust AI mode' : 'the new setting'} now allows ${steps} – held until now for ${this.personName()}'s answer – so nothing asks any more. If I already did ${them} since, or ${them === 'it' ? 'it is' : 'they are'} no longer needed, I do not run ${them} again; otherwise I do ${them} now.`;
    try {
      s.wakes?.wake({
        agentId: first.agentId, reason: 'answer', note, coalesceKey: `security:${first.id}`,
        ...(first.chatId ? { conversationId: first.chatId } : {}), ...(first.taskId ? { taskId: first.taskId } : {}),
        ...(first.chatId || first.taskId ? {} : { origin: { source: 'security', label: 'Security request' } }),
      });
    } catch (error) {
      s.log.warn('security settings wake not queued', { id: first.id, error: String(error) });
    }
  }

  /**
   * A refused step as a quiet line in the chat it was asked from (Andrea Griffiths' test 25.11.2026: a declined command
   * must be seen as blocked, not hidden behind the agent's "done"): "Blocked: <agent> – “<sentence>” This did not run (<why>)." in the person's language. Nothing without a chat or a chat service; never throws.
   */
  private blockedLine(chatId: string | undefined, agentId: string, sentence: string, why: string, agentName?: string): void {
    if (!chatId) return;
    const s = this.services();
    try {
      const who = s.org?.get(agentId)?.name ?? agentName?.slice(0, 80) ?? agentId;
      const line = sentence.replace(/\s+/g, ' ').trim();
      const step = line.length > 360 ? `${line.slice(0, 359)}…` : line; // room for the app's sentence and the agent's purpose
      s.chats?.status(chatId, { type: 'note', text: blockedWords(who, step, why, this.lang()), details: { blocked: true, agentId } });
    } catch (error) {
      s.log.warn('blocked line not posted', { chatId, error: String(error) });
    }
  }

  private approvals(): Approvals {
    if (this.store) return this.store;
    const s = this.services();
    let kv: KvRepo | undefined;
    try { kv = s.db ? new KvRepo(s.db) : undefined; } catch { kv = undefined; }
    this.store = new Approvals({ kv, now: () => s.clock.now() });
    return this.store;
  }

  private places(): Places {
    const s = this.services();
    const executable = s.host?.app?.executable;
    return {
      data: s.paths.data, workspace: s.paths.workspace, resources: s.paths.resources, temp: tempFolders(s.paths.temp),
      ...(executable ? { ownApp: appName(path.basename(executable)) } : {}),
    };
  }

  /** This PC by its name (Umzug 21.11.2026: a forwarded call's refusal travels to another PC, where "this PC" would be wrong). */
  private pcName(): string {
    try { return this.services().devices?.self().name || 'this PC'; } catch { return 'this PC'; }
  }

  private personName(): string {
    try { return this.services().settings.get().profile.name?.trim() || 'the person'; } catch { return 'the person'; }
  }
}


/**
 * The first words of every refusal the model reads (Andrea Griffiths' test 25.11.2026: after a declined command the agent
 * still reported "done"): nothing of the step ran, whatever the engine's own wording around it says.
 */
export const BLOCKED = 'BLOCKED – not executed.';

/** A run in one of these states has ended: no call of it waits for an answer any more. */
const RUN_ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'interrupted', 'unknown']);

/** How strict a verdict is, to compare Secure mode with Trust AI (bySecure). */
const STRICT: Readonly<Record<'open' | 'ask' | 'closed', number>> = { open: 0, ask: 1, closed: 2 };

/**
 * A step Secure mode holds: the reason, and – unless the chat already says so – that the person hears it once (the chat is
 * the memory). 09.12.2026 (a tester's real Codex run: 0 of 4 held answers named Secure mode, and one translated the path
 * into an invented "Einstellungen › Sicherheit"): the answer says "Secure mode" in those words and the labels stay the app's
 * English ones, whatever language the answer is in. A refused step (`asked` false: nothing waits) comes with where to
 * switch; one whose request waits does not: the request card itself carries the reason and the way (tasks/approval-todo.ts
 * approvalNotes), and the answer tells the person to open that request (waitingText; 09.12.2026 a first-day user was sent to
 * Settings while the ask stood open).
 */
export function secureReasonText(capability: SecuritySwitch, name: string, asked = false): string {
  const trust = asked ? 'in Trust AI mode the team does this kind of step alone' : 'Trust AI mode does not close it';
  const rest = asked
    ? 'that Secure mode is why (the words "Secure mode", also when I write in another language)'
    : 'that Secure mode is why (the words "Secure mode"), with where to change it: Settings › Security (Trust AI, or this one switch). Those names stay in English, exactly as the app shows them, also when I write in another language';
  return `Why: Secure mode holds "${SECURITY_LABELS[capability]}" until ${name} allows it, not a limit of mine; ${trust}. Unless this chat already says so, my answer tells ${name} once, in plain words, ${rest}.`;
}

/** What `decide` needs of a gate request besides the switch (the request's own capability), kept with the held request. */
function stepOf(req: GateRequest): NonNullable<StoredRequest['step']> {
  return { ...(req.path ? { path: req.path } : {}), ...(req.app ? { app: req.app } : {}), ...(req.site ? { site: req.site } : {}), ...(req.web ? { web: req.web } : {}) };
}

/** What every refusal ends with: a step that did not run is never reported as done. */
export function neverReportDone(name: string): string {
  return `Nothing of this step happened. I must not report it, or the work that needed it, as done: my answer tells ${name} plainly that it was blocked and what is still missing because of it.`;
}

/** The person declined the step (at once or after the call gave up waiting). */
export function declinedText(summary: string, name: string): string {
  return `${BLOCKED} ${name} declined "${summary}". ${neverReportDone(name)} Then I go on with what is still open, without working around it.`;
}

/**
 * The call gave up waiting. The request stays only while this turn runs (an answer meanwhile wakes me and the step goes
 * through); when my turn ends it ends too (10.12.2026: old asks no longer wait under "Needs you" for a job that is over).
 */
function waitingText(request: StoredRequest, name: string, pc: string, lang: PermissionLang, secureReason?: string): string {
  return `${BLOCKED} ${secureReason ? `${secureReason} ` : ''}${SECURITY_LABELS[request.capability]} is closed on ${pc}, so the app asked ${name} for "${request.summary}". ${name} has not answered yet. The request stays in ${name}'s to-dos while I keep working in this turn – if they tap "${answerWords(request, 'once', lang)}" meanwhile, I'm woken and the same step goes through – and it ends with my turn. This step did not run and I never report it as done. I work on what is open; if my answer still needs this step, it says in one plain line what I could not do and that I do it when ${name} says yes (the app then asks once more).`;
}

function folderExists(target: string): boolean {
  try { return statSync(target).isDirectory(); } catch { return false; }
}

/** The service on the runtime's services (compose/services.ts). */
export function createSecurity(services: () => Services): Security {
  return new Security({ services });
}
