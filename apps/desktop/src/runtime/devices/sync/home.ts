// What a link between two PCs carries (owner 31.10. and 04.11.2026: the CEO's PCs share everything, an
// employee's PC sees its person's chats and tasks) and where an agent runs: on its home PC ("jeder hat halt was
// zu Hause"). An agent without a home (device_id NULL) lives on the PC that made it; a row leaving that PC carries
// its id (tables.ts), so the other PCs never run it too.
// Link kinds: 'ceo' – one of the CEO's own PCs (full sync both ways, turns follow the home); 'employee' – the other
// PC joined this one as an employee (it gets that person's chats and tasks; only the person's own lines and task
// changes come back, employee.ts); 'employer' – this PC joined the other one as an employee (it receives those and
// sends back only its person's own part). Konrad 24.11.2026 (ORENDA): a company agent runs on one PC at a time – one
// moved to an employee's PC linked here runs there and no longer here (before, both ran it: that PC stores its own id
// as NULL, "here"); one homed on a removed PC keeps its turns here; one homed on a PC this PC never linked runs on the
// CEO PC that knows it. An agent's schedule fires on one PC only (firesHere); the person's posts on every PC of theirs,
// each post with a fixed id (scheduleFiresHere).
// Umzug 21.11.2026, identity-sync P6c: the agent's lease is its row's device (where it runs; the time of that change is the
// unit's). homesOf – the PCs an agent is at home on (08.12.2026): the ones its row names, none named = all of the person's
// own PCs as the links say now. goesOn / standIn – which of them takes the lease once the holder is gone (isGone;
// takeover.ts acts on it) – never a communication-only device (identity-sync P9, devices/comm-only.ts: no
// agent runs there). No "settled" gate any more: the record entries are units that merge by id, so the work of two devices
// that both ran the agent meets at their next link-up (kinds/record.ts).
// Owns: these reads. Never: writes, dials or decides wakes (the dispatcher's gate, wakes.ts hands them over).

import type { RuntimeServices } from '../../contracts.ts';
import type { Device } from '../../../shared/model/devices.ts';
import type { Db } from '../../db/database.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import { UPDATE_GRACE_MS } from '../../../shared/model/launch.ts';
import { DevicesRepo, type DeviceRecord } from '../repo.ts';
import { fromEmployer } from './employee.ts';
import { commOnlyDevice } from '../comm-only.ts';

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

/** Whether `id` is one of the CEO's own PCs linked here (the one CEO check). */
export function isCeoPc(db: RuntimeServices['db'], id: string): boolean {
  return linkOf(new DevicesRepo(db).get(id))?.kind === 'ceo';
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

/** Umzug 21.11.2026: how long an agent's PC is out of reach here before another PC goes on with it (standIn). */
export const TAKEOVER_MS = 60_000;
/** Since when this runtime watches its links for a takeover (takeover.ts attach), by database. */
const watching = new WeakMap<object, number>();

/** The takeover watches from `at` on: a PC out of reach since before counts from then (a start before the links are up takes nobody). */
export function watchAwayFrom(db: RuntimeServices['db'], at: number): void {
  watching.set(db, at);
}

/** `homes`, each once, without the PCs this PC knows as removed or as no PC of mine (one it never linked stays: another of my PCs knows it). */
export function liveHomes(db: RuntimeServices['db'], homes: readonly string[]): string[] {
  const self = selfId(db);
  const repo = new DevicesRepo(db);
  return [...new Set(homes)].filter((id) => { const record = id === self ? undefined : repo.get(id); return !record || linkOf(record)?.kind === 'ceo'; });
}

/** The ids of the person's own PCs: this one and the 'ceo' links, none communication only (P9: no agent runs there). */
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

/**
 * Whether a PC of mine that is out of reach here counts as gone at `now` – the one rule for who goes on in its place: out
 * of reach for TAKEOVER_MS, from the later of its last-seen time and `since`, the start of the watch. One that said goodbye
 * for an update is not gone before UPDATE_GRACE_MS from that goodbye: an install takes longer than a minute, and its
 * agents go on there after it (agents/move.ts hands none over for an update).
 */
export function isGone(record: Pick<Device, 'lastSeenAt' | 'away'>, since: number, now: number): boolean {
  if (now - Math.max(record.lastSeenAt ?? 0, since) < TAKEOVER_MS) return false;
  return record.away?.reason !== 'update' || now - record.away.at >= UPDATE_GRACE_MS;
}

/** The PC that can go on with `agentId` in place of `from`, its holder: the online home with the smallest id, this PC included. */
export function nextHome(services: Pick<RuntimeServices, 'db' | 'org' | 'devices'>, agentId: string, from: string): string | undefined {
  const agent = services.org.get(agentId);
  if (!agent || agent.archivedAt) return undefined;
  const online = links(services.db).filter(({ record, link }) => link.kind === 'ceo' && services.devices.online(record.id)).map(({ record }) => record.id);
  const homes = homesOf(services.db, agent);
  return [selfId(services.db), ...online].filter((id) => id && id !== from && homes.includes(id) && !commOnlyDevice(services.db, id)).sort()[0];
}

/**
 * Who takes the lease of an agent whose holder is gone, as this PC sees it. `to`: that PC – the holder is one of my PCs
 * linked here and gone (isGone), and `to` is nextHome; `soon`: the holder is out of reach but not gone yet. Nothing of
 * these: it waits (none of its homes online, its PC there or unknown).
 */
export function goesOn(services: Pick<RuntimeServices, 'db' | 'org' | 'clock' | 'devices'>, agentId: string): { to?: string; soon?: boolean } {
  try {
    const since = watching.get(services.db);
    const home = since === undefined ? undefined : homeElsewhere(services, agentId);
    if (!home || !isCeoPc(services.db, home) || services.devices.online(home)) return {};
    const to = nextHome(services, agentId, home);
    if (!to) return {};
    const record = new DevicesRepo(services.db).get(home)!;
    if (!isGone(record, since!, services.clock.now())) return { soon: true };
    return { to };
  } catch {
    return {};
  }
}

/** The PC that goes on with an agent whose own PC is gone (goesOn), else undefined: it waits. */
export function standIn(services: Pick<RuntimeServices, 'db' | 'org' | 'clock' | 'devices'>, agentId: string): string | undefined {
  return goesOn(services, agentId).to;
}

/**
 * 24.11.2026 (0.3.20, no main PC): whether `record` – one of my PCs linked here – is out of the person's schedules and
 * rings: out of reach and gone (isGone, as for an agent's PC). Without that watch (takeover.ts attach: no links yet) or
 * without the online view, every PC counts, as before. An agent's work waits for a gone PC too (awaitedPc).
 */
function gone(services: Partial<Pick<RuntimeServices, 'db' | 'clock' | 'devices'>>, record: DeviceRecord): boolean {
  const since = services.db ? watching.get(services.db) : undefined;
  if (since === undefined || !services.clock || !services.devices || services.devices.online(record.id)) return false;
  return isGone(record, since, services.clock.now());
}

/**
 * The PC an agent's work would wait for (task router), else undefined: it runs on another PC that is gone, and the
 * takeover has nobody for it (goesOn: no `to`, not `soon`).
 */
export function awaitedPc(services: Parameters<typeof goesOn>[0], agentId: string): DeviceRecord | undefined {
  const home = homeElsewhere(services, agentId);
  const record = home ? new DevicesRepo(services.db).get(home) : undefined;
  if (!record || !gone(services, record)) return undefined;
  const { to, soon } = goesOn(services, agentId);
  return to || soon ? undefined : record;
}

/**
 * Whether this PC acts for `ownerId`: an agent's schedules where the agent runs – its lease (P6c: a home takes it once the
 * holder is gone for TAKEOVER_MS, takeover.ts, and the schedules follow) –, the person's to-do rings (tasks/watch.ts) on the
 * CEO PC with the smallest id among those that are not gone (24.11.2026: a fallback while the smaller PC is out, no fixed
 * main PC; the to-do's ledger.ringedAt in the synced record stamps the one that rang, so a PC coming back does not ring twice).
 */
export function firesHere(services: Pick<RuntimeServices, 'db' | 'org'> & Partial<Pick<RuntimeServices, 'clock' | 'devices'>>, ownerId: string): boolean {
  let agent = false;
  try { agent = Boolean(services.org.get(ownerId)); } catch { agent = false; }
  if (agent) return !homeElsewhere(services, ownerId); // P6c: where the lease is – a takeover moves it (takeover.ts)
  return firstOwnPc(services);
}

type PcDeps = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'clock' | 'devices'>>;

/** Whether this PC has the smallest id among the CEO's own PCs that are not gone. */
function firstOwnPc(services: PcDeps): boolean {
  const self = selfId(services.db);
  return links(services.db).every(({ record, link }) => link.kind !== 'ceo' || record.id > self || gone(services, record));
}

/**
 * Whether this PC does what the company needs done once: the watcher's rings and ownerless rows – the task router's
 * picks – and the company picture (router/digest.ts). One of the CEO's own PCs (firstOwnPc), never an employee's PC.
 */
export function companyHere(services: PcDeps): boolean {
  try { return !isSeat(services.db) && firstOwnPc(services); } catch { return true; } // the devices cannot be read: done here
}

/**
 * Whether this PC fires a schedule of `ownerId`: an agent's on the one PC firesHere names; the person's posts on every PC
 * that holds them – whichever is online sends, and a post's id comes from the schedule and its due time (schedules/fire.ts
 * postKey), so two PCs that both send write the same message: one row after the sync, no leader to pick.
 */
export function scheduleFiresHere(services: Parameters<typeof firesHere>[0], ownerId: string): boolean {
  return ownerId === HUMAN_ID || firesHere(services, ownerId);
}

/** A run of another of my PCs (kept from earlier releases, which copied runs): never this PC's own turn. */
export function copiedRun(db: Db, deviceId: string | null | undefined): boolean {
  return Boolean(deviceId) && deviceId !== selfId(db) && isCeoPc(db, deviceId!);
}
