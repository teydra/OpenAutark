// What a link between two PCs carries and where an agent runs. Link kinds: 'ceo' – one of the CEO's own PCs (full
// sync both ways, turns follow the home); 'employee' – the other PC joined this one as an employee (it gets that
// person's chats and tasks; only their own lines and task changes come back, employee.ts); 'employer' – this PC joined
// the other one as an employee. An agent runs on one PC at a time: the device its row names (none = the PC that made
// it); it moves only when moved (agents.update device). homesOf: the PCs it is at home on – the ones its row names,
// none named = all of the person's own PCs, never a communication-only device (comm-only.ts).
// Owns: these reads. Never: writes, dials or decides wakes (wakes.ts hands them over).

import type { RuntimeServices } from '../../contracts.ts';
import type { Device } from '../../../shared/model/devices.ts';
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

/**
 * Whether this PC acts for `ownerId`: an agent's watches where the agent runs – its lease (P6c; a move takes them along) –,
 * the person's on the company PC (companyPcId; the to-do's ledger.ringedAt in the synced record stamps the one that rang).
 */
export function firesHere(services: Pick<RuntimeServices, 'db' | 'org'> & Partial<Pick<RuntimeServices, 'settings'>>, ownerId: string): boolean {
  let agent = false;
  try { agent = Boolean(services.org.get(ownerId)); } catch { agent = false; }
  if (agent) return !homeElsewhere(services, ownerId); // P6c: where the lease is – only a move changes it
  return firstOwnPc(services);
}

type PcDeps = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'settings'>>;

/**
 * 18.12.2026 (owner: nothing takes over by itself – a notebook with a bad line must not take over from the server): the
 * id of the CEO's own PC that does the company's once-only work – the one preferences.companyPc names by its number (set by
 * settings.update on the person's word), else the one with the smallest number (id without numbers) among those agents may
 * work on. Never another PC because this one is out of reach: that work waits for it. null: the pin names no own PC known
 * here (a removed one, or its number has not arrived) – no PC takes over, the work waits until the pin is set anew or
 * cleared (settings.update preferences.companyPc). undefined: no own PC is known at all (a PC on its own).
 */
export function companyPcId(services: PcDeps): string | null | undefined {
  const self = new DevicesRepo(services.db).self();
  const own: DeviceRecord[] = [...(self ? [self] : []), ...links(services.db).filter(({ link }) => link.kind === 'ceo').map(({ record }) => record)];
  let pin: number | null | undefined;
  try { pin = services.settings?.get().preferences.companyPc; } catch { pin = undefined; }
  if (pin != null) return own.find((record) => record.n === pin)?.id ?? null;
  const rank = (record: DeviceRecord) => record.n ?? Number.MAX_SAFE_INTEGER;
  const open = own.filter((record) => !record.commOnly);
  return (open.length ? open : own).sort((x, y) => rank(x) - rank(y) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))[0]?.id;
}

/** Whether this PC is the company PC (companyPcId). */
function firstOwnPc(services: PcDeps): boolean {
  const id = companyPcId(services);
  return id === undefined || id === selfId(services.db);
}

/**
 * Whether this PC does what the company needs done once: the watcher's rings and ownerless rows – the task router's
 * picks – and the company picture (router/digest.ts). The company PC (companyPcId), never an employee's PC.
 */
export function companyHere(services: PcDeps): boolean {
  try { return !isSeat(services.db) && firstOwnPc(services); } catch { return true; } // the devices cannot be read: done here
}
