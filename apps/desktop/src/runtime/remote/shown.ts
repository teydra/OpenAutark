// Every device that may accept shows the request (identity-sync §3.4 step 3, P5 30.11.2026; was remote/mirror.ts between
// the CEO's own PCs): the device holding pairing requests sends each online linked device the ones it may show (a Company
// ID join: every device of the company; a My ID join: only that person's devices – company/rules.ts mayShow)
// whenever its list changes and once when such a link comes up; a receiver keeps each holder's last list until the next
// one, until that link goes, or until a request's time is up (the holder's remaining time, so the two clocks may differ).
// Accept or Decline on such a row is 'remote.decide' on the holder, which runs its own decide with the deciding device's
// key – the authority rule (requests.ts) applies there; the first answer wins, a later one hears that the request is no
// longer open, and the holder's next list removes the row everywhere. The code typed here goes along; the holder compares it
// (typed-code.ts). A holder of an older version takes none (its row has no `types`): only Decline goes to it. An agent's Accept (devices.decide) says `byAgent`,
// and the holder takes it only in Trust AI mode (2.1.82); a decide without it is a person's, as from every older device.
// readDecide is the one check of decide params (also the RPC's, rpc/handlers/remote.ts, whose schema has no `byAgent`).
// Owns: the shown rows, the two peer methods and readDecide. Never: decides a request itself, passes on rows it got (only
// this device's own), or sends a row to a device that may not show it.

import type { Device } from '../../shared/model/devices.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { olderHolderText, type RemoteIncoming } from '../../shared/model/remote.ts';
import { plainLabel, shownLabel } from '../../shared/text/device-label.ts';
import type { Bus } from '../bus.ts';
import { EVERY_LINK, type LinkKind } from '../devices/mesh-methods.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import { bad, input, onlyKeys, optBool, optText, text } from '../rpc/params.ts';
import { DELIVERY_GRACE_MS, MAX_OPEN, REQUEST_TTL_MS, type Naming, type Timers } from './requests.ts';

export const REQUESTS_METHOD = 'remote.requests';
export const DECIDE_METHOD = 'remote.decide';
/** How long a decide on the holder may take (its own decide is instant; the rest is the link). */
export const DECIDE_MS = 15_000;
const SEND_MS = 10_000;
/** The rows of one device: its open places for this network and for the meeting server (a join code's request shows nowhere). */
const MAX_ROWS = 2 * MAX_OPEN;
/** RemoteIncoming.as: a user number and a name. */
const AS_CHARS = 200;
const REQUEST_ID = /^rr_[0-9a-f]{16}$/;

/** The answer to a request (remote.decide). */
export interface Decision extends Naming { id: string; accept: boolean }

/**
 * remote.decide's params, checked: accept or decline – the joining side names its person; `byAgent`: an agent's Accept
 * (2.1.82). `name` counts only where the joining device named nobody (typed-requests.ts). The other naming an older device still sends (user, personId, newPerson) is ignored.
 */
export function readDecide(params: unknown): Decision {
  const o = input(params);
  onlyKeys(o, ['id', 'accept', 'code', 'replace', 'as', 'byAgent', 'name', 'user', 'personId', 'newPerson']);
  const id = text(o, 'id', { max: 40 });
  if (!REQUEST_ID.test(id)) bad('id', 'a request id');
  const accept = optBool(o, 'accept') ?? bad('accept', 'true or false');
  const replace = optBool(o, 'replace') === true; // a phone's "Replace the old …" (main 9b75c069); never on by default
  const as = optText(o, 'as', { max: AS_CHARS, allowEmpty: true });
  const byAgent = optBool(o, 'byAgent') === true;
  const code = optText(o, 'code', { max: 20, allowEmpty: true });
  const name = optText(o, 'name', { max: 80, allowEmpty: true })?.trim();
  return { id, accept, ...(name ? { name } : {}), ...(code !== undefined ? { code } : {}), ...(replace ? { replace } : {}), ...(as !== undefined ? { as } : {}), ...(byAgent ? { byAgent } : {}) };
}

export interface ShownMesh {
  register(method: string, handler: PeerHandler, kinds?: readonly LinkKind[]): void;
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
  decide(decision: Decision, from: string): unknown;
  /** The shown rows changed: remote.updated. */
  changed(): void;
  log: { warn(message: string, data?: Record<string, unknown>): void };
}


const errorText = (error: unknown) => String((error as Error)?.message ?? error);

/** What travels: the public view of a request (never a key, a session secret or its code). `code` stays empty: an older device drops such a row, so it offers no Accept without the code. */
function wire(request: RemoteIncoming): Record<string, unknown> {
  const { via: _via, ...view } = request;
  return { ...view, code: '' };
}

/** A received row, checked, its expiry moved onto this device's clock (`left`: the holder's time left, capped). */
function parseRow(value: unknown, at: number, now: number, via: RemoteIncoming['via']): RemoteIncoming | undefined {
  const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const { id, kind, deviceKind, deviceId, fingerprint, address, expiresAt } = row;
  if (typeof id !== 'string' || !REQUEST_ID.test(id) || (kind !== 'company' && kind !== 'personal')) return undefined;
  if (deviceKind !== 'pc' && deviceKind !== 'phone' && deviceKind !== 'web') return undefined;
  if (typeof deviceId !== 'string' || !/^[A-Za-z0-9_.:-]{1,80}$/.test(deviceId)) return undefined;
  if (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint)) return undefined;
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return undefined;
  const left = Math.min(Math.max(expiresAt - at, 0), REQUEST_TTL_MS + DELIVERY_GRACE_MS);
  if (left <= 0) return undefined;
  const user = row.user as { n?: unknown; name?: unknown } | undefined;
  const owner = user && Number.isSafeInteger(user.n) ? { user: { n: user.n as number, name: plainLabel(user.name, 80) || `Person ${user.n}` } } : {};
  const proposedName = kind === 'company' ? shownLabel(row.proposedName, 80) : '';
  return {
    id, kind, deviceKind, deviceId, name: shownLabel(row.name) || 'Device', fingerprint,
    ...(row.types === true ? { types: true } : {}), ...(row.digits === 8 ? { digits: 8 } : {}), ...(row.left === 1 || row.left === 2 ? { left: row.left } : {}),
    ...(row.typed === 'accept' && typeof row.ask === 'string' && row.ask.length <= 100 ? { typed: 'accept' as const, ask: row.ask } : {}),
    ...(typeof address === 'string' && /^[0-9a-fA-F.:]{2,45}$/.test(address) ? { address } : {}),
    expiresAt: now + left, ...(via ? { via } : {}), ...(proposedName ? { proposedName } : {}),
    ...(typeof row.as === 'string' && row.as.length <= AS_CHARS ? { as: row.as } : {}), ...owner,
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
    deps.mesh.register(REQUESTS_METHOD, async (params, from) => this.received(params, from), EVERY_LINK);
    deps.mesh.register(DECIDE_METHOD, async (params, from) => {
      try { await deps.decide(readDecide(params), from); } catch (error) {
        if (error instanceof WorkforceError && error.code === 'conflict') this.send(from); // it answered an older row: the list as it is now, also when the last one got lost
        throw error;
      }
      return { ok: true };
    }, EVERY_LINK);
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
    const row = this.byHolder.get(holder)?.find((entry) => entry.id === decision.id);
    if (decision.accept && !row?.types && !row?.typed) throw new WorkforceError('conflict', olderHolderText(row?.via?.name ?? 'the PC it waits on'));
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
        if (this.sent.get(device.id) === textNow) this.sent.delete(device.id); // it may not have it: the next change sends it again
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
