// What a link between two PCs carries and where an agent runs. Link kinds: 'ceo' – a PC of a CEO of this company (full
// sync both ways, turns follow the home); 'employee' – the other PC joined this one as an employee (it gets that
// person's chats and tasks; only their own lines and task changes come back, employee.ts); 'employer' – this PC joined
// the other one as an employee. A company can have several CEOs, so a 'ceo' link has two questions: isCeoPc – a PC of a CEO
// of this company: the company's data, agents and turns –, and ownPc – this PC's own person's: files, commands, screen,
// browser, updates, security answers, a second PC of mine. pcPerson names the other CEO. An agent runs on one PC at a time: the device its row names (none = the PC that made
// it); it moves only when moved (agents.update device). homesOf: the PCs it is at home on – the ones its row names,
// none named = all of the person's own PCs, never a communication-only device (comm-only.ts). turnOf: when this PC does a
// piece of work any own PC may do.
// Owns: these reads. Never: writes, dials or decides wakes (wakes.ts hands them over).

import { createHash } from 'node:crypto';
import type { RuntimeServices } from '../../contracts.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { Device } from '../../../shared/model/devices.ts';
import { DevicesRepo, type DeviceRecord } from '../repo.ts';
import { fromEmployer } from './employee.ts';
import { commOnlyDevice } from '../comm-only.ts';
import { severalCeos } from '../../company/rules.ts';
import { userEntries } from '../../numbers/entries.ts';
import { deviceRow, selfNumbers, userByNumber } from '../../numbers/store.ts';

/** The linked device a chat line came from by the sync (tables.ts messages); a line written here has none. It travels beside the line, which never says it itself. */
export const syncedFrom = new WeakMap<Message, string>();

export type Link = { kind: 'ceo' } | { kind: 'employee'; personId: string } | { kind: 'employer' };

/**
 * What the link to `record` carries; undefined for this PC, a phone, a removed or half-paired PC, and another member's PC
 * (a colleague's – in the lists since they travel to every device of the company, never linked: company/rules.ts).
 */
export function linkOf(record: Device | undefined): Link | undefined {
  if (!record || record.kind !== 'pc' || record.self || record.revokedAt || record.status === 'revoked' || record.status === 'pairing' || record.joinedAs === 'colleague') return undefined;
  if (record.personId) return { kind: 'employee', personId: record.personId };
  return record.joinedAs === 'employee' ? { kind: 'employer' } : { kind: 'ceo' };
}

/**
 * Whether this PC is an employee's seat (the one seat check). `linked`: linked now to the PC of the company it joined as an
 * employee. `ever`: an employee's PC from before P5 – it keeps a link to its employer's PC (devices/repo.ts joinedAs
 * 'employee'), also while pairing or revoked.
 */
export function isSeat(db: RuntimeServices['db'], scope: 'linked' | 'ever' = 'linked'): boolean {
  if (scope === 'ever') return new DevicesRepo(db).list({ kinds: ['pc'] }).some((record) => !record.self && record.joinedAs === 'employee');
  return links(db).some(({ link }) => link.kind === 'employer');
}

/** Whether `id` is a PC of a CEO of this company, linked here: mine or another CEO's (the one CEO check). */
export function isCeoPc(db: RuntimeServices['db'], id: string): boolean {
  return linkOf(new DevicesRepo(db).get(id))?.kind === 'ceo';
}

/**
 * Whether device `id` belongs to this PC's own user – asked at every call, so a corrected row counts from the next one on.
 * With one CEO a row of a CEO's is theirs, as it stands; with several, one that does not say whose it is is nobody's.
 */
export function ownRow(db: RuntimeServices['db'], id: string): boolean {
  const self = selfNumbers(db)?.user;
  const user = deviceRow(db, 'id', id)?.user;
  return (self !== undefined && user === self) || !severalCeos({ users: () => userEntries(db, undefined, self) });
}

/** Whether `record` is another PC of this PC's own person, linked here (the one check for what only my own PCs may do). */
export function ownPc(db: RuntimeServices['db'], record: Device | undefined): record is Device {
  return linkOf(record)?.kind === 'ceo' && ownRow(db, record!.id);
}

/** ownPc of the device with this id. */
export function isOwnPc(db: RuntimeServices['db'], id: string): boolean {
  return ownPc(db, new DevicesRepo(db).get(id));
}

/** The other CEO whose PC `id` is: their record id; undefined for a PC of mine, a member's, and a row that says no user. */
export function pcPerson(db: RuntimeServices['db'], id: string): string | undefined {
  return !isCeoPc(db, id) || isOwnPc(db, id) ? undefined : rowPerson(db, id);
}

/** The record id of the person whose device `id` is, as its row says, linked here or not. */
export function rowPerson(db: RuntimeServices['db'], id: string): string | undefined {
  const user = deviceRow(db, 'id', id)?.user;
  return user === undefined ? undefined : userByNumber(db, user)?.ref;
}

/**
 * Konrad 24.11.2026: whether `id` is an employee's PC linked here – a company agent moved there runs there only; no wake
 * travels on that link and nothing the agent writes there comes back, so a wake for it here is void (wakes.ts handOver).
 */
export function onEmployeePc(db: RuntimeServices['db'], id: string): boolean {
  return linkOf(new DevicesRepo(db).get(id))?.kind === 'employee';
}

/** Every linked PC with what its link carries. */
export function links(db: RuntimeServices['db']): Array<{ record: DeviceRecord; link: Link }> {
  const out: Array<{ record: DeviceRecord; link: Link }> = [];
  for (const record of new DevicesRepo(db).list({ kinds: ['pc'] })) {
    const link = linkOf(record);
    if (link) out.push({ record, link });
  }
  return out;
}

/** This PC's device id (the devices row marked self). */
export function selfId(db: RuntimeServices['db']): string {
  return new DevicesRepo(db).self()?.id ?? '';
}

/**
 * The home of an agent whose turns do not run here, else undefined. They run here without a home, with this PC as
 * home, or with a home that is no PC linked here any more (a removed, half-paired PC). A home this PC never linked is
 * another CEO PC's link (its turns run there) – unless this PC has no CEO link at all. 21.11.2026: an agent of the
 * company this PC is an employee of (employee.ts fromEmployer) runs on the company's PCs – here only when the company
 * moved it here (its row names this PC). Konrad 24.11.2026: one homed on an employee's PC linked here runs there only.
 */
export function homeElsewhere(services: Pick<RuntimeServices, 'db' | 'org'>, agentId: string): string | undefined {
  let home: string | undefined;
  try { home = services.org.get(agentId)?.deviceId; } catch { return undefined; }
  if (!home) return undefined;
  if (fromEmployer(services.db, agentId)) return home; // 21.11.2026: my employer's agent runs on the company's PCs only
  const record = new DevicesRepo(services.db).get(home);
  if (record) { const kind = linkOf(record)?.kind; return kind === 'ceo' || kind === 'employee' ? home : undefined; } // 24.11.2026: never on both PCs
  return links(services.db).some(({ link }) => link.kind === 'ceo') ? home : undefined;
}

/**
 * Whether a wake from another PC (its `origin.source`) says that PC compared a prompt ('system-prompt:…') with its own
 * release: the agent's home PC keeps that itself and wakes nobody for it (context/prompt-updates.ts), so it is never news
 * there. (The 0.3.9 'standard' went with the version floor, identity-sync P2.)
 */
export const ownWake = (source: string | undefined): boolean => source?.startsWith('system-prompt') ?? false;

/** `homes`, each once, without the PCs this PC knows as removed or as no PC of mine (one it never linked stays: another of my PCs knows it). */
export function liveHomes(db: RuntimeServices['db'], homes: readonly string[]): string[] {
  const self = selfId(db);
  const repo = new DevicesRepo(db);
  return [...new Set(homes)].filter((id) => { const record = id === self ? undefined : repo.get(id); return !record || linkOf(record)?.kind === 'ceo'; });
}

/** The ids of the person's own PCs: this one and the 'ceo' links, none with agents off (no agent runs there). */
export function ownPcIds(db: RuntimeServices['db']): string[] {
  const own = links(db).filter(({ link }) => link.kind === 'ceo').map(({ record }) => record.id).sort();
  return [selfId(db), ...own].filter((id) => id && !commOnlyDevice(db, id));
}

/**
 * The PCs `agent` is at home on – what an agent's `homes` means. Its row names them, or none: all of the person's own PCs,
 * one linked later too. An agent of the company this PC is an employee of is not at home on the seat's own PCs.
 */
export function homesOf(db: RuntimeServices['db'], agent: { id: string; homes?: readonly string[] }): string[] {
  if (agent.homes?.length) return liveHomes(db, agent.homes);
  return fromEmployer(db, agent.id) ? [] : ownPcIds(db);
}

/** The PC an agent's work would wait for (task router), else undefined: it runs on another PC that is out of reach now. */
export function awaitedPc(services: Pick<RuntimeServices, 'db' | 'org' | 'devices'>, agentId: string): DeviceRecord | undefined {
  const home = homeElsewhere(services, agentId);
  const record = home ? new DevicesRepo(services.db).get(home) : undefined;
  return record && services.devices && !services.devices.online(record.id) ? record : undefined;
}

/** Whether the watches of agent `ownerId` run on this PC: where the agent runs – its lease (P6c; a move takes them along). */
export function firesHere(services: Pick<RuntimeServices, 'db' | 'org'>, ownerId: string): boolean {
  let agent = false;
  try { agent = Boolean(services.org.get(ownerId)); } catch { agent = false; }
  return agent && !homeElsewhere(services, ownerId); // only a move changes it
}

/** How long each PC before this one has for a piece of work before this one does it. */
export const TURN_MS = 2 * 60_000;

/** Whether another of the person's own PCs is linked here. */
export const hasOwnPcs = (db: RuntimeServices['db']): boolean => links(db).some(({ link }) => link.kind === 'ceo');

type TurnServices = Pick<RuntimeServices, 'db' | 'clock'> & Partial<Pick<RuntimeServices, 'devices'>>;
type Turn = { ahead: number; others: boolean };

/**
 * 18.12.2026 (CEO: no one PC does it, both do – the normal protocol). What the company needs done once – the person's rings
 * and appointments, a 'team' row nobody placed, the digest – any of the person's own PCs does; none is named or preferred.
 * The claim is the mark the work leaves on synced data: a to-do's ledger.ringedAt, an appointment's notice
 * (calendar/noticed.ts), a row's owner, the digest's time. Whoever finds it does nothing. So that two PCs do not start in the
 * same second, each piece (`key`) has its own order of the PCs that are on: `ahead` of them go first, TURN_MS each; a piece
 * whose mark is still missing then is this PC's. Over many pieces every PC is first equally often; one with agents off comes
 * after the others. `others`: another one is on at all.
 * On: linked now, or gone for less than TURN_MS (its mark may still be on its way). Two PCs that are on but cannot reach each
 * other look to each other like a PC that is off, so each does the work, and per kind that is the smaller harm:
 *  - a ring, an appointment: it may come twice (once per PC) – better than a reminder that never comes;
 *  - a 'team' row: placed twice only when the link broke between its making and its placing; the sync then keeps one owner;
 *  - the digest: a cheap model is paid twice; the newer file wins.
 * undefined: an employee's seat, which never does the company's work. The devices cannot be read: done here.
 */
export function turnOf(services: TurnServices, key: string): Turn | undefined {
  return orderedTurn(services, key, 'company');
}

/** A meeting sent to an employee: only their own desktops share its local notice mark, never the company. */
export function employeeMeetingTurn(services: TurnServices, key: string): Turn | undefined {
  return orderedTurn(services, key, 'employeeMeeting');
}

function orderedTurn(services: TurnServices, key: string, scope: 'company' | 'employeeMeeting'): Turn | undefined {
  try {
    if (scope === 'company' && isSeat(services.db)) return undefined;
    const self = new DevicesRepo(services.db).self();
    if (!self) return { ahead: 0, others: false };
    const now = services.clock.now();
    const on = links(services.db).filter(({ record, link }) => link.kind === 'ceo'
      && (scope === 'company' || ownPc(services.db, record))
      && (services.devices?.online(record.id) || now - (record.lastSeenAt ?? -Infinity) < TURN_MS)).map(({ record }) => record);
    const place = (record: DeviceRecord) => `${commOnlyDevice(services.db, record.id) ? 1 : 0}${createHash('sha256').update(`${key}\n${record.id}`).digest('hex')}`;
    const mine = place(self);
    return { ahead: on.filter((record) => place(record) < mine).length, others: on.length > 0 };
  } catch {
    return { ahead: 0, others: false };
  }
}

/** An agent row's Stop and what lifts it (agents/team-stop.ts) once two PCs' rows meet: the later time holds, whichever row is
 *  newer. `ahead`: this PC's are later. A PC before migration 162 sends neither: its row changes none and gets none back. */
export function stopTimes(came: Record<string, unknown>, local: Record<string, unknown> | undefined): { times: Record<string, number | null>; ahead: boolean } {
  const times = Object.fromEntries(['stopped_at', 'goes_on_at'].map((key) => [key, Math.max(Number(came[key] ?? 0), Number(local?.[key] ?? 0)) || null]));
  return { times, ahead: Object.keys(times).some((key) => Object.hasOwn(came, key) && Number(times[key] ?? 0) > Number(came[key] ?? 0)) };
}
