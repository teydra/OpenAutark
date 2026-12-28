// The person's line from the phone-use bubble (3.4.13, a test run on an S9 10.12.2026: the line went to the agent's main chat, so the split
// part that held the phone never read it). A line is bound to ONE run: the run the bubble was showing (the step's `job`, which is the
// run id) on the phone that sent it (the paired phone's own link, rpc/handlers/phone-use.ts deviceOf). It goes to that run at once
// with dispatcher.tell – main lane or split part, at its next step, the way tasks/owners.ts tells a turn – so it is read even when
// the run makes no more phone call. The answer is the run's own phone.say, which shows in the same bubble: no id, no chat line.
// A line the run ended without reading is posted as the person's line into the agent's 1:1, so it is never dropped.
// A run's first visible step on a phone also says so once in the chat it works in (announce, gap b8 G1), quiet, waking nobody.
// Owns: which run holds which phone, the one hand-over of a line, its resend. Never: talks to a phone, keeps a line (the run or the
// chat does), or logs the words.

import { WorkforceError } from '../../shared/errors.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { findOrCreateDirect } from '../chat/direct.ts';
import { PHONE_SAY_MAX } from '../../shared/api/methods-phone.ts';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import type { RuntimeServices } from '../contracts.ts';

/** Client ids remembered for a resend, and runs whose hold is kept (the oldest drop out first). */
const REMEMBERED = 256;
const HOLDERS_KEPT = 64;

export interface BubbleInputDeps {
  /** Phone use is on right now for this app phone. */
  ready(deviceId: string): boolean;
  /** Into the running turn `job` of `agentId` (dispatcher.tell): 'held' – no such run on this PC; `onLost` when that turn ends without reading it. */
  tell(agentId: string, job: string, text: string, onLost: () => void): Promise<'all' | 'held' | 'refused'>;
  /** The person's line, written on phone `deviceId`, into their 1:1 with `agentId`, found or made when it runs. */
  post(agentId: string, text: string, deviceId: string): void;
  /** One quiet line in `room` (the chat the run works in) that this run now uses phone `deviceId` (gap b8 G1, owner in the
   *  Leadership chat: "Wenn wirklich jemand das Handy nutzt, dann bitte hier sagen"). The bubble alone tells only who looks at the phone. */
  announce?(room: string, deviceId: string, who: BubbleHolder): void;
}

/** Who the phone names when the person's own Moonwalk job works there (moon-person.ts): no agent stands behind it. */
export const MOONWALK = 'Moonwalk';

/** What a phone step says about its run: the agent, the name its bubble shows and the person's 1:1 with it (phone/step.ts), and the chat it works in. */
export interface BubbleHolder { agent?: string; by?: string; room?: string }

/** The steps the phone answers without showing the run's bubble (reads and maintenance); every other step makes its run the bubble's. */
const NO_BUBBLE: ReadonlySet<string> = new Set(['state', 'status', 'logcat', 'notifications', 'files', 'shortcuts']);
export const takesBubble = (op: string, passive: unknown): boolean => !NO_BUBBLE.has(op) && !passive;

/** The dispatcher and the person's 1:1s of this PC as the bubble's hand-over (devices/connect.ts); both are read when a line comes. */
export function lineDeps(services: () => RuntimeServices): Pick<BubbleInputDeps, 'tell' | 'post' | 'announce'> {
  return {
    tell: async (agentId, job, text, onLost) => (await services().dispatcher.tell?.(agentId, job, text, onLost)) ?? 'held',
    post: (agentId, text, deviceId) => {
      const conversationId = findOrCreateDirect(services(), HUMAN_ID, agentId);
      services().chats.send({ conversationId, body: text, authorId: HUMAN_ID, authorKind: 'human', meta: { via: 'phone' }, readOn: deviceId });
    },
    announce: (room, deviceId, who) => {
      const s = services();
      const phone = s.devices.list().find((device) => device.id === deviceId)?.name;
      const name = who.by ?? (who.agent ? s.org.get(who.agent)?.name : undefined);
      const text = phoneUseLine(name, phone);
      try {
        s.chats.send({ conversationId: room, body: text, kind: 'status', silent: true, deliver: false, authorId: SYSTEM_ID, authorKind: 'system', mentions: [],
          meta: { status: { type: 'note', text, details: { phoneUse: { deviceId, ...(who.agent ? { agent: who.agent } : {}) } } } } });
      } catch { /* the chat is gone: the bubble still shows it */ }
    },
  };
}

/** The chat line for a run's first visible step on a phone. */
export function phoneUseLine(name: string | undefined, phone: string | undefined): string {
  return `📱 ${name?.trim() || 'An AI'} is using the phone${phone?.trim() ? ` ${phone.trim()}` : ''} now.`;
}

export class BubbleInputs {
  private readonly deps: BubbleInputDeps;
  /** `device|client id` → the hand-over: a resend of the same client id is the same line, also while the first is under way. */
  private readonly clients = new Map<string, Promise<void>>();

  /** The run that holds each phone as its bubble shows it (3.4.13): from its first bubble step on this phone until the RUN ends – not
   *  while the phone only heard 'done' after an idle moment, so a line the person typed meanwhile still reaches the run. */
  private readonly holders = new Map<string, BubbleHolder & { devices: Set<string> }>();

  constructor(deps: BubbleInputDeps) { this.deps = deps; }

  /** The run `job` holds this phone from now on. */
  hold(job: string, deviceId: string, who: BubbleHolder = {}): void {
    const held = this.holders.get(job) ?? { devices: new Set<string>() };
    const first = !held.devices.has(deviceId);
    held.devices.add(deviceId);
    for (const key of ['agent', 'by', 'room'] as const) if (who[key]) held[key] = who[key];
    if (first && held.room) this.deps.announce?.(held.room, deviceId, held);
    this.holders.delete(job);
    this.holders.set(job, held);
    if (this.holders.size > HOLDERS_KEPT) this.holders.delete(this.holders.keys().next().value as string);
  }

  /**
   * The paired phone `deviceId` sends the person's line for the run `job`. Refused (final, `not_found`) when phone use is off,
   * that run does not hold this phone (a run that ended, another phone's run, another run of the same agent) or is not running
   * on this PC. A resend of a client id is the same line and is handed over once.
   */
  async accept(deviceId: string, line: { job: string; id: string; text: string }): Promise<void> {
    const key = `${deviceId}|${line.id}`;
    const again = this.clients.get(key);
    if (again) return again;
    const text = line.text.replace(/\r\n?/g, '\n').trim();
    if (!text) throw new WorkforceError('bad_request', 'A line needs words.');
    if (text.length > LINE_TEXT_MAX) throw new WorkforceError('bad_request', `A line is at most ${LINE_TEXT_MAX} characters.`);
    if (!this.deps.ready(deviceId)) throw new WorkforceError('not_found', 'Phone use is off on this phone, so the line did not go to an AI.');
    const holder = this.holders.get(line.job);
    if (holder?.devices.has(deviceId) && !holder.agent && holder.by === MOONWALK) throw new WorkforceError('not_found', 'Moonwalk takes no lines while it works. Stop it with ✕ and give it a new job.');
    if (!holder?.devices.has(deviceId) || !holder.agent) throw new WorkforceError('not_found', 'The AI that was using the phone is finished, so the line did not go to it.');
    const { agent } = holder;
    const handed = this.deps.tell(agent, line.job, lineNote(text, deviceId), () => this.deps.post(agent, text, deviceId)).then((result) => {
      if (result === 'held') throw new WorkforceError('not_found', 'The AI that was using the phone is not taking lines on this PC, so the line did not go to it.');
    });
    this.clients.set(key, handed);
    while (this.clients.size > REMEMBERED) this.clients.delete(this.clients.keys().next().value as string);
    try { await handed; } catch (error) { this.clients.delete(key); throw error; }
  }

  holds(job: string, deviceId: string): boolean { return this.holders.get(job)?.devices.has(deviceId) ?? false; }

  /** The run ended: its hold goes. */
  finished(job: string): void { this.holders.delete(job); }
}

/** What the run reads at its next step: the person's words and how to answer in the same bubble. */
export function lineNote(text: string, deviceId: string): string {
  return `The person wrote from the phone bubble: ${JSON.stringify(text)}\nI answer in that bubble with phone.say {text} (serial ${deviceId}), up to ${PHONE_SAY_MAX} characters; an answer anywhere else does not show there.`;
}
