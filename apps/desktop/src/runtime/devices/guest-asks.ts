// A guest's request to join is told to everyone it concerns, on every PC and phone, and the first answer counts (30.12.2026).
// Concerned: the meeting's people who are in it; with nobody in it all of them and the person here, who has the link.
// A restricted meeting tells its members only.
// The PC with the link keeps the requests and sends each linked PC of those people its rows, as remote/shown.ts does;
// an answer comes back here and goes to the window that holds the guest's channel, which alone lets anybody in.
// Owns: the open requests, their notices, the first answer. Never: the ways (guest-doors.ts), who comes in (ui/meeting/guest-link.ts).

import '../contracts/numbers.ts'; // services.numbers (module augmentation)
import { b64url, random } from '../../shared/bytes.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { GuestAsk, GuestAsking } from '../../shared/model/guest-door.ts';
import { isRestricted } from '../../shared/model/meeting.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import { personsIn } from '../calendar/meetings.ts';
import { callRecordOf } from '../calls/call-row.ts';
import { isAmong, me, presentIn } from '../calls/start-notice.ts';
import { ringsOf } from '../calls/wiring.ts';
import { isCeo } from '../company/rules.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import { clearNotice } from '../pwa/read-clear.ts';
import type { ShownMesh } from '../remote/shown.ts';
import { tell } from '../tasks/tell.ts';
import { errorText } from './basics.ts';
import { EVERY_LINK } from './mesh-methods.ts';

const ASKS_METHOD = 'guests.asks';
const DECIDE_METHOD = 'guests.decide';
/** Whoever has the link chooses their name, so it rings only so often for one meeting. */
const MOST_RINGS = 10, RINGS_IN = 10 * 60_000;
const RING_ENDS = 60 * 60_000;
const MOST_ROWS = 64;
const GONE = 'Somebody already answered this request, or it has ended.';

export interface GuestAsksDeps {
  mesh: ShownMesh;
  /** Does the device with this row id belong to this PC's own person? */
  mine(deviceId: string): boolean;
  /** To the window that holds the meeting's guests. */
  answer(chat: string, guest: string, accept: boolean): void;
}

/** A request this PC holds. `guest`: the window's number for who asks; `persons`: who is told. */
interface Open { row: GuestAsk; guest: string; persons: readonly string[]; answered?: true }

export class GuestAsks {
  private readonly s: RuntimeServices;
  private readonly deps: GuestAsksDeps;
  private readonly open = new Map<string, Map<string, Open>>(); // by meeting, by guest
  private readonly shown = new Map<string, GuestAsk[]>(); // the rows of other PCs, by their device
  private readonly sent = new Map<string, string>(); // what each PC was last sent
  private readonly rang = new Set<string>();
  private readonly rings = new Map<string, number[]>();
  private told = '[]'; // this PC's own rows, as the windows last heard of them

  constructor(s: RuntimeServices, deps: GuestAsksDeps) {
    this.s = s;
    this.deps = deps;
    deps.mesh.register(ASKS_METHOD, async (params, from) => this.received(params, from), EVERY_LINK);
    deps.mesh.register(DECIDE_METHOD, async (params, from) => {
      const { id, accept } = params as { id?: unknown; accept?: unknown };
      await this.decide(String(id), accept === true, from);
      return { ok: true };
    }, EVERY_LINK);
    s.bus.on('device.upserted', (device) => {
      if (device.status === 'online') { this.publish(); return; }
      this.sent.delete(device.id);
      this.receive(device.id, []);
    });
  }

  /** The open requests shown on this PC: its own and those other PCs sent. */
  list(): GuestAsk[] {
    return [...this.own().map((one) => one.row), ...[...this.shown.values()].flat()];
  }

  /** What the meeting's window says: who asks there now, and whether it is in the call (`live`: a yes lets in at once). */
  set(chat: string, asking: readonly GuestAsking[], live: boolean): void {
    const was = this.open.get(chat) ?? new Map<string, Open>();
    const now = new Map<string, Open>();
    for (const { id: guest, name } of asking) {
      const one = was.get(guest) ?? this.begin(chat, guest, name, live);
      one.row = { ...one.row, live };
      now.set(guest, one);
    }
    for (const [guest, one] of was) if (!now.has(guest) && !one.answered) this.takeBack(one.row.id, one.persons);
    if (now.size) this.open.set(chat, now); else this.open.delete(chat);
    this.publish();
    for (const one of now.values()) if (!this.rang.has(one.row.id)) this.ringOwn(one);
  }

  /** The first answer counts; `from`: the linked PC it came from. */
  async decide(id: string, accept: boolean, from?: string): Promise<void> {
    if (from === undefined) {
      for (const [holder, rows] of this.shown) {
        if (!rows.some((row) => row.id === id)) continue;
        await this.deps.mesh.call(holder, DECIDE_METHOD, { id, accept }, undefined, 15_000);
        return;
      }
    }
    for (const [chat, guests] of this.open) {
      for (const one of guests.values()) {
        if (one.row.id !== id) continue;
        if (from !== undefined && !this.pcsOf(one.persons).includes(from)) throw new WorkforceError('forbidden', 'This request is not for you.');
        if (one.answered) throw new WorkforceError('conflict', GONE);
        one.answered = true;
        this.takeBack(id, one.persons);
        this.publish();
        this.deps.answer(chat, one.guest, accept);
        return;
      }
    }
    throw new WorkforceError('conflict', GONE);
  }

  private own(): Open[] {
    return [...this.open.values()].flatMap((guests) => [...guests.values()]).filter((one) => !one.answered);
  }

  private begin(chat: string, guest: string, name: string, live: boolean): Open {
    const meeting = this.s.chats.get(chat);
    const members = meeting ? personsIn(this.s.db, chat, meeting.settings) : [];
    const running = ringsOf(this.s)?.current(chat);
    const call = running?.state === 'running' ? callRecordOf(this.s, chat, running.callId) : undefined;
    const there = call ? members.filter((person) => isAmong(this.s, person, presentIn(call))) : [];
    const here = me(this.s);
    const all = meeting && isRestricted(meeting.settings) ? members : [...new Set([here, ...members])];
    // Others are in it but the PC with the link is not: only joining here lets the guest in, so its person hears too.
    const persons = !there.length ? all : !live && members.includes(here) ? [...new Set([...there, here])] : there;
    return { guest, persons, row: { id: `guest-${b64url(random(9))}`, chat, title: meeting?.title?.trim() || 'Meeting', name, live } };
  }

  /** The PCs of these people that are linked now. */
  private pcsOf(persons: readonly string[]): string[] {
    const numbers = this.s.numbers;
    const users = new Set(persons.map((person) => (person === me(this.s) ? numbers?.self()?.user : numbers?.userOf(person)?.n)));
    return this.deps.mesh.list()
      .filter((d) => !d.self && d.kind === 'pc' && d.status === 'online' && d.user !== undefined && users.has(d.user))
      .map((d) => d.id);
  }

  private publish(): void {
    const open = this.own();
    const byPc = new Map<string, GuestAsk[]>([...this.sent.keys()].map((pc) => [pc, []]));
    for (const one of open) for (const pc of this.pcsOf(one.persons)) byPc.set(pc, [...(byPc.get(pc) ?? []), one.row]);
    for (const [pc, rows] of byPc) {
      const text = JSON.stringify(rows);
      if (text === (this.sent.get(pc) ?? '[]')) continue;
      this.sent.set(pc, text);
      this.deps.mesh.call(pc, ASKS_METHOD, { rows }, undefined, 10_000).catch((error: unknown) => {
        this.sent.delete(pc);
        this.s.log.debug('guest request not sent', { error: errorText(error) });
      });
    }
    const mine = JSON.stringify(open.map((one) => one.row));
    if (mine === this.told) return;
    this.told = mine;
    this.s.bus.emit('guests.asks', {});
  }

  private received(params: unknown, from: string): { ok: true } {
    const rows = (params as { rows?: unknown }).rows;
    this.receive(from, (Array.isArray(rows) ? rows.slice(0, MOST_ROWS) : []).flatMap((row: Partial<GuestAsk> | null) => {
      const { id, chat, title, name, live } = row ?? {};
      if (typeof id !== 'string' || !/^guest-[\w-]{12}$/.test(id) || typeof chat !== 'string' || chat.length > 64) return [];
      return [{ id, chat, title: plainLabel(title, 80) || 'Meeting', name: plainLabel(name) || 'Somebody', live: live === true }];
    }));
    return { ok: true };
  }

  private receive(from: string, rows: GuestAsk[]): void {
    const was = this.shown.get(from) ?? [];
    if (!was.length && !rows.length) return;
    if (rows.length) this.shown.set(from, rows); else this.shown.delete(from);
    for (const row of was) if (!rows.some(({ id }) => id === row.id)) this.takeBack(row.id);
    // As a request to join rings (join-notices.ts): my own PC pushes to my phones itself where I am the CEO.
    const self = this.s.numbers?.self();
    const push = this.deps.mine(from) && self && isCeo(this.s.numbers?.user(self.user)) ? 'none' : 'own';
    for (const row of rows) if (!this.rang.has(row.id)) this.ring(row, push);
    this.s.bus.emit('guests.asks', {});
  }

  /** Here on this PC and its phones, and on the phones other people paired here. */
  private ringOwn(one: Open): void {
    const now = this.s.clock.now();
    const rings = (this.rings.get(one.row.chat) ?? []).filter((at) => at > now - RINGS_IN);
    this.rings.set(one.row.chat, rings);
    this.rang.add(one.row.id);
    if (rings.length >= MOST_RINGS) return;
    rings.push(now);
    const here = me(this.s);
    if (one.persons.includes(here)) this.ring(one.row, 'all');
    for (const person of one.persons) if (person !== here && isPersonId(person)) tell(this.s, person, notice(one.row), 'always');
  }

  private ring(row: GuestAsk, push: 'all' | 'own' | 'none'): void {
    this.rang.add(row.id);
    if (this.rang.size > 500) this.rang.delete(this.rang.values().next().value!);
    this.s.notifications.notify(notice(row), { now: true, push });
  }

  /** As a request to join is taken back (join-notices.ts): the Android app closes it by 'task:' and the id. */
  private takeBack(id: string, persons: readonly string[] = []): void {
    const tag = `task:${id}`;
    this.s.bus.emit('notify', { kind: 'info', title: '', body: '', toast: false, clear: true, taskId: id, tag });
    void this.s.host.unnotify?.(tag).catch(() => undefined);
    void clearNotice(this.s, tag).catch((error: unknown) => this.s.log.debug('guest notice not closed', { error: errorText(error) }));
    for (const person of persons) {
      if (person !== me(this.s) && isPersonId(person)) this.s.bus.emit('person.notice', { personId: person, kind: 'info', title: '', body: '', clear: tag });
    }
  }
}

/** With buttons only where a yes lets in at once; without, the tap opens the meeting. */
const notice = (row: GuestAsk): NotificationInput => ({
  kind: 'todo', tag: `task:${row.id}`, taskId: row.id, title: `${row.name} wants to join`, body: row.title, conversationId: row.chat,
  route: `#/meeting/${encodeURIComponent(row.chat)}`, closeAfterMs: RING_ENDS, ...(row.live ? { buttons: ['Let in', 'Not now'] } : {}),
});
