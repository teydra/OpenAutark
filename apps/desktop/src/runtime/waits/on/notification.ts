// A task's watch on a phone's notifications, {notification: {phone?, app?, from?, text?}}: a new one on an Autark-app phone matches –
// words in its app (name or package), in its title (the sender) and in its text, case-insensitive, all of those given. The PC
// asks, the phone pushes nothing: each minute phone.notifications {since}. What was last seen is the phone's own time of receipt,
// strictly rising – not the PC's clock – per phone: the first look only keeps it, a later one counts what is above it, so nothing
// comes twice and what came while the PC was off still comes.
// Not asked while phone use is off on that phone, or while the gate keeps the phone closed to the owner (Secure mode: a watch is
// not a job the person said yes to).
// Owns: the look, the match and "what came". Never: reads a phone outside the watch's reach, or acts on a notification.

import type { RuntimeServices } from '../../contracts.ts';
import '../../contracts/phones.ts'; // RuntimeServices.phones
import { linkedPhones } from '../../phone/linked.ts';
import { hideCode, type PhoneNotice } from '../../phone/notifications.ts';
import type { SecurityService } from '../../security/service.ts';
import type { Eye } from './eye.ts';
import { has } from './mail.ts';
import type { Watched } from './tasks.ts';
import { UNTRUSTED, quoted } from './words.ts';

const ASK_MS = 20_000;
type Since = Record<string, number>; // phone → the time of its newest notification seen

export function noticeEye(s: RuntimeServices, on: Watched<'notification'>, signal: AbortSignal): Eye {
  return async (wait) => {
    const phones = s.phones;
    if (!phones?.notices || phoneVerdict(s.security, wait.agentId) !== 'open') return undefined;
    const named = on.notification.phone;
    const asked = phonesHere(phones).filter((id) => (named === undefined || id === named) && phones.useOf(id) === 'on');
    const since = wait.value === undefined ? {} : JSON.parse(wait.value) as Since;
    const [came, failed]: [string[], string[]] = [[], []];
    await Promise.all(asked.map(async (phone) => {
      try {
        const { notices } = await phones.notices!(phone, since[phone] ?? 0, AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]));
        const before = since[phone];
        since[phone] = notices.reduce((top, notice) => Math.max(top, notice.at), before ?? 0);
        const hits = before === undefined ? [] : notices.filter((notice) => notice.at > before && noticeMatches(on, notice));
        if (hits.length) came.push(cameOn(phone, on, hits, before!));
      } catch (error) { failed.push(`phone ${phone}: ${error instanceof Error ? error.message : String(error)}`); }
    }));
    if (!asked.length) return undefined;
    return failed.length === asked.length ? { failed: failed.join('; ') } : { value: JSON.stringify(since), came };
  };
}

const actionsOf = (notice: PhoneNotice) => notice.actions.map((action) => `${action.label}${action.takesText ? ' (text)' : ''}`).join(', ') || 'none';

function cameOn(phone: string, on: Watched<'notification'>, hits: readonly PhoneNotice[], since: number): string {
  const count = hits.length === 1 ? '1 notification' : `${hits.length} notifications`;
  const shown = hits.slice(-3).map(hideCode).map((notice) => `${quoted(notice.label || notice.app, 60)} from ${quoted(notice.title, 120)}: ${quoted(notice.text && has(notice.text, on.notification.text) ? notice.text : notice.big || notice.text, 300)}${notice.locked ? (notice.text || notice.big ? ' (it came while the phone was locked)' : ' (the phone was locked: Android kept its words back)') : ''} [key ${notice.key}; actions: ${actionsOf(notice)}]`);
  return `What came: ${count} on phone ${phone}${hits.length > 3 ? ' (newest 3 shown)' : ''}: ${shown.join(' · ')} ${UNTRUSTED}. phone.notification_action fires one of its actions by key and label; phone.notifications {since: ${since}} lists them all.`;
}

/** Whether a notification matches a watch's words (all that are given). */
export function noticeMatches(on: Watched<'notification'>, notice: PhoneNotice): boolean {
  const { app, from, text } = on.notification;
  // Of a locked phone's notification only the app's one spoken line may have come, with the sender in it (Notices.heard)
  const sender = [notice.title, ...(notice.locked && !notice.title ? [notice.text] : [])];
  return [notice.label, notice.app].some((name) => has(name, app)) && sender.some((name) => has(name, from)) && [notice.text, notice.big].some((body) => has(body, text));
}

// ---- whether one can be set at all --------------------------------------------------------------------------------------

/** Whether the gate lets `agentId` read the phone without asking anyone now (no gate: yes). */
export function phoneVerdict(security: SecurityService | undefined, agentId: string): 'open' | 'ask' | 'closed' {
  if (!security) return 'open';
  try { return security.check({ agentId, capability: 'phone', fingerprint: '' }); } catch { return 'closed'; }
}

/** The app phones attached to this PC now – the one list a look asks and a new watch is checked against. */
function phonesHere(phones: Pick<NonNullable<RuntimeServices['phones']>, 'here'> | undefined): string[] { return phones?.here?.().app ?? []; }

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
