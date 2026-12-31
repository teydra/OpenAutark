// Phone/browser access: the runtime serves the same UI to phones/browsers (HTTP server owned elsewhere).
// Owns: pwa.* behaviour – state, enable, authenticate → scope, revoke, push subscriptions (bound to the caller) and
// pushConfig. B-075: the addresses put `tailscale serve`'s https address first (read at most every SERVE_CACHE_MS,
// urls.ts); phone access turned on without a choice while only the loopback answers takes the same network. There is no
// pairing link or code served here any more: a phone comes in through the one pairing flow (runtime/remote).
// B-078 (D5): no switch gates phones any more – a phone gets in exactly while its accepted device row exists (Remove ends
// it); pwa.bind says who reaches the PC's HTTP
// port (LAN/Tailscale browsers with a token of their own). identity-sync P8: a phone app holds no token – its link is the
// same link as a PC's (devices/phones), its scope comes from its row. pairPhone stores a phone accepted through the pairing
// flow (remote/accept.ts) – mine, or with a personId an employee's.
// B-087: a phone's subscription made at another of my PCs and held here through the sync (pwa/held.ts)
// counts as on here too – this PC pushes to it – so a phone app, which reaches whichever of my PCs is online, shows
// "on" at each of them and never re-subscribes under this PC's key (that would cut off the PC where it was made).
// A device token opens this PC as its own user only while the device is that user's (deps.mine, devices/phones/whose.ts);
// otherwise it is refused, not removed: the device keeps the company and goes to its own user's PC.
// Never: starts the HTTP server itself or exposes owner scope (an employee's phone never gets a device token).

import { VapidKeyUnavailable } from './vapid.ts';
import type { Bus } from '../bus.ts';
import type { Clock, Logger, SettingsService } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import type { Person } from '../../shared/model/people.ts';
import type { ClientScope } from '../../shared/api/protocol.ts';
import type { PushConfig, PwaState } from '../../shared/model/devices.ts';
import type { Settings } from '../../shared/model/system.ts';
import { DevicesRepo, publicDevice } from '../devices/repo.ts';
import { fingerprintOf, fromB64url } from '../devices/keys.ts';
import { heldSubs } from './held.ts';
import { deviceRow } from '../numbers/store.ts';
import { setRingToken } from './ring-tokens.ts';
import { oldTwins } from '../../shared/model/device-stale.ts';
import { PERSON_SUBSCRIPTIONS_PER_DEVICE, isPushServiceEndpoint, parseSubscription, type PushMessage, type PushService } from './push.ts';
import { PeopleRepo } from '../people/repo.ts';
import { TokenService } from './tokens.ts';
import { readServeStatus, reachableUrls, serveUrls, type InterfacesFn } from './urls.ts';

/** How long a read of `tailscale serve status` counts. */
export const SERVE_CACHE_MS = 30_000;

/** The address a phone should open: https first, then a LAN/tailnet IP – never this PC's loopback. */
export function phoneUrl(urls: readonly string[]): string | undefined {
  return urls.find((url) => url.startsWith('https://')) ?? urls.find((url) => !/^http:\/\/(localhost|127\.|\[::1\])/i.test(url));
}

/** The device a push subscription belongs to: a paired device's or a person's (never the owner's: no device). */
const callerDevice = (scope: ClientScope | undefined): string | undefined =>
  scope?.kind === 'device' || scope?.kind === 'person' ? scope.deviceId : undefined;

export interface PwaDeps {
  db: Db;
  clock: Clock;
  bus: Bus;
  log: Logger;
  settings: SettingsService;
  push: PushService;
  /** Port the runtime HTTP server listens on (127.0.0.1 or the configured bind). */
  port(): number;
  qr(text: string): Promise<string>;
  interfaces?: InterfacesFn;
  /** `tailscale serve status --json` (default: urls.ts readServeStatus; undefined = none). */
  serveStatus?: () => Promise<string | undefined>;
  /** Whether the device is this PC's own user's (devices/phones/whose.ts ownDevice; default: every accepted one). */
  mine?(deviceId: string): boolean;
}

export class PwaService {
  readonly tokens: TokenService;
  private readonly deps: PwaDeps;
  private readonly devices: DevicesRepo;
  private serve: { at: number; json?: string } = { at: -Infinity };
  private reading: Promise<void> | undefined;

  constructor(deps: PwaDeps) {
    this.deps = deps;
    this.tokens = new TokenService(deps.db, deps.clock);
    this.devices = new DevicesRepo(deps.db);
  }

  /**
   * The addresses with the last read of `tailscale serve` (people's addresses ask here without waiting); a read older
   * than SERVE_CACHE_MS starts a new one, so the next call has it. freshUrls waits for that read.
   */
  urls(): string[] {
    void this.readServe();
    const settings = this.deps.settings.get().pwa;
    const port = this.deps.port();
    return reachableUrls({ port, bind: settings.bind, interfaces: this.deps.interfaces, https: serveUrls(this.serve.json, port) });
  }

  async freshUrls(): Promise<string[]> {
    await this.readServe();
    return this.urls();
  }

  /** Reads `tailscale serve status` when the last read is older than SERVE_CACHE_MS (concurrent callers share one read). */
  private readServe(): Promise<void> {
    if (this.deps.clock.now() - this.serve.at < SERVE_CACHE_MS) return Promise.resolve();
    this.reading ??= (this.deps.serveStatus ?? readServeStatus)().catch(() => undefined)
      .then((json) => { this.serve = { at: this.deps.clock.now(), json }; })
      .finally(() => { this.reading = undefined; });
    return this.reading;
  }

  async state(): Promise<PwaState> {
    const urls = await this.freshUrls();
    const secure = urls[0]?.startsWith('https://') ?? false;
    const subscribed = this.deps.push.subscribedDevices();
    for (const sub of heldSubs(this.deps.db)) if (sub.deviceId) subscribed.add(sub.deviceId); // B-087: held from my other PCs
    const key = await this.vapidKey();
    // identity-sync P8: my phones and browsers are their device rows (one source; a phone holds no token any more)
    const mine = this.deps.db.all<{ id: string; name: string; paired_at: number | null; last_seen_at: number | null }>(
      `SELECT id, name, paired_at, last_seen_at FROM devices WHERE kind IN ('phone', 'browser') AND self = 0 AND revoked_at IS NULL AND status != 'revoked'
         AND json_extract(allow, '$.personId') IS NULL ORDER BY paired_at`);
    return {
      enabled: true, // D5: no switch; kept in the shape for 0.3.x readers
      urls,
      secure,
      devices: mine.map((row) => ({
        id: row.id, name: row.name || 'Phone', createdAt: Number(row.paired_at ?? 0), ...(row.last_seen_at !== null ? { lastSeenAt: Number(row.last_seen_at) } : {}),
        notifications: subscribed.has(row.id),
      })),
      pushReady: key.ready,
      vapidPublicKey: key.publicKey,
    };
  }

  /**
   * DEV5A: what the calling phone/browser needs to turn notifications on. `endpoint` (its current
   * PushManager subscription, when it has one) answers "is it stored here?" for exactly that
   * browser; without it a device asks whether the PC holds any subscription of its own. B-087: that endpoint held here
   * from another of my PCs for the same caller is on as well; the key stays this PC's own (a held one signs only there).
   */
  async pushConfig(scope: ClientScope | undefined, endpoint?: string): Promise<PushConfig> {
    const key = await this.vapidKey();
    const deviceId = callerDevice(scope);
    const held = Boolean(endpoint) && heldSubs(this.deps.db).some((sub) => sub.endpoint === endpoint && sub.deviceId === deviceId);
    return { pushReady: key.ready, vapidPublicKey: key.publicKey, subscribed: this.deps.push.isSubscribed(deviceId, endpoint) || held, reason: key.reason };
  }

  /** The VAPID key, or why push cannot work right now (the key unavailable). */
  private async vapidKey(): Promise<{ ready: boolean; publicKey?: string; reason?: string }> {
    try {
      return { ready: true, publicKey: await this.deps.push.publicKey() };
    } catch (error) {
      return { ready: false, reason: error instanceof VapidKeyUnavailable ? error.message : 'The PC could not prepare notifications.' };
    }
  }

  /**
   * pwa.enable (B-078, D5): only the bind moves. Access is the accepted device rows, so `enabled: false` turns nothing
   * off any more. Without a choice while only the loopback answers, the same network (as before).
   */
  async enable(input: { enabled: boolean; bind?: Settings['pwa']['bind'] }): Promise<PwaState> {
    const current = this.deps.settings.get().pwa;
    const unreachable = input.enabled && !input.bind && current.bind === 'localhost' && !phoneUrl(await this.freshUrls());
    this.deps.settings.update({ pwa: { bind: input.bind ?? (unreachable ? 'lan' : current.bind) } });
    return this.emit();
  }

  /**
   * A phone accepted here with a code: stored as a phone with its key (pinned at the meeting server). identity-sync P8: no
   * token – its link names it and its row (its user's number) gives the scope (devices/phones/scope.ts). F1: with
   * `personId` (an employee's phone, picked on Accept) its row carries the person; without one it is my own phone –
   * unless `user` (whose the Accept said it is) names another user: on a member's device a new member's phone carries no
   * person, its number goes to that user (devices/repo.ts upsert). An earlier pairing of the same key here ends, so one
   * phone never holds two accesses. `old`: the earlier rows it takes the place of – they still stand, and whoever accepted
   * it ends them for the whole company once the phone has its grant (remote/accept.ts, devices/removals.ts endEverywhere).
   * `after`: when this phone left or was taken out; its new pairing is dated later, also where this clock is behind.
   */
  pairPhone(input: { id: string; name: string; publicKey: string; personId?: string; user?: number; replace?: boolean; after?: number }): { deviceId: string; person?: string; old: string[] } {
    const key = fromB64url(input.publicKey);
    if (key.length !== 32) throw new WorkforceError('bad_request', 'Not a device key.');
    const fingerprint = fingerprintOf(key);
    const person = input.personId ? this.employee(input.personId) : undefined;
    const known = this.devices.get(input.id);
    if (known && !known.revokedAt && known.fingerprint !== fingerprint) throw new WorkforceError('conflict', 'Another device already uses this id.');
    const now = this.deps.clock.now();
    const name = input.name.slice(0, 60) || 'Phone';
    const id = input.id;
    const earlier = this.devices.byFingerprint(fingerprint);
    // "Replace the old …" ticked on Accept: the older rows of this phone (same name, same person, not in use) end – found
    // again here, not taken from the request, so a row that was used meanwhile stays
    const old = input.replace ? oldTwins(this.devices.list({ kinds: ['phone'] }), name, person?.id, now, id).map((row) => row.id).filter((row) => row !== earlier?.id) : [];
    const record = this.devices.upsert({
      id, name, kind: 'phone', role: 'client', fingerprint, publicKey: input.publicKey,
      addresses: [], caps: {}, status: 'online', self: false, pairedAt: Math.max(now, (input.after ?? 0) + 1), lastSeenAt: now, ...(person ? { personId: person.id } : {}),
      ...(input.user !== undefined ? { user: input.user } : {}),
    });
    // after the new row is stored: the key is in use by it, so nobody hears that this key left (devices/removals.ts)
    if (earlier && earlier.kind === 'phone' && earlier.id !== id) void this.revoke(earlier.id);
    if (person) { // as people/service.ts admit: the person is in now
      const people = new PeopleRepo(this.deps.db);
      people.save({ ...person, status: 'active', joinedAt: person.joinedAt ?? now, updatedAt: now });
      people.audit(person.id, now, HUMAN_ID, 'joined', { deviceId: id, device: name });
    }
    this.deps.bus.emit('device.upserted', publicDevice(record));
    void this.emit();
    return { deviceId: id, ...(person ? { person: person.name } : {}), old };
  }

  /** Rows a phone named `name` that pairs now could replace (any person; the Accept row shows those of the picked person). */
  twinsOf(name: string, now = this.deps.clock.now()): Array<{ id: string; name: string; lastSeenAt?: number; personId?: string }> {
    const rows = this.devices.list({ kinds: ['phone'] });
    return [undefined, ...new Set(rows.map((row) => row.personId))].filter((id, at, all) => all.indexOf(id) === at)
      .flatMap((personId) => oldTwins(rows, name, personId, now))
      .map((row) => ({ id: row.id, name: row.name, ...(row.lastSeenAt !== undefined ? { lastSeenAt: row.lastSeenAt } : {}), ...(row.personId ? { personId: row.personId } : {}) }));
  }

  /** The employee a phone is accepted for; undefined for me (the owner); refused when that person has no access. */
  private employee(personId: string): Person | undefined {
    if (personId === HUMAN_ID) return undefined;
    const person = new PeopleRepo(this.deps.db).get(personId);
    if (!person || person.status === 'revoked') throw new WorkforceError('forbidden', 'This person no longer has access.');
    return person.owner ? undefined : person;
  }

  /**
   * A removed phone/browser (its token or device revoked) – the transport closes with 4403 instead
   * of 4401, so the phone shows "This phone was removed".
   */
  revoked(token: string): boolean {
    if (this.tokens.isRevoked(token)) return true;
    const scope = this.tokens.authenticate(token);
    if (scope?.kind !== 'device') return false;
    return Boolean(this.devices.get(scope.deviceId)?.revokedAt);
  }

  /** P5: a QR image (data URL) of a text – the codes' pair links (remote.qr). */
  qr(text: string): Promise<string> { return this.deps.qr(text); }

  /** Transport hook: device token → scope (undefined = reject: unknown, removed or another user's); linked PCs use /peer. */
  authenticate(token: string): ClientScope | undefined {
    const scope = this.tokens.authenticate(token);
    if (scope?.kind === 'device') {
      const device = this.devices.get(scope.deviceId);
      if (!device || device.revokedAt || this.deps.mine?.(device.id) === false) return undefined;
      this.devices.patch(device.id, { lastSeenAt: this.deps.clock.now() });
    }
    return scope;
  }

  /** Ends a phone or browser here (`at`: devices/repo.ts end); that it left reaches the other PCs by the sync (devices/removals.ts). */
  async revoke(deviceId: string, beforeDisconnect?: () => void, at?: number): Promise<void> {
    this.tokens.revokeDevice(deviceId);
    this.deps.push.removeDevice(deviceId);
    const record = this.devices.end(deviceId, at, this.deps.clock.now());
    // its token from Apple goes too, on every PC of the CEO users; a phone paired again under its key keeps it
    if (record?.publicKey && deviceRow(this.deps.db, 'public_key', record.publicKey)?.removedAt !== undefined) setRingToken(this.deps, record.publicKey, undefined);
    // The token is dead. Queue a self-Forget reply before notifying the listeners that close its socket.
    // No yield between the reply and the revocation event: the socket cannot dispatch another request.
    try { beforeDisconnect?.(); } finally {
      if (record) this.deps.bus.emit('device.upserted', publicDevice(record));
    }
    await this.emit();
  }

  pushSubscribe(subscription: unknown, scope?: ClientScope): void {
    if (scope?.kind === 'person') { // a person's device: only a browser vendor's push service, a few per device
      if (!isPushServiceEndpoint(parseSubscription(subscription).endpoint)) throw new WorkforceError('bad_request', 'Notifications need the browser\'s own push service.');
      this.deps.push.subscribeKeeping(subscription, scope.deviceId, PERSON_SUBSCRIPTIONS_PER_DEVICE);
    } else {
      this.deps.push.subscribe(subscription, callerDevice(scope));
    }
    void this.emit(); // the owner sees "Notifications on" for that phone
  }

  /** Removes only the caller's own subscription(s); returns how many were removed. */
  pushUnsubscribe(scope: ClientScope | undefined, endpoint?: string): number {
    const removed = this.deps.push.unsubscribe(callerDevice(scope), endpoint);
    if (removed) void this.emit();
    return removed;
  }

  /** Notification channel for the NotificationService (it filters kinds and quiet hours; `silent`: its Sound off). */
  async pushNotify(message: PushMessage & { silent?: boolean }): Promise<number> {
    return this.deps.push.send(message, { silent: message.silent === true });
  }

  private async emit(): Promise<PwaState> {
    const state = await this.state();
    this.deps.bus.emit('pwa.updated', state);
    return state;
  }
}
