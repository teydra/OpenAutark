// 3.1.216 Messages, Watch source {notification: {phone?, app?, from?, text?}}: fires when a new notification on an Autark-app
// phone matches – words in its app (name or package), in its title (the sender) and in its text, case-insensitive, all of those
// given. The PC PULLS, no push: on the watch service's minute tick it asks each phone that has such a watch for phone.notifications
// {since} (one call per phone, however many watches), matches on the PC with the mail watch's own `has`, and wakes the owner with
// what came. No new phone→PC message and no filter state on the phone. What a watch last saw is the phone's own `at` (its receive
// time, strictly rising – not the PC's clock) in the kv table ('watch', 'notice:<id>:<phone>'): the first look only keeps the
// baseline, a later one fires only on `at` above it, so nothing fires twice and a change while the PC was off still fires.
// Skipped while phone use is off on that phone, or while the gate keeps the phone closed to the owner (Secure mode: a watch is
// not a job the person said yes to). The text of a message reaches the note quoted as untrusted data.
// Owns: the poll, the match and the note's "what came". Never: reads a phone outside a watch's reach, acts on a notification,
// or fires on a failed read.

import type { RuntimeServices } from '../contracts.ts';
import '../contracts/phones.ts'; // RuntimeServices.phones
import { linkedPhones } from '../phone/linked.ts';
import type { SecurityService } from '../security/service.ts';
import { KvRepo } from '../store/kv.ts';
import { hideCode, type PhoneNotice } from '../phone/notifications.ts';
import { UNTRUSTED, fireWatch, quoted, stillRuns, watchesHere, type WatchDeps, type WatchOf } from './fire.ts';
import { has } from './mail.ts';
import { WATCH_NS } from './page.ts';

/** Whether the gate lets `agentId` read the phone without asking anyone now (no gate: yes). */
export function phoneVerdict(security: SecurityService | undefined, agentId: string): 'open' | 'ask' | 'closed' {
  if (!security) return 'open';
  try { return security.check({ agentId, capability: 'phone', fingerprint: '' }); } catch { return 'closed'; }
}

/** The app phones attached to this PC now – the one list the pull asks and a new watch is checked against. */
export function phonesHere(phones: Pick<NonNullable<RuntimeServices['phones']>, 'here'> | undefined): string[] { return phones?.here?.().app ?? []; }

/**
 * Why a notification watch made on this PC could never fire – no app phone attached here, or `named` is not one of them – with
 * the phones attached here and those held by another PC, so the agent can choose; undefined when the watch can fire.
 */
export function noPhoneHere(named: string | undefined, services: Pick<RuntimeServices, 'db' | 'devices' | 'phones'>): string | undefined {
  const here = phonesHere(services.phones);
  if (named ? here.includes(named) : here.length) return undefined;
  const known = linkedPhones(services).filter((phone) => phone.via === 'app');
  const label = (id: string, name?: string) => (name && name !== id ? `${name} (${id})` : id);
  const attached = here.map((id) => label(id, known.find((phone) => phone.id === id)?.name));
  const away = known.filter((phone) => phone.pc);
  const held = named ? away.filter((phone) => phone.id === named || phone.name.toLowerCase() === named.toLowerCase()) : away;
  const rename = named ? known.find((phone) => phone.id !== named && phone.name.toLowerCase() === named.toLowerCase() && !phone.pc) : undefined;
  const lead = named
    ? `Phone "${named}" is not attached to this PC, and a notification watch reads only phones attached to the PC it is made on, so it would never fire.`
    : 'No phone with the Autark app is attached to this PC, and a notification watch reads only phones attached to the PC it is made on, so it would never fire.';
  const where = held.length ? ` ${held.map((phone) => `${label(phone.id, phone.name)} is attached to ${phone.pc}`).join('; ')}: make the watch from that PC.` : '';
  const ids = rename ? ` "phone" takes the phone's id: ${rename.id}.` : '';
  return `${lead}${attached.length ? ` Attached here: ${attached.join(', ')}.` : ''}${where}${ids}${!attached.length && !held.length ? ' No phone is linked to any PC right now; the person links one with the Autark app (knowledge.open devices/phone-app).' : ''}`;
}

/** Whether a notification matches a watch's words (all that are given). */
export function noticeMatches(watch: WatchOf<'notification'>, notice: PhoneNotice): boolean {
  const { app, from, text } = watch.on.notification;
  // Of a locked phone's notification only the app's one spoken line may have come, with the sender in it (Notices.heard)
  const sender = [notice.title, ...(notice.locked && !notice.title ? [notice.text] : [])];
  return [notice.label, notice.app].some((name) => has(name, app)) && sender.some((name) => has(name, from)) && [notice.text, notice.big].some((body) => has(body, text));
}

const actionsOf = (notice: PhoneNotice) => notice.actions.map((action) => `${action.label}${action.takesText ? ' (text)' : ''}`).join(', ') || 'none';

/** One look at `serial`'s buffered notifications for its watches: keeps what each saw, fires those with a new match. */
export function seeNotices(s: WatchDeps, serial: string, watches: Array<WatchOf<'notification'>>, notices: readonly PhoneNotice[]): void {
  const kv = new KvRepo(s.db);
  const newest = notices.reduce((top, notice) => Math.max(top, notice.at), 0);
  for (const watch of watches) if (stillRuns(s, watch)) s.db.tx(() => { // what it saw and the wake are kept together, or neither
    const key = `notice:${watch.key}:${serial}`;
    const old = kv.get<{ since: number }>(WATCH_NS, key)?.since;
    kv.set(WATCH_NS, key, { since: Math.max(old ?? 0, newest) }, s.clock.now());
    if (old === undefined) return; // the first look only keeps the baseline
    const hits = notices.filter((notice) => notice.at > old && noticeMatches(watch, notice));
    if (!hits.length) return;
    const count = hits.length === 1 ? '1 notification' : `${hits.length} notifications`;
    const shown = hits.slice(-3).map(hideCode).map((notice) => `${quoted(notice.label || notice.app, 60)} from ${quoted(notice.title, 120)}: ${quoted(notice.text && has(notice.text, watch.on.notification.text) ? notice.text : notice.big || notice.text, 300)}${notice.locked ? (notice.text || notice.big ? ' (it came while the phone was locked)' : ' (the phone was locked: Android kept its words back)') : ''} [key ${notice.key}; actions: ${actionsOf(notice)}]`);
    fireWatch(s, watch.id, `What came: ${count} on phone ${serial}${hits.length > 3 ? ' (newest 3 shown)' : ''}: ${shown.join(' · ')} ${UNTRUSTED}. phone.notification_action fires one of its actions by key and label; phone.notifications {since: ${old}} lists them all.`);
  });
}

/** The pull: each minute, every phone that has a notification watch is asked once. */
export class NoticeReader {
  private readonly s: WatchDeps;
  private busy = false;
  constructor(s: WatchDeps) { this.s = s; }

  async check(): Promise<void> {
    const phones = this.s.phones;
    if (!phones?.notices || this.busy) return;
    const watches = watchesHere(this.s, 'notification');
    if (!watches.length) return;
    this.busy = true; // one pull at a time: a slow phone is not asked again while it answers
    try {
      const here = phonesHere(phones);
      const byPhone = new Map<string, Array<WatchOf<'notification'>>>();
      for (const watch of watches) {
        if (phoneVerdict(this.s.security, watch.ownerId) !== 'open') continue;
        const named = watch.on.notification.phone;
        for (const serial of named ? here.filter((id) => id === named) : here) byPhone.set(serial, [...(byPhone.get(serial) ?? []), watch]);
      }
      await Promise.all([...byPhone].map(async ([serial, group]) => {
        if (phones.useOf(serial) !== 'on') return;
        const kv = new KvRepo(this.s.db);
        const since = Math.min(...group.map((watch) => kv.get<{ since: number }>(WATCH_NS, `notice:${watch.key}:${serial}`)?.since ?? 0));
        try { seeNotices(this.s, serial, group, (await phones.notices!(serial, since, AbortSignal.timeout(20_000))).notices); } catch (error) {
          this.s.log?.info('watch: notifications not read', { error: String(error).slice(0, 200) });
        }
      }));
    } finally { this.busy = false; }
    if (watchesHere(this.s, 'notification').some((now) => !watches.some((asked) => asked.key === now.key))) await this.check(); // made during this pull: its first look now
  }
}
