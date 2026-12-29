// This page's chat lines while no link to a PC stands (29.12.2026): the phone's app takes a written line and brings it sealed over
// the public relays to a PC of the company, and hands over what a PC says there (native-port.ts 'texts'; relay/PageTexts.java is
// the app's side, runtime/devices/rendezvous/text-chats.ts the PC's). The line stays in the outbox with its clock until its own row
// comes back or the PC's no: a line the app could not take simply waits for the link, where the same id counts once.
// A file, a voice message and a saved secret wait for a link. A dictated text goes as its words, without the sound beside it.
// Owns: which lines go this way, and what came this way. Never: the outbox's entries (pending-sends.ts), or how a text travels.
import type { FeedRow } from '../../shared/api/methods-receipts.ts';
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import type { Message } from '../../shared/model/chat.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { localPage } from '../pwa/local-page.ts';
import { nativeCan, onNative, sendNative } from '../pwa/native-port.ts';
import { lineOf } from '../pwa/unit-views.ts';
import type { BoundLine } from './outbox-line.ts';
import { targetHere } from './sending-list.ts';

/** What the outbox does for this way. */
export interface RelayOutbox {
  /** What waits here, the oldest first. */
  list(): Promise<BoundLine[]>;
  /** A PC takes the lines itself now. */
  connected(): boolean;
  params(line: BoundLine): ParamsOf<'messages.send'>;
  /** The PC has the line: its row. */
  settle(line: BoundLine, message: Message): void;
  /** The PC's no; one that is not final leaves the line waiting. */
  refused(line: BoundLine, error: RpcError): Promise<unknown> | undefined;
}

interface Item { n: string; msg: { kind?: unknown; rows?: unknown; id?: unknown; code?: unknown; message?: unknown; details?: unknown } }

/** The phone's store gave way: the app says the same again after this long. */
const RETRY_MS = 30_000;

/** The recordings that stand behind dictated words: no files of the line to a person. */
const soundsOf = (line: BoundLine): Set<string | undefined> => new Set(line.sentMarks?.dictated?.map((span) => span.file));

/** Words only: whatever else a line has needs a link. */
export function wordsOnly(line: BoundLine): boolean {
  const sounds = soundsOf(line);
  return !line.refused && !!line.body && !line.secrets?.length && !line.speech?.recording && line.attachments.every((file) => sounds.has(file.fileId));
}

/** The words as they go: no span names a recording that stays behind. */
function words(line: BoundLine): BoundLine {
  const dictated = line.sentMarks?.dictated?.map(({ file: _file, ...span }) => span);
  return { ...line, attachments: [], ...(dictated ? { sentMarks: { ...line.sentMarks, dictated } } : {}) };
}

export class RelaySends {
  private readonly outbox: RelayOutbox;
  /** Given to the app since the link went or the app's port came: one that it lost is given again then. */
  private readonly given = new Set<string>();
  private turn: Promise<void> = Promise.resolve();

  constructor(outbox: RelayOutbox) { this.outbox = outbox; }

  start(): void {
    onNative('texts', (msg) => {
      if (Array.isArray(msg.items)) void this.next(() => this.take(msg.items as Item[]).catch((error: unknown) => {
        setTimeout(() => sendNative({ t: 'texts', do: 'next' }), RETRY_MS); // not stored: the app still has it
        throw error;
      }));
    });
    onNative('port', () => { this.again(); sendNative({ t: 'texts', do: 'next' }); });
    onNative('status', () => { void this.offer(); });
    rpc.status.subscribe((status) => { if (status !== 'open') this.again(); });
  }

  private again(): void { this.given.clear(); void this.offer(); }

  /** One after another: what came for a line is dealt with before the next word. */
  private next(step: () => Promise<void>): Promise<void> {
    this.turn = this.turn.then(step).catch((error: unknown) => { console.warn('[relay] a word waits for the next round', error); });
    return this.turn;
  }

  /** What waits here goes to the app, the oldest first. */
  offer(): Promise<void> {
    if (!nativeCan('texts') || this.outbox.connected()) return Promise.resolve();
    return this.next(async () => {
      for (const line of await this.outbox.list()) {
        const target = targetHere(line);
        if (!target || this.given.has(line.id) || !wordsOnly(line)) continue;
        if (this.outbox.connected()) return;
        if (sendNative({ t: 'texts', do: 'send', id: line.id, params: this.outbox.params({ ...words(line), ...target }) })) this.given.add(line.id);
      }
    });
  }

  /** The line is settled, here or over the link: the app lets go of it. */
  over(id: string): void {
    this.given.delete(id);
    if (nativeCan('texts')) sendNative({ t: 'texts', do: 'forget', ids: [id] });
  }

  private async take(items: readonly Item[]): Promise<void> {
    for (const { n, msg } of items) {
      if (msg.kind === 'row' && Array.isArray(msg.rows)) {
        const page = localPage();
        if (!page) return; // it stays with the app
        const rows = msg.rows as FeedRow[];
        await page.units.relayed(rows);
        for (const row of rows) if (row?.k === 'messages' && row.s) await this.arrived(lineOf(row.s));
      } else if (msg.kind === 'no' && typeof msg.id === 'string') {
        const line = await this.waits(msg.id);
        const no = { code: msg.code, message: typeof msg.message === 'string' ? msg.message : '', ...(msg.details === undefined ? {} : { details: msg.details }) };
        if (line) await this.outbox.refused(line, new RpcError(no as WorkforceErrorData));
      }
      sendNative({ t: 'texts', do: 'taken', names: [n] });
    }
  }

  private async waits(id: string): Promise<BoundLine | undefined> {
    const line = (await this.outbox.list()).find((one) => one.id === id && !one.refused), target = line && targetHere(line);
    return target && { ...line, ...target };
  }

  private async arrived(message: Message): Promise<void> {
    if (message.authorKind !== 'human' || message.state !== 'final') return;
    const line = await this.waits(message.id);
    // Under another number of its chat it waits: the link settles it.
    if (line && message.meta.chatRef === line.chatRef && message.conversationId === line.conversationId) this.outbox.settle(line, message);
  }
}
