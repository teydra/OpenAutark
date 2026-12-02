// Every device that may accept shows the request (identity-sync §3.4 step 3, P5 30.11.2026; was remote/mirror.ts between
// the CEO's own PCs): the device holding pairing requests sends each online linked device the ones it may show (a Company
// ID join: every device of the company; a My ID join: that person's devices and every CEO's – company/rules.ts mayShow)
// whenever its list changes and once when such a link comes up; a receiver keeps each holder's last list until the next
// one, until that link goes, or until a request's time is up (the holder's remaining time, so the two clocks may differ).
// Accept or Decline on such a row is 'remote.decide' on the holder, which runs its own decide with the deciding device's
// key – the authority rule (requests.ts) applies there; the first answer wins, a later one hears that the request is no
// longer open, and the holder's next list removes the row everywhere. readDecide is the one check of decide params (also
// the RPC's, rpc/handlers/remote.ts).
// Owns: the shown rows, the two peer methods and readDecide. Never: decides a request itself, passes on rows it got (only
// this device's own), or sends a row to a device that may not show it.

import type { Device } from '../../shared/model/devices.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { RemoteIncoming } from '../../shared/model/remote.ts';
import { plainLabel } from '../../shared/text/device-label.ts';
import type { Bus } from '../bus.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import { bad, input, onlyKeys, optBool, optNum, optObj, optOneOf, optText, text } from '../rpc/params.ts';
import { DELIVERY_GRACE_MS, MAX_OPEN, REQUEST_TTL_MS, type Naming, type Timers } from './requests.ts';

export const REQUESTS_METHOD = 'remote.requests';
export const DECIDE_METHOD = 'remote.decide';
/** How long a decide on the holder may take (its own decide is instant; the rest is the link). */
export const DECIDE_MS = 15_000;
const SEND_MS = 10_000;
const MAX_ROWS = MAX_OPEN;
const EVERY: readonly ('ceo' | 'employee' | 'employer')[] = ['ceo', 'employee', 'employer'];
const REQUEST_ID = /^rr_[0-9a-f]{16}$/;

/** The answer to a request (remote.decide). */
export interface Decision extends Naming { id: string; accept: boolean }

/**
 * remote.decide's params, checked. `local`: the RPC – a person may be picked by their id here (`personId`, turned into
 * their user number before it travels); between devices only user numbers travel.
 */
export function readDecide(params: unknown, local = false): Decision & { personId?: string } {
  const o = input(params);
  onlyKeys(o, ['id', 'accept', 'name', 'user', 'newPerson', 'replace', ...(local ? ['personId'] : [])]);
  const id = text(o, 'id', { max: 40 });
  if (!REQUEST_ID.test(id)) bad('id', 'a request id');
  const accept = optBool(o, 'accept') ?? bad('accept', 'true or false');
  const name = optText(o, 'name', { max: 60, allowEmpty: true })?.trim();
  const user = optNum(o, 'user', { min: 1, max: 1e9 });
  const personId = local ? optText(o, 'personId', { max: 80 }) : undefined;
  const fresh = optObj(o, 'newPerson');
  if ([fresh, user, personId].filter((value) => value !== undefined).length > 1) bad('newPerson', 'one of user, personId or newPerson');
  const replace = optBool(o, 'replace') === true; // a phone's "Replace the old …" (main 9b75c069); never on by default
  const base = { id, accept, ...(name ? { name } : {}), ...(user !== undefined ? { user } : {}), ...(personId ? { personId } : {}), ...(replace ? { replace } : {}) };
  if (!fresh) return base;
  onlyKeys(fresh, ['name', 'title', 'managerId', 'role'], 'newPerson');
  const person = text(fresh, 'name', { max: 80 }).trim();
  const title = optText(fresh, 'title', { max: 80, allowEmpty: true })?.trim();
  const managerId = optText(fresh, 'managerId', { max: 80 });
  const role = optOneOf(fresh, 'role', ['member', 'ceo'] as const);
  return { ...base, newPerson: { name: person, ...(title ? { title } : {}), ...(managerId ? { managerId } : {}), ...(role ? { role } : {}) } };
}

export interface ShownMesh {
  register(method: string, handler: PeerHandler, kinds?: readonly ('ceo' | 'employee' | 'employer')[]): void;
  call(deviceId: string, method: string, params: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<unknown>;
  list(): Device[];
}

export interface ShownDeps {
  mesh: ShownMesh;
  bus: Pick<Bus, 'on'>;
  now(): number;
  timers: Timers;
  /** The requests this device holds itself. */
  own(): RemoteIncoming[];
  /** May the device with row id `deviceId` show this request (company/rules.ts mayShow)? */
  mayShow(deviceId: string, request: RemoteIncoming): boolean;
  /** This device's own decide, for a decision of the device `from` (its row id). */
  decide(decision: Decision, from: string): void;
  /** The shown rows changed: remote.updated. */
  changed(): void;
  log: { warn(message: string, data?: Record<string, unknown>): void };
}

const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** What travels: the public view of a request (never a key or session secret). */
function wire(request: RemoteIncoming): Record<string, unknown> {
  const { via: _via, ...view } = request;
  return view as unknown as Record<string, unknown>;
}

/** A received row, checked, its expiry moved onto this device's clock (`left`: the holder's time left, capped). */
function parseRow(value: unknown, at: number, now: number, via: RemoteIncoming['via']): RemoteIncoming | undefined {
  const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const { id, kind, deviceKind, deviceId, fingerprint, code, address, expiresAt } = row;
  if (typeof id !== 'string' || !REQUEST_ID.test(id) || (kind !== 'company' && kind !== 'personal')) return undefined;
  if (deviceKind !== 'pc' && deviceKind !== 'phone' && deviceKind !== 'web') return undefined;
  if (typeof deviceId !== 'string' || !/^[A-Za-z0-9_.:-]{1,80}$/.test(deviceId)) return undefined;
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint) || typeof code !== 'string' || !/^\d{4}$/.test(code)) return undefined;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return undefined;
  const left = Math.min(Math.max(expiresAt - at, 0), REQUEST_TTL_MS + DELIVERY_GRACE_MS);
  if (left <= 0) return undefined;
  const user = row.user as { n?: unknown; name?: unknown } | undefined;
  const owner = kind === 'personal' && user && Number.isSafeInteger(user.n) ? { user: { n: user.n as number, name: plainLabel(user.name, 80) || `Person ${user.n}` } } : {};
  const proposedName = kind === 'company' ? plainLabel(row.proposedName, 80) : '';
  return {
    id, kind, deviceKind, deviceId, name: plainLabel(row.name) || 'Device', fingerprint, code,
    ...(typeof address === 'string' && /^[0-9a-fA-F.:]{2,45}$/.test(address) ? { address } : {}),
    expiresAt: now + left, ...(via ? { via } : {}), ...(proposedName ? { proposedName } : {}), ...owner,
  };
}

export class ShownRequests {
  private readonly deps: ShownDeps;
  /** Each holder's last list (device id → its rows). */
  private readonly byHolder = new Map<string, RemoteIncoming[]>();
  /** The list last sent to each link (an unchanged list is not sent again). */
  private readonly sent = new Map<string, string>();
  private timer?: unknown;
  private readonly offs: Array<() => void>;

  constructor(deps: ShownDeps) {
    this.deps = deps;
    deps.mesh.register(REQUESTS_METHOD, async (params, from) => this.received(params, from), EVERY);
    deps.mesh.register(DECIDE_METHOD, async (params, from) => { deps.decide(readDecide(params), from); return { ok: true }; }, EVERY);
    this.offs = [deps.bus.on('device.upserted', (device) => this.linkChanged(device))];
  }

  /** The requests waiting on other devices (expired ones left out). */
  rows(): RemoteIncoming[] {
    const now = this.deps.now();
    return [...this.byHolder.values()].flat().filter((row) => row.expiresAt > now);
  }

  /** The device holding the shown request `id`, if it is one. */
  holderOf(id: string): string | undefined {
    const now = this.deps.now();
    for (const [holder, rows] of this.byHolder) if (rows.some((row) => row.id === id && row.expiresAt > now)) return holder;
    return undefined;
  }

  /** Accept or Decline of a shown row: the holder decides; the row leaves here at once (the holder's list confirms). */
  async decide(decision: Decision): Promise<void> {
    const holder = this.holderOf(decision.id);
    if (!holder) throw new WorkforceError('not_found', 'This request is no longer open: it was answered or has ended.');
    try {
      await this.deps.mesh.call(holder, DECIDE_METHOD, decision, undefined, DECIDE_MS);
    } catch (error) {
      if (!(error instanceof WorkforceError && error.code === 'not_found')) throw error;
      this.forget(holder, decision.id);
      throw error;
    }
    this.forget(holder, decision.id);
  }

  /** This device's own list changed: each online link gets the rows it may show (`only`: that link, just come up). */
  send(only?: string): void {
    let own: RemoteIncoming[];
    try { own = this.deps.own(); } catch { return; }
    for (const device of this.deps.mesh.list()) {
      if (device.self || device.kind !== 'pc' || device.status !== 'online' || (only && device.id !== only)) continue;
      const rows = own.filter((row) => this.deps.mayShow(device.id, row)).map(wire);
      const textNow = JSON.stringify(rows);
      if (!only && this.sent.get(device.id) === textNow) continue;
      this.sent.set(device.id, textNow);
      void this.deps.mesh.call(device.id, REQUESTS_METHOD, { at: this.deps.now(), requests: rows }, undefined, SEND_MS).catch((error: unknown) => {
        this.deps.log.warn('pairing requests not shown there', { deviceId: device.id, error: errorText(error) });
      });
    }
  }

  stop(): void {
    for (const off of this.offs) off();
    this.deps.timers.clear(this.timer);
    this.byHolder.clear();
  }

  private received(params: unknown, from: string): { ok: true } {
    const device = this.deps.mesh.list().find((entry) => entry.id === from);
    if (!device || device.status === 'revoked') return { ok: true };
    const body = (params ?? {}) as { at?: unknown; requests?: unknown };
    const now = this.deps.now();
    const at = typeof body.at === 'number' && Number.isFinite(body.at) ? body.at : now;
    const via = { deviceId: from, name: plainLabel(device.name) || 'Device' };
    const list = Array.isArray(body.requests) ? body.requests.slice(0, MAX_ROWS) : [];
    const rows = list.map((row) => parseRow(row, at, now, via)).filter((row): row is RemoteIncoming => Boolean(row));
    if (!rows.length && !this.byHolder.has(from)) return { ok: true };
    this.byHolder.set(from, rows);
    this.update();
    return { ok: true };
  }

  private linkChanged(device: Device): void {
    if (device.self) return;
    if (device.status === 'online') this.send(device.id);
    else { this.sent.delete(device.id); if (this.byHolder.delete(device.id)) this.update(); }
  }

  private forget(holder: string, id: string): void {
    const rows = this.byHolder.get(holder);
    if (!rows?.some((row) => row.id === id)) return;
    this.byHolder.set(holder, rows.filter((row) => row.id !== id));
    this.update();
  }

  /** Rows whose time is up go; remote.updated now, and once more when the next shown request's time is up. */
  private update(): void {
    this.deps.timers.clear(this.timer);
    this.timer = undefined;
    const now = this.deps.now();
    for (const [holder, rows] of [...this.byHolder]) {
      const open = rows.filter((row) => row.expiresAt > now);
      if (open.length) this.byHolder.set(holder, open);
      else this.byHolder.delete(holder);
    }
    const next = Math.min(...[...this.byHolder.values()].flat().map((row) => row.expiresAt));
    if (Number.isFinite(next)) this.timer = this.deps.timers.set(() => { this.timer = undefined; this.update(); }, next - now);
    try { this.deps.changed(); } catch (error) { this.deps.log.warn('remote state not sent', { error: errorText(error) }); }
  }
}
