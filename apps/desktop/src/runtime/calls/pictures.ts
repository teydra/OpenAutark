// What the agents of this PC show in a call (22.12.2026, owner: "in every call the agent is there with a picture it fills
// itself"). An agent shows its look until it shows something; then its picture is one more leg of the call (`picture-<agent>`,
// shared/model/call.ts), whose video every window, phone and guest takes like a person's shared screen. A hidden window of
// this PC sends it (main/picture-window.ts); back at its look, the leg leaves and the window is gone.
// Owns: one picture per agent and call – its start, its end (the agent, the call, the source or a person ends it), whom its
// window is connected with, and the line the call reads about it. Never: captures or sends (the window), who may show what
// (the tool's gate, tools/builtin/call-show.ts), or the leg's rules (call-peer.ts).

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import type { CallDevice } from '../../shared/model/call.ts';
import { PICTURE_LEG } from '../../shared/model/picture-leg.ts';
import type { LegPeople, PictureOver, PictureSource } from '../../shared/model/call-picture.ts';
import type { Host } from '../host.ts';
import type { RuntimeServices } from '../contracts.ts';
import { rtcStun } from '../devices/rendezvous/rtc.ts';
import type { CallLog } from './call-log.ts';
import { callPeers, sendSignal } from './call-peer.ts';
import { quiet } from './call-row.ts';
import { agentSeen } from './live/call-people.ts';
import type { CallParts } from './wiring.ts';

/** How long `show` waits for the first device to be connected, so that its answer says who sees it. */
const SEEN_MS = 6_000;

interface Picture {
  id: string; agentId: string; callId: string; conversationId: string; name: string;
  /** Its leg as the call log knows it (`says`: the line about its end) and as the call names it. */
  device: CallDevice; me: string;
  shown: string; linked: string[];
  /** A direct Live share never goes to another device, even one joining later. */
  only?: string;
  onEnd?: () => void;
  peers: LegPeople['peers']; inbox: LegPeople['signals'];
  abort: AbortController;
  /** Told whenever `linked` changed or the picture ended. */
  watch: Set<() => void>;
  /** The window gets one thing at a time. */
  meeting: Promise<void>;
}

/** What is shown, and to whom it is connected now (names of devices and guests). */
export interface PictureState { shown: string; linked: string[]; devices: number }

export interface PictureDeps {
  log: CallLog;
  window: NonNullable<Host['picture']>;
  warn: (text: string, details: Record<string, unknown>) => void;
}

const ENDED: Record<PictureOver | 'person', (name: string, shown: string) => string> = {
  played: (name, shown) => `${name} has shown ${shown}; it has ended.`,
  closed: (name, shown) => `${name} no longer shows ${shown}: it was closed.`,
  person: (name, shown) => `${name} was stopped from showing ${shown}.`,
};

export class Pictures {
  private readonly s: RuntimeServices;
  private readonly deps: PictureDeps;
  private readonly open = new Map<string, Picture>();
  private readonly off: Array<() => void>;

  constructor(s: RuntimeServices, deps: PictureDeps) {
    this.s = s;
    this.deps = deps;
    const each = (callId: string, act: (picture: Picture) => void) => { for (const one of [...this.open.values()]) if (one.callId === callId) act(one); };
    this.off = [
      deps.log.onEnd((_chat, callId) => each(callId, (one) => this.close(one))),
      s.bus.on('conversation.upserted', ({ id }) => { for (const one of [...this.open.values()]) if (one.conversationId === id) this.meet(one); }),
      s.bus.on('calls.state', ({ callId, agents }) => each(callId, (one) => { if (!agentSeen(s, one.conversationId, agents.find((agent) => agent.agentId === one.agentId)?.role)) this.close(one); })),
      s.bus.on('calls.signal', ({ callId, to, from, data }) => each(callId, (one) => {
        if (one.me !== to || (one.only && one.only !== from)) return;
        if (data.op === 'stop') return this.end(one, 'person');
        one.inbox.push({ from, data });
        this.meet(one);
      })),
    ];
  }

  /** The agent shows `source` instead of what it showed. A source that cannot be shown leaves that as it was. */
  async show(call: { callId: string; conversationId: string }, agent: { id: string; name: string }, source: PictureSource, only?: string, current?: () => boolean): Promise<PictureState> {
    const at = `${call.callId} ${agent.id}`;
    let last = this.open.get(at);
    if (last && last.only !== only) { this.close(last); last = undefined; }
    const id = last?.id ?? randomUUID();
    const shown = (await this.deps.window({ id, do: 'show', source })).shown ?? 'something';
    const now = this.open.get(at);
    if (current && !current()) {
      if (!last) void this.shut(id);
      return { shown, linked: [], devices: 0 };
    }
    if (now && now.id !== id) { void this.shut(id); throw new WorkforceError('conflict', 'I showed something else in this call at the same moment; that is shown.'); }
    if (last && !now) { void this.shut(id); throw new WorkforceError('conflict', 'My picture was ended while this was starting.'); }
    if (now) { now.shown = shown; this.tell(now, `${now.name} shows ${shown}.`); return await this.seen(now); }
    if (!this.deps.log.running().some((one) => one.callId === call.callId)) { void this.shut(id); throw new WorkforceError('conflict', 'This call has just ended.'); }
    const device: CallDevice = { key: PICTURE_LEG + agent.id, name: agent.name, says: `${agent.name} shows ${shown}.` };
    const picture: Picture = {
      ...call, id, only, agentId: agent.id, name: agent.name, device, me: this.deps.log.who(device.key), shown, linked: [], peers: [], inbox: [],
      abort: new AbortController(), watch: new Set(), meeting: Promise.resolve(),
    };
    this.open.set(at, picture);
    this.deps.log.joinDevice(call.conversationId, call.callId, device, picture.abort.signal);
    device.says = `${agent.name} shows its look again.`;
    this.meet(picture);
    void this.listen(picture);
    return await this.seen(picture);
  }

  /** A direct selection ends together with this private PC share. */
  onEnd(callId: string, agentId: string, ended: () => void): void {
    const picture = this.open.get(callId + ' ' + agentId);
    if (picture?.only) picture.onEnd = ended;
    else ended();
  }

  /** Back to the agent's look; false: it showed nothing. */
  look(callId: string, agentId: string): boolean {
    const one = this.open.get(`${callId} ${agentId}`);
    if (one) this.close(one);
    return one !== undefined;
  }

  stop(): void {
    for (const off of this.off.splice(0)) off();
    for (const one of [...this.open.values()]) this.close(one);
  }

  /** The window learns whom it is connected with and what they signalled. */
  private meet(one: Picture): void {
    one.meeting = one.meeting.then(async () => {
      if (one.abort.signal.aborted) return;
      const peers = quiet(() => callPeers(this.s, one.conversationId, one.callId, one.device.key, this.deps.log).peers.filter((peer) => !one.only || peer.id === one.only).map(({ id, name }) => ({ id, name })), one.peers);
      const signals = one.inbox.splice(0);
      if (!signals.length && peers.length && peers.map(({ id }) => id).join() === one.peers.map(({ id }) => id).join()) return;
      one.peers = peers;
      const ice = quiet(() => rtcStun(this.s.settings.get().devices), undefined) ?? [];
      await this.deps.window({ id: one.id, do: 'meet', people: { me: one.me, peers, ice, signals } });
    }).catch((error: unknown) => this.deps.warn('call picture: its window did not take the devices', { callId: one.callId, error: String(error) }));
  }

  /** What the window has to say, as it comes, until the picture is over. */
  private async listen(one: Picture): Promise<void> {
    try {
      while (!one.abort.signal.aborted) {
        const { sends = [], linked, over } = await this.deps.window({ id: one.id, do: 'news' });
        if (one.abort.signal.aborted) return;
        for (const { to, data } of sends) void sendSignal(this.s, one.conversationId, one.callId, one.device.key, to, data, this.deps.log);
        if (linked && linked.join('\n') !== one.linked.join('\n')) { one.linked = linked; for (const seen of [...one.watch]) seen(); }
        if (over) return this.end(one, over);
      }
    } catch (error) {
      if (one.abort.signal.aborted) return;
      this.deps.warn('call picture lost', { callId: one.callId, error: String(error) });
      this.end(one, 'closed');
    }
  }

  /** Once the first device has it, or after SEEN_MS. */
  private async seen(one: Picture): Promise<PictureState> {
    if (!one.linked.length && !one.abort.signal.aborted) await new Promise<void>((done) => {
      const over = () => { one.watch.delete(over); clearTimeout(late); done(); };
      const late = setTimeout(over, SEEN_MS);
      one.watch.add(over);
    });
    return { shown: one.shown, linked: [...one.linked], devices: one.peers.length };
  }

  /** Over without the agent having asked for it: the call says so. */
  private end(one: Picture, why: PictureOver | 'person'): void {
    if (one.abort.signal.aborted) return;
    one.device.says = ENDED[why](one.name, one.shown);
    this.close(one);
  }

  private close(one: Picture): void {
    if (one.abort.signal.aborted) return;
    this.open.delete(`${one.callId} ${one.agentId}`);
    one.onEnd?.();
    one.abort.abort(); // its leg leaves the call
    for (const over of [...one.watch]) over();
    void this.shut(one.id);
  }

  private shut(id: string): Promise<unknown> { return this.deps.window({ id, do: 'close' }).catch(() => undefined); }

  /** A line of the call about the next source, for the people and for the agent's next look into the chat; the first and the end are its leg's own (`says`). */
  private tell(one: Picture, text: string): void {
    try {
      this.s.chats.send({ conversationId: one.conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text, details: { callId: one.callId, picture: one.agentId } } } });
    } catch (error) { this.deps.warn('call picture: not told', { callId: one.callId, error: String(error) }); }
  }
}

const all = new WeakMap<object, Pictures>();

export function wirePictures(services: RuntimeServices, { log }: CallParts): void {
  const window = services.host?.picture?.bind(services.host);
  if (!window) return; // a headless host has no window to send from
  all.set(services, new Pictures(services, { log, window, warn: (text, details) => { try { services.log.warn(text, details); } catch { /* no log */ } } }));
}

/** The pictures of this runtime; undefined: it has no windows. */
export const picturesOf = (services: object): Pictures | undefined => all.get(services);

export function stopPictures(services: object): void {
  all.get(services)?.stop();
  all.delete(services);
}
