// Page code for test/native/hosted-rtc.test.mjs (F25 P3): the iPhone web app's own pairing and Connection (src/ui/hosted),
// bundled by the test with esbuild and run in real Chromium, reachable from the test as window.rtcTest. Besides the
// app's code it only reports: the way the page's frames take (Connection.via), how the last try ended, the status
// lines, and the page socket's opens and closes (identity-sync P8: the link's frames, no streams). The test's init script wraps RTCPeerConnection (window.__peers, __block).
// Owns: this bridge between the test and the page. Never: is part of the app.

import { Connection } from '../../../src/ui/hosted/connection.ts';
import { pairByCode, Pairing } from '../../../src/ui/hosted/pair.ts';
import type { Saved } from '../../../src/ui/hosted/store.ts';

let saved: Saved | undefined;
let connection: Connection | undefined;
const statuses: string[] = [];
const socketLog: string[] = [];

const api = {
  code: '',
  /** Joins the company `code` names (identity-sync P5: a Company ID or My ID of the PC under test). */
  async pair(relay: string, code: string): Promise<string> {
    const paired = await pairByCode({ relay, code, name: 'iPhone', pairing: new Pairing(), shown: (asked) => { api.code = asked.match; } });
    saved = { key: paired.key, deviceId: paired.deviceId, relay: paired.relay, pcs: paired.pcs, company: paired.company };
    return paired.deviceId;
  },
  /** A new Connection (a fresh page session: a new plan). */
  start(): void {
    connection?.stop();
    statuses.length = 0;
    connection = new Connection({ saved: saved!, status: (text) => statuses.push(text) });
    connection.start();
  },
  stop(): void { connection?.stop(); connection = undefined; },
  nudge(hiddenMs = 0): void { connection?.nudge(hiddenMs); },
  state() { return { via: connection?.via, last: connection?.lastRtc, statuses: [...statuses], sockets: [...socketLog] }; },
  /** One interface file through the page's current way (phone.uiPiece): its length, the way it took, the time. */
  async get(path: string) {
    const channel = await connection!.awaitChannel(15_000);
    if (!channel) throw new Error('no channel');
    const via = connection!.via;
    const started = performance.now();
    const piece = await connection!.link.call('phone.uiPiece', { path: path.replace(/^\//, ''), offset: 0 }) as { data: string; size: number };
    return { status: 200, length: piece.size, first: atob(piece.data).charCodeAt(0), via, ms: Math.round(performance.now() - started) };
  },
  /** The page's socket on the link's frames, reopened after each close like rpc.ts does. */
  socket(): void {
    const open = () => {
      const ws = connection!.link.socket();
      ws.onopen = () => { socketLog.push(`open ${connection?.via}`); };
      ws.onclose = () => { socketLog.push('close'); setTimeout(open, 100); };
    };
    open();
  },
};

(window as unknown as { rtcTest: typeof api }).rtcTest = api;
