// One silent "Meeting started · Join" notice per call start, to the people in a meeting's own member list: never a ring,
// never to who started it or is in already, never for a room with everyone in it. This PC's own person: one of their PCs
// sends, by turn, marked on synced data. A linked person's PC shows it on the desktop only, like meeting
// reminders: their phone hears it from the company when it is signed in there. The other members of a company
// meeting: every company PC sends once to the phones it holds – a person's phone is paired with one PC only.
// Owns: that notice. Never: opens or joins anything – the tap goes to the meeting's screen, which checks access.

import type { Timers } from '../../shared/flow/timers.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { callDevices, callRecord, callState, isNobodysLeg, type CallRecord } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import { personsIn } from '../calendar/meetings.ts';
import { NoticedMarks } from '../calendar/noticed.ts';
import { ownChats } from '../chat/own-pair.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import { employeeMeetingTurn, TURN_MS } from '../devices/sync/home.ts';
import { fromCompany } from '../devices/sync/own-room.ts';
import { KvRepo } from '../store/kv.ts';
import { tell } from '../tasks/tell.ts';
import { callRecordOf, ownerPersonId } from './call-row.ts';

/** A call older than this when it is first heard of (after a sync or a start) is no news any more. */
const FRESH_MS = 5 * 60_000;
const SHOWN_MS = 10 * 60_000;
/** This PC told the other members of this call (kv, never synced). */
const TOLD = 'call.start.told';

/** The meeting's title and people; undefined for a chat this notice is not about. */
function invitedTo(s: RuntimeServices, id: string): { title: string; persons: string[] } | undefined {
  const chat = s.chats.get(id);
  if (!chat?.settings || chat.archivedAt !== undefined || !isMeeting(chat.settings) || chat.settings.everyone) return undefined;
  return { title: chat.title?.trim() || 'Meeting', persons: personsIn(s.db, id, chat.settings) };
}

/** This PC's person in member lists; on a linked PC 'human' is its own person. */
const me = (s: RuntimeServices): string => ownChats(s)?.me ?? HUMAN_ID;

/** Whether `person` is one of `present` (CallRecord.personId: the person on a PC, `user:<n>`). */
function isAmong(s: RuntimeServices, person: string, present: ReadonlySet<string>): boolean {
  // On a linked PC the company's numbers still call the first CEO "human": this PC's own person is told by its own id alone.
  if (person === me(s)) return present.has(ownerPersonId(s));
  const n = s.numbers?.userOf(person)?.n;
  return n !== undefined && present.has(`user:${n}`);
}

function noticeFor(conversationId: string, callId: string, title: string): NotificationInput {
  return { kind: 'todo', tag: `call-start:${callId}`, title: 'Meeting started · Join', body: title, conversationId,
    route: `#/meeting/${encodeURIComponent(conversationId)}`, silent: true, closeAfterMs: SHOWN_MS };
}

/** Who started the call or is in it. */
const presentIn = (call: CallRecord, starter = call.personId): Set<string> =>
  new Set([starter, ...callDevices(call).map((leg) => leg.personId)].filter((id): id is string => !!id));

/** A row can stand before anyone is in (a linked PC's Join reserves it on the company PC): that is no start yet. */
const begun = (call: CallRecord): boolean => callDevices(call).some((leg) => !isNobodysLeg(leg));

/** Watches call rows, this PC's and synced ones; returns the end of the watch. */
export function watchStarts(s: RuntimeServices, timers: Timers): () => void {
  const waits = new Map<string, unknown>(); // by call id: this PC's turn comes later
  const failed = (error: unknown): void => s.log.warn('meeting start notice failed', { error: String(error) });

  const tellOthers = (conversationId: string, call: CallRecord, meeting: { title: string; persons: string[] }): void => {
    const told = new KvRepo(s.db), present = presentIn(call);
    if (told.has(TOLD, call.id)) return;
    told.set(TOLD, call.id, true, s.clock.now());
    for (const person of meeting.persons) {
      if (person !== me(s) && isPersonId(person) && !isAmong(s, person, present)) tell(s, person, noticeFor(conversationId, call.id, meeting.title), 'always');
    }
  };

  const tellOwn = (conversationId: string, callId: string, key: string, starter: string | undefined, pcOnly: boolean): void => {
    const marks = new NoticedMarks(s.db), call = callRecordOf(s, conversationId, callId), now = s.clock.now();
    if (marks.has(key) || !call || callState(call, now) !== 'running') return;
    const meeting = invitedTo(s, conversationId);
    if (!meeting?.persons.includes(me(s)) || isAmong(s, me(s), presentIn(call, starter))) return;
    marks.markKey(key, now);
    s.notifications?.notify(noticeFor(conversationId, callId, meeting.title), pcOnly ? { pcOnly: true } : {});
  };

  const look = (message: Message): void => {
    try {
      const call = callRecord(message);
      if (!call || call.ring || !begun(call)) return; // a ring rings by itself
      const now = s.clock.now();
      if (Math.abs(now - call.startedAt) > FRESH_MS || callState(call, now) !== 'running') return;
      const meeting = invitedTo(s, message.conversationId);
      if (!meeting) return;
      const pcOnly = fromCompany(s.db, message.conversationId);
      if (!pcOnly) tellOthers(message.conversationId, call, meeting);
      const key = `call-start/${encodeURIComponent(call.id)}`;
      const marks = new NoticedMarks(s.db);
      if (!meeting.persons.includes(me(s)) || marks.has(key)) return;
      // In it or its starter: nothing to say, also once they left or while a turn waits.
      if (isAmong(s, me(s), presentIn(call))) { marks.markKey(key, now); return; }
      if (waits.has(call.id)) return;
      // Only this person's own PCs take turns: the mark does not reach anybody else's.
      const turn = employeeMeetingTurn(s, key);
      if (!turn) return;
      const run = (): void => {
        waits.delete(call.id);
        try { tellOwn(message.conversationId, call.id, key, call.personId, pcOnly); } catch (error) { failed(error); }
      };
      if (turn.ahead) waits.set(call.id, timers.set(run, turn.ahead * TURN_MS));
      else run();
    } catch (error) {
      failed(error);
    }
  };

  const created = s.bus.on('message.created', look), updated = s.bus.on('message.updated', look);
  return () => {
    created(); updated();
    for (const timer of waits.values()) timers.clear(timer);
    waits.clear();
  };
}
