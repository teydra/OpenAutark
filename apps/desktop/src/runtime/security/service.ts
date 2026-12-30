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
// vault's known values, for the engines' one choke point, engines/registry.ts). Never: decides (policy.ts), maps tool calls (tool-gate.ts), lets an agent answer.
// 08.12.2026 (Stanislaus, task 3.4.14: "wenn sie nicht wirklich autark arbeitet, dass es eben daran liegt"): a step held
// because of Secure mode – Trust AI would let it through – says so: the "Blocked" line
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
// 22.12.2026 (3.1.44): a request for the person's click (`click`, person-click.ts: paid use switched on) asks in every mode;
// "once" does the thing itself, and nothing else but the thing being so – paid use on – releases it.

import { statSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { Allow, ApprovalAnswer, ApprovalPlace, JobScope, SecuritySettings, SecuritySwitch } from '../../shared/model/security-settings.ts';
import { LOCAL_SETTINGS_DIR } from '../../shared/model/settings-files.ts';
import { effective, enterMode, SECURITY_LABELS, securityChange, webDomainsOf } from '../../shared/model/security-settings.ts';
import { commandPrograms } from './command-programs.ts';
import { answerWords, ASK_ENDED, askStep, blockedWhy, blockedWords, detailOf, plainSentence } from '../../shared/text/permission-words.ts';
import type { ApprovalRequest } from '../../shared/api/methods-security-mode.ts';
import { securityOf } from '../../shared/model/system.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { newId } from '../../shared/ids.ts';
import { KvRepo } from '../store/kv.ts';
import { currentCaller } from '../rpc/caller.ts';
import { Approvals, GRANT_MS, WAIT_MS, type StoredRequest } from './approvals.ts';
import { closedText, decide, opened, ownFolders, placeOf, realPath, securityFolder, tempFolders, appName, type Places } from './policy.ts';
import type { FileScope, GateRequest, GateResult, SecurityService } from './gate-types.ts';
import { BLOCKED, declinedText, neverReportDone, secureAgainText, secureReasonText, heldEarlierText, waitedText, waitingText } from './gate-words.ts';
import { closeApprovalTodo, openApprovalTodo } from '../tasks/approval-todo.ts';
import { callChatOf } from '../agents/chat-line.ts';
import { goOn } from '../agents/team-rest.ts';
import { actingAs } from '../settings/security-log.ts';
import { refuseOnMemberPc } from './pc-security.ts';
import { allowPaidUse, checkClickAnswer, PAID_ON } from './person-click.ts';
import { isPersonClick } from './rpc-guard.ts';
import { paidAllowed } from '../accounts/paid-lock.ts';

export { WAIT_MS } from './approvals.ts';
export { BLOCKED, declinedText, neverReportDone, secureAgainText, secureReasonText } from './gate-words.ts';
export type { FileScope, GateRequest, GateResult, SecurityService } from './gate-types.ts';

/** An app answered "once" stays open to the helper's guard this long (the step it was for runs at once). */
export const ONCE_APP_MS = 2 * 60_000;

type Services = Pick<RuntimeServices, 'settings' | 'paths' | 'clock' | 'log'> & Partial<RuntimeServices>;

const allowsLateGrant = (step: Pick<GateRequest, 'job' | 'noLateGrant'>): boolean => !step.job && !step.noLateGrant;

export class Security implements SecurityService {
  private readonly services: () => Services;
  private readonly waitMs: number;
  private store?: Approvals;
  private readonly onceApps = new Map<string, number>();
  /** Per turn (run id): the chats (else task) where it already got the full Secure reason – later held steps there in that turn get the short reference. Cleared when the run ends; a step without a run always gets it in full; a new turn or another agent reads the chat ("Unless this chat already says so"). */
  private readonly toldSecure = new Map<string, Set<string>>();

  constructor(deps: { services: () => Services; waitMs?: number }) {
    this.services = deps.services;
    this.waitMs = deps.waitMs ?? WAIT_MS;
  }

  current(): SecuritySettings {
    return effective(securityOf(this.services().settings.get()));
  }

  check(req: Pick<GateRequest, 'agentId' | 'capability' | 'path' | 'app' | 'site' | 'web' | 'capture' | 'fingerprint'>): 'open' | 'ask' | 'closed' {
    return decide(this.current(), this.places(), req).verdict;
  }

  redact(text: string): string {
    try { return this.services().secrets?.redact(text) ?? text; } catch { return text; } // the vault not ready: the text goes as it is
  }

  async gate(req: GateRequest): Promise<GateResult> {
    const decision = decide(this.current(), this.places(), req);
    if (decision.verdict === 'open' && !req.click) return { ok: true };
    const name = this.personName();
    if (decision.verdict === 'closed') {
      const where = this.whereFrom(req);
      const secure = decision.why !== 'security' && this.bySecure(req, 'closed'); // Autark's own security setup: its text already says where it is changed
      this.blockedLine(where.chatId, req.agentId, this.sentence(req, decision.capability), blockedWhy({ closed: decision.capability, pc: this.pcName(), secure }), req.agentName);
      const reason = secure ? ` ${this.reasonFor(req, decision.capability, name)}` : '';
      return { ok: false, text: `${BLOCKED} ${closedText(decision.why ?? 'security', name, this.pcName())}${reason} ${neverReportDone(name)}` };
    }
    const store = this.approvals();
    if (req.job && store.jobAllowed(req.runId, req.agentId, decision.capability, req.job, req.scope?.id)) return { ok: true }; // allowed for this job already
    if (allowsLateGrant(req) && store.take(req.agentId, req.fingerprint)) return { ok: true, note: heldEarlierText(name) };
    // A private phone call's step is put to nobody: a request and its to-do are read company-wide (security.requests, tasks.list).
    if (req.runId && callChatOf(this.services(), req.agentId, req.runId)) return { ok: false, text: `${BLOCKED} This step needs ${name}'s permission, and a private phone call asks for none, so that nothing of it is written where others read. ${neverReportDone(name)}` };
    const secure = !req.click && this.bySecure(req, 'ask');
    const request = store.find(req.agentId, req.fingerprint, req.runId) ?? this.open(req, decision.capability, secure, stepOf(req));
    const answer = await store.wait(request.id, this.waitMs, req.signal);
    if (answer === 'decline') return { ok: false, text: declinedText(request.summary, name, secure ? this.reasonFor(req, decision.capability, name) : undefined) };
    if (answer === 'waiting') return { ok: false, text: waitingText(request, name, this.pcName(), secure ? this.reasonFor(req, decision.capability, name) : undefined) };
    if (answer === 'spent' && (req.click || (req.job && store.jobAllowed(req.runId, req.agentId, decision.capability, req.job, req.scope?.id)))) return { ok: true, held: true }; // a job's "once" is for every step of it; a click did the thing for both
    if (answer === 'spent') return { ok: false, text: `${name} allowed "${request.summary}" once, and that one time went to the same step running alongside this one; this call did not run.` };
    return { ok: true, held: true, note: answer === 'opened' ? waitedText(name, req.click ? 'paid use was switched on' : `${name}'s security settings allowed it`) : waitedText(name, `${name} clicked "${answerWords(request, answer)}"`) };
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
    return this.approvals().list().map(({ fingerprint: _f, taskId: _t, bySecure: _b, step, scope: _p, noLateGrant: _n, ...shown }) => ({
      ...shown,
      // a request kept from before it had them (the kv table survives an update)
      sentence: shown.sentence || plainSentence({ capability: shown.capability }), detail: shown.detail || shown.summary,
      ...(step && !shown.click && this.trustVerdict({ agentId: shown.agentId, capability: shown.capability, ...step }) === 'open' ? { trustOpens: true as const } : {}),
    }));
  }

  answer(id: string, answer: ApprovalAnswer): void {
    const caller = currentCaller()?.scope;
    if (caller && ((caller.kind === 'owner' && caller.agentId) || caller.kind === 'agent')) throw new WorkforceError('forbidden', 'A security request is answered by the person themselves.');
    const store = this.approvals();
    const request = store.get(id);
    if (!request) throw new WorkforceError('not_found', 'This request is no longer waiting.', { details: { id } });
    if (answer === 'place' && !request.place) throw new WorkforceError('bad_request', 'This request names no place.');
    if (request.click) checkClickAnswer(answer, caller, isPersonClick);
    const s = this.services();
    if (request.click && answer === 'once') allowPaidUse(s.settings); // the click is the change: the agent's call finds it done
    if (answer === 'setting' || answer === 'place') {
      const patch = { security: securityChange(opened(securityOf(s.settings.get()), request.capability, answer === 'place' ? request.place : undefined)) } as Parameters<typeof s.settings.update>[0];
      refuseOnMemberPc(s, patch); // 2.1.83: a member's PC answers once or no, its switches are a CEO's word
      actingAs({ kind: 'person', name: this.personName() }, patch, () => s.settings.update(patch)); // the change log names the person
    }
    const settled = store.settle(id, answer);
    if (!settled) return;
    // Only the still-waiting step can authorize a job. A late yes must not authorize a resumed run.
    if (answer === 'once' && settled.waited && request.job && request.runId) store.allowJob(request.runId, request.agentId, request.capability, request.job, request.scope?.id);
    if (answer === 'once' && !settled.waited && !request.click && allowsLateGrant(request)) store.grant(request.agentId, request.fingerprint);
    if (answer !== 'decline' && request.capability === 'computer' && request.place?.kind === 'app') this.onceApps.set(request.place.value, s.clock.now());
    if (request.todoId) closeApprovalTodo(s, request.todoId, answer, answerWords(request, answer));
    if (answer === 'decline') this.blockedLine(request.chatId, request.agentId, request.sentence || request.summary, blockedWhy({ declined: this.personName() }), request.agentName);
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
      this.toldSecure.delete(run.id);
      // 16.12.2026 (partly reverses 10.12.2026): a request a late yes can still use stays for the morning
      try { this.endAsks(this.approvals().endRun(run.id, allowsLateGrant)); } catch (error) { s.log.warn('ended run\'s security requests not closed', { runId: run.id, error: String(error) }); }
    });
    return () => { offSettings(); offRuns(); };
  }

  reconcile(): number {
    const live = (runId: string | undefined): boolean => {
      if (!runId) return false;
      try { const status = this.services().runs?.get(runId)?.status; return status === 'running' || status === 'queued'; } catch { return false; }
    };
    const now = this.services().clock.now();
    const ended = this.approvals().drop((request) => !live(request.runId) && (!allowsLateGrant(request) || now - request.at > GRANT_MS));
    this.endAsks(ended);
    // 21.12.2026 (review of 3.1.17): an update to an app whose Trust AI mode holds nothing finds the steps an older one held –
    // no settings change follows to release them, so the start does (Secure mode's start stays as it was)
    let released = 0;
    try { if (this.current().mode === 'trust') released = this.releaseOpened('start'); } catch (error) { this.services().log.warn('held security requests not released at the start', { error: String(error) }); }
    return ended.length + released;
  }

  /** Requests whose job ended unanswered: their to-dos end quietly – nobody is woken, no "Blocked" line (the turn is over). */
  private endAsks(requests: readonly StoredRequest[]): void {
    if (!requests.length) return;
    const s = this.services();
    const label = ASK_ENDED;
    for (const request of requests) if (request.todoId) closeApprovalTodo(s, request.todoId, 'ended', label);
    s.log.info('security requests ended with their job', { count: requests.length });
  }

  /**
   * Every held step the settings now open is allowed: its waiting call goes on, its to-do ends quietly ("Trust AI allows
   * it"), and an agent whose call had already given up is woken once per chat or task – with the steps it may have done by
   * now: the mode switch also writes the Manager a line, so an agent can retry on its own before this wake arrives. No
   * "once" grant is kept (the setting is the permission, a later Secure mode must ask again). A step that still asks, or is
   * closed, stays. `why` says what released them: a settings change, or the start in Trust AI mode (reconcile). Returns how
   * many it released.
   */
  releaseOpened(why: 'settings' | 'start' = 'settings'): number {
    const store = this.approvals();
    const held = store.list();
    if (!held.length) return 0;
    const s = this.services();
    const settings = this.current();
    const places = this.places();
    const trust = settings.mode === 'trust';
    const label = trust ? 'Trust AI allows it' : 'Settings allow it now';
    const woken = new Map<string, StoredRequest[]>();
    let released = 0;
    for (const request of held) {
      // a request without its step is from before 0.3.42 (or a confirm of 20.12.2026): Secure mode never guesses at it, it
      // expires; in Trust AI mode its switch alone decides – a feedback set to No still holds it
      // a request for the person's click: no mode and no switch answers it, only paid use being on
      if (request.click ? !paidAllowed(s.settings) : (!request.step && !trust) || decide(settings, places, { agentId: request.agentId, capability: request.capability, ...(request.step ?? {}) }).verdict !== 'open') continue;
      const settled = store.settle(request.id, 'setting', 'opened'); // no click: a waiting call hears the settings did it
      if (!settled) continue;
      released += 1;
      if (request.todoId) closeApprovalTodo(s, request.todoId, 'setting', request.click ? 'Paid use is on now' : label);
      if (settled.waited) continue; // a call is still waiting: it goes on by itself, nobody is woken
      if (!request.step) continue; // its call gave up long since: what it was is not known exactly, so nobody is sent to redo it
      const key = `${request.agentId}\u0000${request.chatId ?? ''}\u0000${request.taskId ?? ''}\u0000${request.click ?? ''}`;
      woken.set(key, [...(woken.get(key) ?? []), request]);
    }
    for (const requests of woken.values()) this.wakeAfterSettings(requests, trust, why);
    return released;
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
      id: newId('apr', s.clock.now()), agentId: req.agentId, agentName: this.agentName(req), at: s.clock.now(),
      capability, summary,
      sentence: this.sentence(req, capability, isFolder, place),
      detail: this.redact(detailOf(req.ask, summary)),
      ...(place ? { place } : {}), ...(where.chatId ? { chatId: where.chatId } : {}), fingerprint: req.fingerprint, ...(where.taskId ? { taskId: where.taskId } : {}),
      ...(req.noLateGrant ? { noLateGrant: true } : {}), ...(bySecure ? { bySecure } : {}), ...(step ? { step } : {}), ...(req.runId ? { runId: req.runId } : {}), ...(req.job ? { job: req.job } : {}), ...(req.scope ? { scope: req.scope } : {}), ...(req.click ? { click: req.click } : {}),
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

  /** The one sentence the person reads about a step (shared/text/permission-words.ts askStep). */
  private sentence(req: GateRequest, capability: SecuritySwitch, isFolder?: boolean, place?: ApprovalPlace): string {
    const folder = isFolder ?? (req.path ? folderExists(path.resolve(this.services().paths.workspace, req.path)) : false);
    const programs = capability === 'commands' ? commandPrograms(req.ask?.detail) : undefined;
    return this.redact(plainSentence({ ...askStep({ ...req, who: this.agentName(req) }, capability, folder, place), ...(programs ? { programs } : {}) }));
  }

  /** The Secure reason for the agent: in full (with where to change it) the first time in a chat in this turn, a short reference after;
   *  a step without a run has no turn to remember in, so it always gets it in full. */
  private reasonFor(req: Pick<GateRequest, 'agentId' | 'chatId' | 'taskId' | 'runId'>, capability: SecuritySwitch, name: string): string {
    const where = this.whereFrom(req);
    if (!req.runId) return secureReasonText(capability, name);
    const place = where.chatId ?? where.taskId ?? '';
    const told = this.toldSecure.get(req.runId) ?? new Set<string>();
    if (told.has(place)) return secureAgainText(capability);
    this.toldSecure.set(req.runId, told.add(place));
    return secureReasonText(capability, name);
  }

  /** Whether Secure mode itself holds this step: Trust AI mode would let it through (a feedback set to no stays closed there too). */
  private bySecure(req: GateRequest, verdict: 'ask' | 'closed'): boolean {
    const trust = this.trustVerdict(req);
    return trust !== undefined && STRICT[trust] < STRICT[verdict];
  }

  /** While Secure mode is on: what Trust AI mode would say to this step (undefined in Trust AI mode). */
  private trustVerdict(req: Parameters<typeof decide>[2]): 'open' | 'ask' | 'closed' | undefined {
    const raw = securityOf(this.services().settings.get());
    return raw.mode === 'secure' ? decide(effective(enterMode(raw, 'trust')), this.places(), req).verdict : undefined; // what the switch writes
  }

  /** The chat and task the step belongs to: given with the request, else its run's (an engine's own tool passes only the run). */
  private whereFrom(req: Pick<GateRequest, 'agentId' | 'chatId' | 'taskId' | 'runId'>): { chatId?: string; taskId?: string } {
    if (req.chatId || req.taskId || !req.runId) return { chatId: req.chatId, taskId: req.taskId };
    try {
      const run = this.services().runs?.get(req.runId);
      return run && run.agentId === req.agentId ? { chatId: run.conversationId, taskId: run.taskId } : {};
    } catch { return {}; }
  }

  /** A late answer: the agent hears it where it asked and does the same step again. */
  private wake(request: StoredRequest, answer: ApprovalAnswer): void {
    const name = this.personName();
    const note = answer === 'decline'
      ? declinedText(request.summary, name, request.bySecure ? this.reasonFor(request, request.capability, name) : undefined)
      :`${name} answered my request "${request.summary}": ${answerWords(request, answer)}. ${request.click ? `Paid use is on now. ${PAID_ON}` : answer === 'once' && !allowsLateGrant(request)
        ? `The old Yes did not run or authorize the step. I ask again only if I still need it.`
        : `The same step goes through now${answer === 'once' ? ' – once' : ''}.`}`;
    goOn(this.services(), [request.agentId]); // 3.1.65: the person's answer, like every other
    this.wakeWith(request, note);
  }

  /** Wakes the agent with `note` in the chat or task its request came from. */
  private wakeWith(request: StoredRequest, note: string): void {
    const s = this.services();
    try {
      s.wakes?.wake({
        agentId: request.agentId, reason: 'answer', note, coalesceKey: `security:${request.id}`,
        ...(request.chatId ? { conversationId: request.chatId } : {}), ...(request.taskId ? { taskId: request.taskId } : {}),
        ...(request.chatId || request.taskId ? {} : { origin: { source: 'security', label: 'Security request' } }),
      });
    } catch (error) {
      s.log.warn('security wake not queued', { id: request.id, error: String(error) });
    }
  }

  /** The agent hears that its held steps need no answer any more – and does only what is still open. */
  private wakeAfterSettings(requests: StoredRequest[], trust: boolean, why: 'settings' | 'start' = 'settings'): void {
    const steps = requests.slice(0, 5).map((request) => `"${request.summary}"`).join(', ') + (requests.length > 5 ? ` and ${requests.length - 5} more` : '');
    const them = requests.length === 1 ? 'it' : 'them';
    const name = this.personName();
    const head = why === 'start'
      ? `Autark started again, and Trust AI mode now allows ${steps} – held until now for ${name}'s answer – so nothing asks any more.`
      : `${name} changed the security settings: ${trust ? 'Trust AI mode' : 'the new setting'} now allows ${steps} – held until now for ${name}'s answer – so nothing asks any more.`;
    const note = requests[0]!.click ? `Paid use is on now, so ${steps} needs no answer any more. ${PAID_ON}` : `${head} If I already did ${them} since, or ${them === 'it' ? 'it is' : 'they are'} no longer needed, I do not run ${them} again; otherwise I do ${them} now.`;
    this.wakeWith(requests[0], note);
  }

  /**
   * A refused step as a quiet line in the chat it was asked from (Andrea Griffiths' test 25.11.2026: a declined command
   * must be seen as blocked, not hidden behind the agent's "done"): "Blocked: <agent> – “<sentence>” This did not run (<why>).". Nothing without a chat or a chat service; never throws.
   */
  private blockedLine(chatId: string | undefined, agentId: string, sentence: string, why: string, agentName?: string): void {
    if (!chatId) return;
    const s = this.services();
    try {
      const line = sentence.replace(/\s+/g, ' ').trim();
      const step = line.length > 360 ? `${line.slice(0, 359)}…` : line; // room for the app's sentence and the agent's purpose
      s.chats?.status(chatId, { type: 'note', text: blockedWords(this.agentName({ agentId, agentName }), step, why), details: { blocked: true, agentId } });
    } catch (error) {
      s.log.warn('blocked line not posted', { chatId, error: String(error) });
    }
  }

  private agentName(of: Pick<GateRequest, 'agentId' | 'agentName'>): string {
    return this.services().org?.get(of.agentId)?.name ?? of.agentName?.slice(0, 80) ?? of.agentId;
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
    const { executable, companies } = s.host?.app ?? {};
    return {
      data: s.paths.data, workspace: s.paths.workspace, resources: s.paths.resources, temp: tempFolders(s.paths.temp),
      ...(companies ? { shared: path.join(companies.dir, LOCAL_SETTINGS_DIR) } : {}),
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


/** A run in one of these states has ended: no call of it waits for an answer any more. */
const RUN_ENDED: ReadonlySet<string> = new Set(['done', 'failed', 'interrupted', 'unknown']);

/** How strict a verdict is, to compare Secure mode with Trust AI (bySecure). */
const STRICT: Readonly<Record<'open' | 'ask' | 'closed', number>> = { open: 0, ask: 1, closed: 2 };

/** What `decide` needs of a gate request besides the switch (the request's own capability), kept with the held request. */
function stepOf(req: GateRequest): NonNullable<StoredRequest['step']> {
  return { ...(req.path ? { path: req.path } : {}), ...(req.app ? { app: req.app } : {}), ...(req.site ? { site: req.site } : {}), ...(req.web ? { web: req.web } : {}), ...(req.capture ? { capture: true as const } : {}) };
}

function folderExists(target: string): boolean {
  try { return statSync(target).isDirectory(); } catch { return false; }
}

/** The service on the runtime's services (compose/services.ts). */
export function createSecurity(services: () => Services): Security {
  return new Security({ services });
}
