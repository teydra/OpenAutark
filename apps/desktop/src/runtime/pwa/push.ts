// Web Push sender: stores browser subscriptions (`push_subscriptions`) and delivers small
// encrypted notifications through the browser vendor's push service (no own cloud).
// It is one channel of the NotificationService (the notification module decides *when*).
// Who receives a message is decided per subscription at send time: the owner's (no device id) and
// every paired phone/browser of this PC's own user (deps.mine, devices/phones/whose.ts) with a live device token get
// everything (one tier); a subscription whose device has no active token gets nothing.
// F-52: a person's device (person token) never gets the owner's messages; sendToPerson reaches only
// that person's live devices (pwa/person-push.ts decides when). A person's subscription must point at a
// browser vendor's push service (isPushServiceEndpoint – never a LAN or other host) and a device keeps
// at most PERSON_SUBSCRIPTIONS_PER_DEVICE of them (subscribeKeeping replaces the oldest).
// The id travels in the payload; ui/pwa/sw.ts deduplicates within one origin, not between subscriptions to different PCs.
// Owns: subscription validation/storage, recipients, the one push request (pushOne – also for the subscriptions held
// from my other PCs, pwa/held.ts), cleanup of gone subscriptions.
// Never: sends secrets or message bodies beyond the short title/body it is given.

import type { Clock, Logger } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import { json, toJson } from '../db/database.ts';
import { newId } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import type { VapidKeys } from './vapid.ts';
import { encryptPayload } from './webpush-crypto.ts';

/** The part of fetch used for delivery (tests pass a fake). */
export type PushFetch = (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array }) => Promise<{ ok: boolean; status: number }>;

export interface PushSubscriptionData {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface PushMessage {
  /** This device's subscriptions get nothing. */
  notDevice?: string;
  kind: 'todo' | 'blocker' | 'important' | 'done' | 'reply' | 'info';
  title: string;
  body: string;
  conversationId?: string;
  taskId?: string;
  /** The notification's id (notify/service.ts), the same on each of the owner's PCs that pushes it. */
  id?: string;
  /** B-084: the in-app place a tap opens ('#/settings/devices'), when the notice names one. */
  route?: string;
  /** The notice's own tag (the due notice's 'due'); else pushTarget makes it from the to-do or chat. */
  tag?: string;
  /** The worker closes the notice by itself after this long (the due notice). */
  closeAfterMs?: number;
  /** A one-tap ask's answers: iOS shows them as buttons (apps/ios Core/Notices.swift) and its tap answers the to-do – the
   *  push's id is the to-do's then (ui/blocks/ask.ts answerFromNotice); the web worker opens the app as before. */
  buttons?: string[];
  /** No notice: the worker closes the ones with this tag (read-clear.ts). Never to Apple's push service. */
  clear?: string;
}

/** B-084: an in-app route ('#/settings/devices'): '#/' plus path characters only, never another origin or a script. */
const APP_ROUTE = /^#\/[\w%./-]{1,200}$/;

/**
 * Where a notification leads and what it replaces (DEV5A): a notice's own app route (B-084) – else the chat
 * (`#/chat/<id>`; never for a recipient without chat access – `chat: false`) – else the Tasks page (`#/tasks`);
 * the tag makes a newer notification for the same to-do or chat replace the older one on the phone; a notice's own tag
 * (the due notice) comes first.
 */
export function pushTarget(message: Pick<PushMessage, 'kind' | 'conversationId' | 'taskId' | 'route' | 'tag'>, options: { chat?: boolean } = {}): { url: string; tag: string } {
  const chat = message.conversationId && options.chat !== false ? `/#/chat/${encodeURIComponent(message.conversationId)}` : '/#/tasks';
  const url = message.route && APP_ROUTE.test(message.route) ? `/${message.route}` : chat;
  const tag = message.tag ?? (message.taskId ? `todo:${message.taskId}` : message.conversationId ? `chat:${message.conversationId}` : `workforce:${message.kind}`);
  return { url, tag };
}

/** The close-by-itself time a pushed payload carries, when the notice has one. */
export const closeAfter = (message: Pick<PushMessage, 'closeAfterMs'>): { closeAfterMs?: number } =>
  message.closeAfterMs && message.closeAfterMs > 0 ? { closeAfterMs: message.closeAfterMs } : {};

export function parseSubscription(value: unknown): PushSubscriptionData {
  const sub = value as Partial<PushSubscriptionData>;
  let url: URL;
  try { url = new URL(String(sub?.endpoint ?? '')); } catch { throw new WorkforceError('bad_request', 'Invalid push subscription.'); }
  const p256dh = Buffer.from(String(sub?.keys?.p256dh ?? ''), 'base64url');
  const auth = Buffer.from(String(sub?.keys?.auth ?? ''), 'base64url');
  if (url.protocol !== 'https:' || String(sub.endpoint).length > 2000 || p256dh.length !== 65 || auth.length !== 16) {
    throw new WorkforceError('bad_request', 'Invalid push subscription.');
  }
  return { endpoint: url.toString(), keys: { p256dh: sub.keys!.p256dh!, auth: sub.keys!.auth! } };
}

/** The push services of Chrome/Edge/Opera/Brave (FCM), Firefox, Safari and Windows (WNS). */
const PUSH_HOSTS: ReadonlySet<string> = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com']);
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.notify.windows.com'];
export const PERSON_SUBSCRIPTIONS_PER_DEVICE = 3;

/** F-52: an https endpoint of a known browser push service on its default port, without credentials. */
export function isPushServiceEndpoint(endpoint: string): boolean {
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

interface SubscriptionRow { id: string; endpoint: string; data: string; device_id: string | null; scope: string | null }

/** Kinds pushed with Urgency high (the push service delivers them at once, also to a dozing phone). */
export const URGENT: ReadonlySet<PushMessage['kind']> = new Set<PushMessage['kind']>(['important', 'todo', 'blocker']);

/** What the service worker gets for a notice – one shape, whether this PC's own subscription or one held for another PC. */
export function pushPayload(message: PushMessage, options: { chat?: boolean; silent?: boolean } = {}): Record<string, unknown> {
  if (message.clear) return { clear: message.clear };
  return {
    kind: message.kind, title: message.title.slice(0, 120), body: message.body.slice(0, 240),
    conversationId: message.conversationId, taskId: message.taskId, id: message.buttons?.length ? message.taskId : message.id,
    ...pushTarget(message, { chat: options.chat }), ...closeAfter(message), ...(options.silent ? { silent: true } : {}),
    ...(message.buttons?.length ? { buttons: message.buttons } : {}),
  };
}

/**
 * One push to one subscription: `payload` encrypted for it, signed with `authorization` (the VAPID key it was made
 * under), sent. 'gone': the push service no longer knows it (404/410); else delivered, or the status it was refused with.
 */
export async function pushOne(fetch: PushFetch, sub: PushSubscriptionData, payload: Uint8Array, options: { authorization: string; urgent?: boolean; ttl?: number }): Promise<'delivered' | 'gone' | number> {
  const response = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(options.ttl ?? 86400),
      Urgency: options.urgent ? 'high' : 'normal', Authorization: options.authorization,
    },
    body: encryptPayload(payload, Buffer.from(sub.keys.p256dh, 'base64url'), Buffer.from(sub.keys.auth, 'base64url')),
  });
  return response.status === 404 || response.status === 410 ? 'gone' : response.ok ? 'delivered' : response.status;
}

export class PushService {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly log: Logger;
  private readonly vapid: () => Promise<VapidKeys>;
  private readonly fetch: PushFetch;
  private readonly mine: (deviceId: string) => boolean;
  private readonly held: (deviceId: string) => boolean;

  /** `held`: the device is on hold here (company/heard.ts), so nothing goes to it. */
  constructor(deps: { db: Db; clock: Clock; log: Logger; vapid: () => Promise<VapidKeys>; fetch?: PushFetch; mine?(deviceId: string): boolean; held?(deviceId: string): boolean }) {
    this.db = deps.db;
    this.clock = deps.clock;
    this.log = deps.log;
    this.vapid = deps.vapid;
    this.fetch = deps.fetch ?? (globalThis.fetch as unknown as PushFetch);
    this.mine = (deviceId) => deps.mine?.(deviceId) ?? true;
    this.held = (deviceId) => deps.held?.(deviceId) ?? false;
  }

  subscribe(subscription: unknown, deviceId?: string): void {
    const sub = parseSubscription(subscription);
    this.db.run(
      `INSERT INTO push_subscriptions (id, device_id, endpoint, data, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET device_id = excluded.device_id, data = excluded.data`,
      [newId('tok', this.clock.now()), deviceId ?? null, sub.endpoint, toJson(sub), this.clock.now()],
    );
  }

  /** F-52: stores a device's subscription and keeps only its `keep` newest ones (the oldest go). */
  subscribeKeeping(subscription: unknown, deviceId: string, keep: number): void {
    this.subscribe(subscription, deviceId);
    // A browser subscribing again with the same endpoint is the newest one, not one to drop.
    this.db.run('UPDATE push_subscriptions SET created_at = ? WHERE endpoint = ?', [this.clock.now(), parseSubscription(subscription).endpoint]);
    this.db.run(
      `DELETE FROM push_subscriptions WHERE device_id = ? AND id NOT IN
         (SELECT id FROM push_subscriptions WHERE device_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)`,
      [deviceId, deviceId, Math.max(1, keep)],
    );
  }

  removeDevice(deviceId: string): void {
    this.db.run('DELETE FROM push_subscriptions WHERE device_id = ?', [deviceId]);
  }

  /**
   * Removes the caller's own subscription(s): a phone's rows by its device id (optionally just one
   * endpoint); the owner's (no device id) only by endpoint. Never touches another device's rows.
   */
  unsubscribe(deviceId: string | undefined, endpoint?: string): number {
    if (deviceId) {
      return endpoint
        ? this.db.run('DELETE FROM push_subscriptions WHERE device_id = ? AND endpoint = ?', [deviceId, endpoint]).changes
        : this.db.run('DELETE FROM push_subscriptions WHERE device_id = ?', [deviceId]).changes;
    }
    return endpoint ? this.db.run('DELETE FROM push_subscriptions WHERE device_id IS NULL AND endpoint = ?', [endpoint]).changes : 0;
  }

  /** Device ids with at least one stored subscription (per-device notification state for the owner). */
  subscribedDevices(): Set<string> {
    return new Set(this.db.all<{ device_id: string }>('SELECT DISTINCT device_id FROM push_subscriptions WHERE device_id IS NOT NULL').map((row) => row.device_id));
  }

  /** True when the caller (a device, or the owner by endpoint) has a stored subscription. */
  isSubscribed(deviceId: string | undefined, endpoint?: string): boolean {
    if (endpoint) return Boolean(this.db.get('SELECT 1 AS x FROM push_subscriptions WHERE endpoint = ? AND device_id IS ?', [endpoint, deviceId ?? null]));
    return deviceId ? this.subscribedDevices().has(deviceId) : false;
  }

  /** The VAPID public key (base64url) a browser subscribes with; created on first use. */
  async publicKey(): Promise<string> {
    return (await this.vapid()).publicKey;
  }

  count(): number {
    return Number(this.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM push_subscriptions')?.n ?? 0);
  }

  /**
   * Sends to the owner's subscriptions and those of their devices with a live token; gone ones (404/410)
   * are deleted. `silent`: the owner's Sound off (global or the chat's) – shown without sound or
   * vibration. Returns delivered count.
   */
  async send(message: PushMessage, options: { silent?: boolean } = {}): Promise<number> {
    const targets = this.db.all<SubscriptionRow>(
      `SELECT p.id, p.endpoint, p.data, p.device_id,
         (SELECT t.scope FROM tokens t WHERE t.device_id = p.device_id AND t.kind = 'device' AND t.revoked_at IS NULL
            AND (t.expires_at IS NULL OR t.expires_at > ?) ORDER BY t.created_at DESC LIMIT 1) AS scope
       FROM push_subscriptions p`,
      [this.clock.now()],
    ).flatMap((row) => ((row.device_id === null || (row.scope !== null && this.mine(row.device_id))) && !(message.notDevice && row.device_id === message.notDevice) ? [{ row, chat: true }] : []));
    return this.post(targets, message, options.silent === true);
  }

  /**
   * F-52 (pwa/person-push.ts decides when): sends to the subscriptions of one person's devices that still
   * hold a live person token – never to the owner's or anyone else's, nor to one that is on hold. Returns delivered count.
   */
  async sendToPerson(personId: string, message: PushMessage, options: { silent?: boolean } = {}): Promise<number> {
    const rows = this.db.all<SubscriptionRow>(
      `SELECT p.id, p.endpoint, p.data, p.device_id, NULL AS scope FROM push_subscriptions p
       WHERE p.device_id IS NOT NULL AND EXISTS (SELECT 1 FROM tokens t WHERE t.device_id = p.device_id AND t.kind = 'person'
         AND t.revoked_at IS NULL AND json_extract(t.scope, '$.personId') = ?)`,
      [personId],
    );
    const shows = (row: SubscriptionRow) => !message.clear || !/^https:\/\/([\w-]+\.)*push\.apple\.com\//.test(row.endpoint);
    return this.post(rows.filter((row) => row.device_id !== null && row.device_id !== message.notDevice && !this.held(row.device_id) && shows(row)).map((row) => ({ row, chat: true })), message, options.silent === true);
  }

  /**
   * `silent` (Sound off) makes the service worker show it without sound or vibration. B-050 K4: what the
   * person must see soon (an important message, a to-do, a blocker) goes with Urgency high.
   */
  private async post(targets: Array<{ row: SubscriptionRow; chat: boolean }>, message: PushMessage, silent = false): Promise<number> {
    if (!targets.length) return 0;
    const vapid = await this.vapid();
    const payload = (chat: boolean) => Buffer.from(JSON.stringify(pushPayload(message, { chat, silent })));
    let delivered = 0;
    await Promise.all(targets.map(async ({ row, chat }) => {
      const sub = json<PushSubscriptionData | undefined>(row.data, undefined);
      if (!sub) return;
      try {
        const sent = await pushOne(this.fetch, sub, payload(chat), { authorization: vapid.authorization(sub.endpoint, this.clock.now()), urgent: URGENT.has(message.kind) });
        if (sent === 'gone') this.db.run('DELETE FROM push_subscriptions WHERE id = ?', [row.id]);
        else if (sent === 'delivered') delivered++;
        else this.log.warn('push rejected', { status: sent });
      } catch (error) {
        this.log.warn('push failed', { error: String((error as Error)?.message ?? error) });
      }
    }));
    return delivered;
  }
}
