// A meeting's one guest link (30.12.2026): made once, the same after leaving, after the call and after a restart, until the
// person ends it. Its key and secret lie in the vault as a key the app holds itself (secrets/app-key.ts), named by the
// meeting's chat: never in the chat's settings, which reach every member and stand in agents' context, and never in a window,
// which gets only the link and the signature under its own box. The vault travels to the CEO's other PCs, so a mark that does
// not travel says which PC answers: one where somebody made or copied the link.
// Somebody who asks to join is told to this PC's person on its windows and phones, until they are answered or gone.
// Owns: the key, the mark, that notice. Never: the ways (guest-doors.ts), who is let in (ui/meeting/guest-link.ts).

import { createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { b64url, fromB64url, random, utf8, type Bytes } from '../../shared/bytes.ts';
import { hostOf, linkText } from '../../shared/link/find/links.ts';
import { linkRoot } from '../../shared/link/find/roots.ts';
import { boxText } from '../../shared/link/seal.ts';
import type { GuestLinkState } from '../../shared/model/guest-door.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import { clearNotice } from '../pwa/read-clear.ts';
import { appKeyId } from '../secrets/app-key.ts';
import { KvRepo } from '../store/kv.ts';
import { errorText } from './basics.ts';
import { MOST_DOORS, type GuestDoors } from './guest-doors.ts';
import { rawPublic } from './keys.ts';

const SERVICE = 'guest-link';
/** This PC answers this meeting's link (kv, never synced). */
const HERE = 'guests.link';
const SEED = 32, SECRET = 16;
/** An Ed25519 key in PKCS#8 is this and its 32 bytes. */
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
/** Whoever has the link chooses their name, so it rings only so often for one meeting. */
const MOST_RINGS = 10, RINGS_IN = 10 * 60_000;
const RING_ENDS = 60 * 60_000;

/** What a window says each time it asks to hear a link's guests. `make`: makes the link if there is none. */
export interface GuestLinkAsk { door: string; box: string; inCall: boolean; asking: readonly string[]; make?: boolean }

interface Link { value: string; text: string; root: Bytes; place: Bytes; pub: string; sign(box: string): string }

async function linkOf(value: string): Promise<Link> {
  const bytes = fromB64url(value);
  const key = createPrivateKey({ key: Buffer.concat([PKCS8, bytes.slice(0, SEED)]), format: 'der', type: 'pkcs8' });
  const pub = new Uint8Array(rawPublic(createPublicKey(key)));
  const host = await hostOf(pub);
  const text = linkText(host, bytes.slice(SEED));
  return { value, text, ...await linkRoot(text, host), pub: b64url(pub), sign: (box) => b64url(new Uint8Array(sign(null, utf8(boxText(box)), key))) };
}

type Services = Pick<RuntimeServices, 'bus' | 'chats' | 'clock' | 'db' | 'host' | 'log' | 'notifications' | 'secrets'>;

export class GuestLinks {
  readonly doors: GuestDoors;
  private readonly s: Services;
  private readonly kv: KvRepo;
  private readonly links = new Map<string, Link>();
  /** The names a meeting's window says are asking, with their notice's id ('': it did not ring). */
  private readonly told = new Map<string, Map<string, string>>();
  private readonly rings = new Map<string, number[]>();
  private count = 0;

  constructor(s: Services, doors: GuestDoors) {
    this.s = s;
    this.doors = doors;
    this.kv = new KvRepo(s.db);
    doors.onShut = (chat) => this.asking(chat, []);
  }

  /** The meetings whose link this PC answers, as many as it can hear at once: those used last. */
  list(): string[] {
    return this.kv.list(HERE).filter(({ key }) => this.held(key)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MOST_DOORS).map(({ key }) => key);
  }

  async listen(key: string, { door: chat, box, inCall, asking, make }: GuestLinkAsk): Promise<GuestLinkState> {
    if (make) this.used(chat);
    else if (!this.kv.has(HERE, chat)) return { ended: true };
    else if (!this.held(chat)) { this.end(chat); return { ended: true }; } // its key was deleted: in Settings › Secrets, or by End link on another PC
    const link = await this.link(chat);
    if (!this.kv.has(HERE, chat)) return { ended: true }; // ended in the meantime
    const { on, holds, took } = this.doors.listen(key, { door: chat, root: link.root, place: link.place, inCall });
    if (took && inCall) this.used(chat);
    // A window that takes over hears the guests anew: until its next word the notices stay.
    if (holds && !took) this.asking(chat, asking);
    return { on, holds, link: link.text, pub: link.pub, boxSig: link.sign(box) };
  }

  /** Nobody comes in with this link any more; the next one is new. */
  end(chat: string): void {
    this.doors.end(chat);
    this.links.delete(chat);
    this.kv.delete(HERE, chat);
    if (this.held(chat)) this.s.secrets.remove(appKeyId(SERVICE, chat));
  }

  private used(chat: string): void { this.kv.set(HERE, chat, true, this.s.clock.now()); }
  private held(chat: string): boolean { return this.s.secrets.list().some(({ id }) => id === appKeyId(SERVICE, chat)); }

  private async link(chat: string): Promise<Link> {
    const { value } = await this.s.secrets.ownKey!(SERVICE, chat, () => ({
      label: `Guest link: ${this.title(chat)}`,
      description: 'Autark keeps the guest link of this meeting with it. Deleted, the link lets nobody in any more.',
      value: b64url(random(SEED + SECRET)),
    }));
    const known = this.links.get(chat);
    if (known?.value === value) return known;
    const link = await linkOf(value);
    this.links.set(chat, link);
    return link;
  }
  private title(chat: string): string { return this.s.chats.get(chat)?.title?.trim() || 'Meeting'; }

  /** Rings once for everybody new, takes back the notice of whoever no longer asks. */
  private asking(chat: string, names: readonly string[]): void {
    const told = this.told.get(chat) ?? new Map<string, string>();
    for (const [name, id] of told) if (!names.includes(name)) { told.delete(name); this.takeBack(id); }
    for (const name of names) if (!told.has(name)) told.set(name, this.ring(chat, name));
    if (told.size) this.told.set(chat, told); else this.told.delete(chat);
  }
  private ring(chat: string, name: string): string {
    const now = this.s.clock.now();
    const rings = (this.rings.get(chat) ?? []).filter((at) => at > now - RINGS_IN);
    this.rings.set(chat, rings);
    if (rings.length >= MOST_RINGS) return '';
    rings.push(now);
    const id = `guest-${now}-${++this.count}`;
    const notice: NotificationInput = {
      kind: 'todo', tag: `task:${id}`, title: `${name} wants to join`, body: this.title(chat), conversationId: chat,
      route: `#/meeting/${encodeURIComponent(chat)}`, closeAfterMs: RING_ENDS,
    };
    this.s.notifications.notify(notice, { now: true, push: 'all' });
    return id;
  }
  /** As a request to join is taken back (join-notices.ts): the Android app closes it by 'task:' and the id. */
  private takeBack(id: string): void {
    if (!id) return;
    const tag = `task:${id}`;
    this.s.bus.emit('notify', { kind: 'info', title: '', body: '', toast: false, clear: true, taskId: id, tag });
    void this.s.host.unnotify?.(tag).catch(() => undefined);
    void clearNotice(this.s, tag).catch((error: unknown) => this.s.log.debug('guest notice not closed', { error: errorText(error) }));
  }
}
