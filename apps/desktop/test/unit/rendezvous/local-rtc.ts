// In-memory ordered channels replace only ICE/DTLS. Keep the real routing, framing and peer authentication.
import type { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import type { PcRtc } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import { RtcSocket, type DataChannelLike } from '../../../src/runtime/devices/rendezvous/rtc-socket.ts';

interface FakeChannel extends DataChannelLike { bufferedAmount: number; sent: Array<string | Buffer>; deliver(data: string | Buffer): void; closed: boolean; peer?: FakeChannel }

function fakeChannel(): FakeChannel {
  const messages: Array<(data: string | Buffer) => void> = [];
  const states: Array<(state: string) => void> = [];
  const channel: FakeChannel = {
    bufferedAmount: 0, sent: [], closed: false,
    send(data) { channel.sent.push(data); if (channel.peer) { const copy = typeof data === 'string' ? data : Buffer.from(data); queueMicrotask(() => channel.peer!.deliver(copy)); } },
    close() { if (channel.closed) return; channel.closed = true; for (const state of states) state('closed'); channel.peer?.close(); },
    onMessage: { subscribe: (listener) => { messages.push(listener); } },
    stateChanged: { subscribe: (listener) => { states.push(listener); } },
    deliver(data) { if (!channel.closed) for (const listener of messages) listener(data); },
  };
  return channel;
}

/** Two sockets over a connected pair of fake data channels. */
export function pair(): [RtcSocket, RtcSocket, FakeChannel, FakeChannel] {
  const a = fakeChannel();
  const b = fakeChannel();
  a.peer = b;
  b.peer = a;
  return [new RtcSocket(a), new RtcSocket(b), a, b];
}

// A synthetic SDP identifies the pending peer in this test, never any of its data.
export class LocalRtc implements Pick<PcRtc, 'dial' | 'answer' | 'stop'> {
  private next = 0;
  private offers = new Map<string, RtcSocket>();

  install(client: RelayClient): void {
    (client as unknown as { intros: { rtc: LocalRtc } }).intros.rtc = this;
  }

  async dial(offer: Parameters<PcRtc['dial']>[0], signal = new AbortController().signal): Promise<RtcSocket> {
    const [mine, theirs] = pair();
    const id = 'offer-' + ++this.next;
    this.offers.set(id, theirs);
    try {
      if (await offer(id, signal) !== 'answer-' + id || this.offers.has(id)) throw new Error('no direct path');
      return mine;
    } catch (error) {
      mine.close();
      throw error;
    } finally { this.offers.delete(id); }
  }

  answer(_fp: string, answer: Parameters<PcRtc['answer']>[1]): void {
    const socket = this.offers.get(answer.sdp);
    if (!socket) { answer.reply(); return; }
    this.offers.delete(answer.sdp);
    if (answer.reply('answer-' + answer.sdp)) answer.accept(socket);
    else socket.close();
  }

  stop(): void { for (const socket of this.offers.values()) socket.close(); this.offers.clear(); }
}
