// The runtime side of the first-run layer (ui/onboarding/FirstRun.tsx). The layer shows while
// settings.onboarding.step is not 'done'; its cards make their own choices through the existing methods
// (accounts, settings). start() ends the layer: step 'done' and completed, the Manager's first chat
// (shared/text/manager-chat.ts; when there is none, the owner's default 1:1 with it, chat/direct.ts) and its two opening
// lines (brief.ts) in one transaction: F07 (owner 15.11.2026: "Standardprompt direkt gesendet … und dann direkt diese
// Antwort drauf") the start line as the person's own, delivered to nobody, then the Manager's first message as the
// Manager's own line right below it. B-090 (owner 13.11.2026: "ein gestellter erster Aufbau", "der User kann sich dann
// auch entscheiden, dass die KI nicht direkt anfängt"): the app writes both lines, so no model runs and no agent wakes
// at Start; the person's answer is an ordinary message and the Manager's first turn (one 'message' wake, the route of a
// person's request), which reads all three lines. reset() ("Set up team again", owner): not completed, step 'ai' – the
// layer returns until the next start(). The first start() of a company also makes the meeting it starts with (chat/company-room.ts).
// In a user's home (host/home-folder.ts) all of it is one transaction with the settings file saved last: what breaks off
// leaves the home as it was. Only the file can then be ahead of the rows ("done" saved, the rows taken back). That Start left
// a file with its number (start-attempt.ts), and resumeStart() makes the same company from it, at once or when the runtime
// starts next. "done" without that file is a company like any other, which gets no more than its Manager.
// The security mode (owner 19.11.2026) needs no line in the Manager's SYSTEM.md: the stable prompt carries it
// (security/agreements.ts), and the first setup question follows it (brief.ts).
// Owns: these state changes and posting those two lines. Never: writes as the person anything but
// the start line, writes as the Manager anything but its first message, wakes anyone, invents profile facts, changes
// accounts or a SYSTEM.md.

import { markNewCompany } from '../company/keys.ts';
import { leaveHome } from './user-home.ts';
import type { RuntimeServices } from '../contracts.ts';
import '../../shared/model/onboarding.ts'; // the first-run methods (module augmentation)
import { HUMAN_ID } from '../../shared/ids.ts';
import { managerAgent, managerFirstChat } from '../../shared/text/manager-chat.ts';
import { createCompanyRoom, hadCompanyRoom } from '../chat/company-room.ts';
import { findOrCreateDirect } from '../chat/direct.ts';
import { withoutOthers } from '../chat/own-pair.ts';
import { agentsCome, agentsFrom, foundedHere, startWithoutThem } from '../devices/agents-come.ts';
import { askedStart, isSetUp } from '../devices/first-run.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { userHomes } from '../../shared/model/my-id.ts';
import { securityOf } from '../../shared/model/system.ts';
import { setupBrief, setupLines } from './brief.ts';
import { forgetStart, keepStart, noteStart, startTakenBack } from './start-attempt.ts';

export interface OnboardingDeps {
  services: () => RuntimeServices;
}

export class Onboarding {
  private readonly deps: OnboardingDeps;

  constructor(deps: OnboardingDeps) {
    this.deps = deps;
  }

  /** "Set up team again": the first-run layer from its first card. */
  reset(): void {
    this.deps.services().settings.update({ onboarding: { completed: false, step: 'ai' } });
  }

  /**
   * The layer is through: onboarding done, the Manager's first chat and its two opening lines there – the start line as
   * the person's, the Manager's first message below it (once, also when asked twice: the chat ends with that message
   * already); nobody wakes. A Start that broke off before its end, or one pressed again after it (a phone's company ends its
   * first run by itself, remote/asked-company.ts), greets nobody a second time, also when the words or the last line are others.
   */
  start(): { conversationId: string } {
    const s = this.deps.services();
    const begin = (home: boolean) => {
      const { completed, step } = s.settings.get().onboarding;
      const { managerId, conversationId, guided } = firstChat(s, (completed && step === 'done') || !isSetUp(s));
      if (!isSetUp(s)) { // "Set up team again" changes neither the room nor the ID format
        createCompanyRoom(s);
        markNewCompany(s.db);
      }
      if (home) noteStart(s.db, s.host.app.dataDir, s.clock.now());
      // The greeting, not meeting creation, starts the question: a standalone phone already has its meeting
      // before its first Start. Never seed the shared user setting with a question in place of a real answer.
      s.settings.update({ onboarding: { completed: true, step: 'done', ...(guided && securityOf(s.settings.get()).mode === 'trust' ? { deviceSetup: true } : {}) } }, { whole: home }); // only the Trust AI greeting asks about the devices
      s.log.info('first run done', { managerId, conversationId });
      return { conversationId };
    };
    return leaveHome(s.db, (home) => (home ? s.db.tx(() => begin(home)) : begin(home)));
  }

  /** The PCs whose agents this one still waits for; none once an agent is here. */
  waiting(): { pcs: string[] } {
    const s = this.deps.services();
    return { pcs: s.org.list().length ? [] : agentsFrom(s.db) };
  }

  /** The person no longer waits for the other PCs' agents: this PC gets a Manager of its own, who greets like at a first start. Theirs came meanwhile: his chat opens. */
  startWithout(): { conversationId: string } {
    const s = this.deps.services();
    const { managerId, conversationId } = s.db.tx(() => {
      if (this.waiting().pcs.length) startWithoutThem(s.db, s.clock.now());
      return firstChat(s);
    });
    s.log.info('started without the agents of the other PCs', { managerId, conversationId });
    return { conversationId };
  }
}

/**
 * The settings file says "done" and the rows of that Start were taken back (start-attempt.ts): makes them now, all or none, and
 * says how it went; undefined: there was nothing to make. After 'failed' nothing else may make the Manager: with him alone the
 * greeting would never come. Only for a company this PC founded: another one's come from its PCs. A folder from before homes has its
 * Manager and his empty chat before any Start: there the first words and the meeting are missing. Where somebody has gone on
 * without them since, only the meeting still comes, and that Start is over.
 */
export function resumeStart(s: RuntimeServices): 'made' | 'failed' | undefined {
  if (!ownDone(s)) return undefined;
  const { dataDir } = s.host.app;
  const id = owed(s);
  if (id === undefined) {
    try {
      // Somebody wrote to the Manager of an older folder before its Start was made up for: too late for a greeting, but the meeting is still missing.
      if (startTakenBack(s.db, dataDir) !== undefined && foundedHere(s.db) && managerAgent(s.org.list()) && !hadCompanyRoom(s)) s.db.tx(() => createCompanyRoom(s));
    } catch (error) {
      s.log.warn('could not make the meeting of the first run', { error: String(error) });
      return undefined; // asked again at the next start
    }
    forgetStart(s.db, dataDir);
    return undefined;
  }
  try {
    const { managerId, conversationId } = s.db.tx(() => {
      const chat = firstChat(s);
      createCompanyRoom(s);
      markNewCompany(s.db);
      keepStart(s.db, id, s.clock.now());
      return chat;
    });
    forgetStart(s.db, dataDir);
    s.log.info('first run finished after it broke off', { managerId, conversationId });
    return 'made';
  } catch (error) {
    s.log.warn('could not finish the first run', { error: String(error) });
    return 'failed';
  }
}

/** A Start here is still to be made up for (resumeStart). */
export const startOwed = (s: RuntimeServices): boolean => ownDone(s) && owed(s) !== undefined;

const ownDone = (s: RuntimeServices): boolean =>
  userHomes.on && !s.host.noScreen && s.settings.get().onboarding.step === 'done' && askedStart(s) !== 'join';

function owed(s: RuntimeServices): string | undefined {
  const id = startTakenBack(s.db, s.host.app.dataDir);
  if (id === undefined || !foundedHere(s.db)) return undefined;
  return s.org.list({ includeArchived: true }).length && !(managerAgent(s.org.list()) && untouched(s)) ? undefined : id;
}

/** Nobody has written a word and there never was a meeting: no Start was ever kept. */
function untouched(s: RuntimeServices): boolean {
  return !hadCompanyRoom(s) && !s.db.get('SELECT 1 FROM messages LIMIT 1');
}

/** The Manager, his first chat and its two opening lines; what is there already stays as it is. `once`: any line of his there is that greeting. */
function firstChat(s: RuntimeServices, once = false): { managerId: string; conversationId: string; guided: boolean } {
  const manager = managerAgent(s.org.list()) ?? s.org.ensureSeed(); // none yet: made to connect, then set up as its own
  if (!manager) throw new WorkforceError('not_found', agentsCome(s.db) ? 'This device has joined a company. Its agents are on their way here.' : 'There is no Manager on the team.');
  const conversationId = managerFirstChat(withoutOthers(s, s.chats.list()), manager.id)?.id ?? findOrCreateDirect(s, HUMAN_ID, manager.id, { createdBy: HUMAN_ID });
  const { start, answer } = setupLines(s);
  const guided = Boolean(answer && setupBrief(s)); // the greeting asks about the devices, and the reply to it follows model-only instructions
  const last = s.chats.messages(conversationId, { limit: 1 }).at(-1);
  const greeted = (last?.authorId === manager.id && last.body === answer)
    || (once && s.db.get('SELECT 1 FROM messages WHERE conversation_id = ? AND author_id = ? LIMIT 1', [conversationId, manager.id]) !== undefined);
  if (answer && !greeted) {
    // The start note and greeting appear together or not at all.
    s.db.tx(() => {
      if (start) s.chats.send({ conversationId, body: start, authorId: HUMAN_ID, authorKind: 'human', deliver: false, meta: { via: 'start' } }); // a note in every view; the agent still reads it as the person's line
      s.chats.send({ conversationId, body: answer, authorId: manager.id, authorKind: 'agent', ...(guided ? { meta: { setupGreeting: true } } : {}) });
    });
  }
  return { managerId: manager.id, conversationId, guided };
}
