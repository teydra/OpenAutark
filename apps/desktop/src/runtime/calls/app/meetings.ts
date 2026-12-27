// The calls a phone reports, as meetings: one meeting per incoming call of an app the person switched on, a status line per
// step, archived when the call ends. The caller's name is asked for only when it will be shown. What is open lives in the database, so a restart neither doubles a meeting nor leaves one
// open: a call whose end never comes is closed after 6 hours.
// Owns: the open calls (kv 'appcalls.open', one row per phone and key; no caller in it). Never: touches a call's sound.

import type { AppCallReport, AppCallResult, AppCallRule, AppCallSource } from '../../../shared/model/app-calls.ts';
import type { Timers } from '../../../shared/flow/timers.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { ownChats } from '../../chat/own-pair.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { realTimers } from '../../flow/timers.ts';
import { isCeo } from '../../people/access.ts';
import { KvRepo } from '../../store/kv.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { announceCall, withdrawCall } from './notice.ts';
import { sawApp } from './rules.ts';

export const APP_CALL_OPEN_MS = 6 * 60 * 60_000;
/** A call that ran out while the runtime was off is closed this long after the start, when chats and pushes stand. */
const START_GRACE_MS = 5_000;
const NS = 'appcalls.open';

const DIALERS = new Set(['com.android.dialer', 'com.google.android.dialer', 'com.samsung.android.dialer', 'com.android.server.telecom', 'com.android.incallui', 'com.samsung.android.incallui']);

function sourceKind(app: string): AppCallSource['kind'] {
  if (DIALERS.has(app)) return 'phone';
  if (app === 'com.whatsapp' || app === 'com.whatsapp.w4b') return 'whatsapp';
  return app === 'com.discord' ? 'discord' : 'other';
}

interface OpenCall { call: string; personId: string; meetingId: string; phone: string; state: 'ringing' | 'active'; startedAt: number }

export class AppCallMeetings {
  private timer: unknown;
  private readonly s: RuntimeServices;
  private readonly timers: Timers;

  constructor(s: RuntimeServices, timers: Timers) {
    this.s = s;
    this.timers = timers;
    this.arm(START_GRACE_MS);
  }

  report(personId: string, deviceId: string, report: AppCallReport): AppCallResult {
    this.expire();
    const kv = new KvRepo(this.s.db);
    const id = `${deviceId}/${report.key}`;
    let open = kv.get<OpenCall>(NS, id);
    if (open && open.personId !== personId) { // the phone changed hands
      this.close(id, open, 'Call ended.');
      open = undefined;
    }
    if (report.state === 'ended') {
      if (!open || open.call !== report.call) return { shown: false }; // the end of an earlier call closes nothing
      this.close(id, open, 'Call ended.');
      return { shown: true, meetingId: open.meetingId };
    }
    if (open && open.call !== report.call) {
      if (report.state === 'ringing') { // the next call under the same key: the one before is over
        this.close(id, open, 'Call ended.');
        open = undefined;
      } else { // the phone app started anew during this call
        open = { ...open, call: report.call };
        kv.set(NS, id, open, this.s.clock.now());
      }
    }
    if (open) {
      if (!this.standing(open.meetingId)) return { shown: false }; // the person removed it: never a second one
      if (report.state === 'active' && open.state === 'ringing') {
        kv.set(NS, id, { ...open, state: 'active' }, this.s.clock.now());
        this.line(open.meetingId, `Call answered on ${open.phone}.`);
      }
      return { shown: true, meetingId: open.meetingId };
    }
    const rule = sawApp(this.s, personId, report.app, report.label);
    if (rule.mode === 'off') return { shown: false };
    if (report.state !== 'ringing' && !report.incoming) return { shown: false }; // the person's own outgoing call
    if (!rule.title && report.caller === undefined) return { shown: false, wantsCaller: true };
    return { shown: true, meetingId: this.start(personId, deviceId, id, report, rule) };
  }

  /** The phone shows these calls now: the other open ones of that phone ended without a report. */
  here(deviceId: string, keys: readonly string[]): void {
    const shown = new Set(keys.map((key) => `${deviceId}/${key}`));
    for (const { key, value } of new KvRepo(this.s.db).list<OpenCall>(NS)) {
      if (key.startsWith(`${deviceId}/`) && !shown.has(key)) this.close(key, value, 'Call ended.');
    }
  }

  stop(): void {
    this.timers.clear(this.timer);
    this.timer = undefined;
  }

  private start(personId: string, deviceId: string, id: string, report: AppCallReport, rule: AppCallRule): string {
    const s = this.s;
    const fallback = /\bcall$/i.test(report.label) ? report.label : `${report.label} call`;
    const title = rule.title || report.caller?.trim() || fallback;
    const source: AppCallSource = { kind: sourceKind(report.app), label: report.label };
    const person = personId === HUMAN_ID ? undefined : personId;
    const own = ownChats(s);
    const ownOf = !own?.several ? undefined : !person ? own.me : isCeo(s.db, person) ? person : undefined;
    const base = { title, agentIds: [], createdBy: personId, ...(person ? { people: [person] } : {}) };
    const meeting = s.chats.create(rule.mode === 'company'
      ? { ...base, settings: { room: true, everyone: true, temporary: true, source } }
      : { ...base, humans: !person, settings: { meeting: 'restricted', temporary: true, source, ...(ownOf ? { ownOf } : {}) } });
    const phone = new DevicesRepo(s.db).get(deviceId)?.name || 'your phone';
    const ringing = report.state === 'ringing';
    const startedAt = s.clock.now();
    new KvRepo(s.db).set(NS, id, { call: report.call, personId, meetingId: meeting.id, phone, state: ringing ? 'ringing' : 'active', startedAt } satisfies OpenCall, startedAt);
    this.line(meeting.id, `${ringing ? 'Ringing' : 'Call in progress'} on ${phone}. The sound of this call stays on that phone.`);
    if (ringing) announceCall(s, personId, deviceId, { id: meeting.id, title, body: `${report.label}: incoming call on ${phone}. The sound stays on that phone.` });
    this.arm();
    return meeting.id;
  }

  private standing(meetingId: string): boolean {
    const chat = this.s.chats.get(meetingId);
    return chat !== undefined && !chat.archivedAt;
  }

  private line(meetingId: string, text: string): void {
    this.s.chats.status(meetingId, { type: 'note', text });
  }

  private close(id: string, open: OpenCall, text: string): void {
    withdrawCall(this.s, open.personId, open.meetingId);
    if (this.standing(open.meetingId)) {
      this.line(open.meetingId, text);
      this.s.chats.archive(open.meetingId);
    }
    new KvRepo(this.s.db).delete(NS, id); // last: a failed archive is tried again
  }

  private expire(): void {
    const before = this.s.clock.now() - APP_CALL_OPEN_MS;
    for (const { key, value } of new KvRepo(this.s.db).list<OpenCall>(NS)) {
      if (value.startedAt <= before) this.close(key, value, 'No end was reported, so this call was closed.');
    }
  }

  /** One timer, for the oldest open call. */
  private arm(atLeast = 0): void {
    this.stop();
    const started = new KvRepo(this.s.db).list<OpenCall>(NS).map(({ value }) => value.startedAt);
    if (!started.length) return;
    const due = Math.min(...started) + APP_CALL_OPEN_MS - this.s.clock.now();
    this.timer = this.timers.set(() => {
      let wait = 1_000;
      try {
        this.expire();
      } catch (error) {
        wait = 60_000;
        this.s.log.warn('open app calls not closed', { error: String(error) });
      }
      this.arm(wait);
    }, Math.max(due, atLeast));
  }
}

const running = new WeakMap<object, AppCallMeetings>();

export function appCallsOf(services: RuntimeServices, timers: Timers = realTimers): AppCallMeetings {
  let meetings = running.get(services);
  if (!meetings) running.set(services, meetings = new AppCallMeetings(services, timers));
  return meetings;
}

export function stopAppCalls(services: object): void {
  running.get(services)?.stop();
  running.delete(services);
}
