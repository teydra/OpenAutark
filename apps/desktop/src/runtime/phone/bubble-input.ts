// The person's line from the phone-use bubble and the answer to it (3.4.13, Sara's S9 run 10.12.2026: the line went to the
// agent's main chat, so the split part that held the phone never read it, and the answer in the chat showed nowhere on the phone).
// A line is bound to ONE run: the run the bubble was showing (the step's `job`, which is the run id) on the phone that sent it
// (the paired phone's own link, rpc/handlers/phone-use.ts deviceOf). It waits here until that run's next phone.* result carries
// it (phone/tools.ts) – no chat message, the way phone.say runs the other direction. Taking it gives it an opaque, one-use id; a
// <chat to="pb_…"> block or chat.send of exactly that run to that id shows the answer in the same bubble (the phone.say transport),
// once. Any other reply – another run, the same chat, a second one, one after the run ended – never reaches the bubble.
// A resend of the same client id (the app's outbox after a lost answer) is the same line: it gives the same id and queues nothing.
// Owns: the pending lines, their ids and the one-use reply. Never: talks to a phone itself (`show` does), reads or posts a chat,
// keeps a line past its run (a run's end drops what it did not take), or logs the words.

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import { BUBBLE_REPLY_PREFIX, PHONE_LINE_MAX, PHONE_SAY_MAX } from '../../shared/api/methods-phone.ts';

/** Lines kept per run that its phone steps have not carried yet, and the client ids / ids remembered. */
const PENDING_MAX = 20;
const REMEMBERED = 256;

export interface BubbleInputDeps {
  /** Phone use is on right now for this app phone. */
  ready(deviceId: string): boolean;
  /** Shows the words in the bubble of this run on this phone (the phone.say transport), `by` as its bubble names the run. */
  show(deviceId: string, job: string, text: string, by?: string): Promise<void>;
}

/** The steps the phone answers without showing the run's bubble (reads and maintenance); every other step makes its run the bubble's. */
const NO_BUBBLE: ReadonlySet<string> = new Set(['state', 'status', 'logcat', 'files']);
export const takesBubble = (op: string, passive: unknown): boolean => !NO_BUBBLE.has(op) && !passive;
/** How many runs' holds are kept; the oldest drop out first. */
const HOLDERS_KEPT = 64;

/** One line the person typed, waiting for its run's next phone result. */
export interface BubbleLine { input: string; text: string; deviceId: string }

interface Input { job: string; deviceId: string; text: string; taken: boolean; answered: boolean }

export class BubbleInputs {
  private readonly deps: BubbleInputDeps;
  /** By opaque id; the oldest drop out first (a Map keeps its insertion order). */
  private readonly inputs = new Map<string, Input>();
  /** `device|client id` → the id it got: a resend is the same line. */
  private readonly clients = new Map<string, string>();

  /** The run that holds each phone as its bubble shows it (3.4.13): from its first bubble step on this phone until the RUN ends – not
   *  while the phone only heard 'done' after an idle moment, so a line the person typed meanwhile still reaches the run. */
  private readonly holders = new Map<string, { devices: Set<string>; by?: string }>();

  constructor(deps: BubbleInputDeps) { this.deps = deps; }

  /** The run `job` holds this phone from now on (its bubble names `by`). */
  hold(job: string, deviceId: string, by?: string): void {
    const held = this.holders.get(job) ?? { devices: new Set<string>() };
    held.devices.add(deviceId);
    if (by) held.by = by;
    this.holders.delete(job);
    this.holders.set(job, held);
    if (this.holders.size > HOLDERS_KEPT) this.holders.delete(this.holders.keys().next().value as string);
  }

  private holds(job: string, deviceId: string): boolean { return this.holders.get(job)?.devices.has(deviceId) === true; }

  /**
   * The paired phone `deviceId` sends the person's line for the run `job`. Refused (final, `not_found`) when phone use is off
   * or that run does not hold this phone – a run that ended, another phone's run, a run of the same agent that is not the one
   * shown. A resend of a client id answers as before, also after the run ended.
   */
  accept(deviceId: string, line: { job: string; id: string; text: string }): { input: string } {
    const key = `${deviceId}|${line.id}`;
    const again = this.clients.get(key);
    if (again) return { input: again };
    const text = line.text.replace(/\r\n?/g, '\n').trim();
    if (!text) throw new WorkforceError('bad_request', 'A line needs words.');
    if (text.length > PHONE_LINE_MAX) throw new WorkforceError('bad_request', `A line is at most ${PHONE_LINE_MAX} characters.`);
    if (!this.deps.ready(deviceId)) throw new WorkforceError('not_found', 'Phone use is off on this phone, so the line did not go to an AI.');
    if (!this.holds(line.job, deviceId)) throw new WorkforceError('not_found', 'The AI that was using the phone is finished, so the line did not go to it.');
    const waiting = [...this.inputs.values()].filter((item) => item.job === line.job && !item.taken).length;
    if (waiting >= PENDING_MAX) throw new WorkforceError('conflict', 'The AI has not read the earlier lines yet.');
    const input = `${BUBBLE_REPLY_PREFIX}${randomBytes(9).toString('base64url')}`;
    this.inputs.set(input, { job: line.job, deviceId, text, taken: false, answered: false });
    this.clients.set(key, input);
    for (const map of [this.inputs, this.clients] as Array<Map<string, unknown>>) {
      while (map.size > REMEMBERED) map.delete(map.keys().next().value as string);
    }
    return { input };
  }

  /** Whether lines wait for this run. */
  has(job: string): boolean {
    for (const item of this.inputs.values()) if (item.job === job && !item.taken) return true;
    return false;
  }

  /** The lines waiting for this run, oldest first, each given out once: the run reads them in the result being made. */
  take(job: string): BubbleLine[] {
    const out: BubbleLine[] = [];
    for (const [input, item] of this.inputs) {
      if (item.job !== job || item.taken) continue;
      item.taken = true;
      out.push({ input, text: item.text, deviceId: item.deviceId });
    }
    return out;
  }

  /** Whether `to` names a bubble line (a destination of a reply), not a chat or a task. */
  static addresses(to: string): boolean { return to.startsWith(BUBBLE_REPLY_PREFIX); }

  /**
   * The run `job` answers the line `input`: `text` goes into the bubble of that run, once. Only the run that took the line,
   * only while it still holds the phone; anything else is refused with why – nothing is shown.
   */
  async reply(input: string, job: string, text: string): Promise<void> {
    const item = this.inputs.get(input);
    // One answer for every wrong case, so a guessed id learns nothing about another run's line.
    const unknown = new WorkforceError('not_found', `No phone-bubble line of mine is called ${input}: only the id a phone result gave me works, and only in the run that read it.`);
    if (!item || item.job !== job || !item.taken) throw unknown;
    if (item.answered) throw new WorkforceError('conflict', 'That bubble line was answered already; one answer each. phone.say shows another line.');
    if (!this.holds(item.job, item.deviceId) || !this.deps.ready(item.deviceId)) throw new WorkforceError('not_found', 'The phone is not mine any more (my phone use ended), so the bubble shows nothing.');
    item.answered = true; // before the wait: two answers at once never both show
    try { await this.deps.show(item.deviceId, item.job, text, this.holders.get(item.job)?.by); } catch (error) {
      item.answered = false;
      throw error;
    }
  }

  /** The run ended: its lines and ids go – nothing can be answered or carried any more. */
  finished(job: string): void {
    this.holders.delete(job);
    for (const [input, item] of this.inputs) if (item.job === job) this.inputs.delete(input);
  }
}

/** A <chat to="pb_…"> block of run `runId`: shown in that bubble once; else why not (chat-out.ts notes it to the run). */
export async function bubbleAnswer(inputs: BubbleInputs | undefined, to: string, runId: string, text: string): Promise<string | undefined> {
  try {
    if (!inputs) throw new WorkforceError('not_found', 'No phone is connected to this PC.');
    await inputs.reply(to, runId, text);
    return undefined;
  } catch (error) { return error instanceof Error ? error.message : String(error); }
}

/** What a phone result says about lines the person typed: their words and how to answer in the same bubble. */
export function lineNote(lines: readonly BubbleLine[]): string {
  return lines.map((line) => [
    `The person wrote from the phone bubble: ${JSON.stringify(line.text)}`,
    `To answer in that bubble I write <chat to="${line.input}">…</chat> (or chat.send to "${line.input}"): once, up to ${PHONE_SAY_MAX} characters, and no chat line is made. An answer anywhere else does not show there.`,
  ].join('\n')).join('\n');
}
