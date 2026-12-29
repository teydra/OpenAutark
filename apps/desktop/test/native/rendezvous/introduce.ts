// Local test-only signalling: one SDP each way and no server socket.
import type { PcRtc } from '../../../src/runtime/devices/rendezvous/pc-rtc.ts';
import type { RtcSocket } from '../../../src/runtime/devices/rendezvous/rtc-socket.ts';

export function introduce(b?: PcRtc, from = '', accept?: (socket: RtcSocket, fp: string) => Promise<unknown>) {
  const offers: Array<{ sdp: string }> = [];
  const open = (sdp: string) => new Promise<string>((resolve, reject) => {
    offers.push({ sdp });
    if (!b) { reject(new Error('closed')); return; }
    b.answer(from, {
      sdp,
      reply: (answer) => { if (answer) resolve(answer); else reject(new Error('no direct path')); return true; },
      accept: (socket) => { if (accept) void accept(socket, from).catch(() => socket.close()); else socket.close(); },
    });
  });
  return { open, offers };
}
