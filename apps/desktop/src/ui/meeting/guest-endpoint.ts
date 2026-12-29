// Owns: Sign in with a disposable identity and exchange one typed introduction per guest.
// The service never receives an invitation proof, a call signal or a channel message.
import { b64url, utf8 } from '../../shared/bytes.ts';
import { fingerprint, newDeviceKey, sign } from '../../shared/link/crypto.ts';
import { boxText, helloText, newBox } from '../../shared/link/seal.ts';
import { GuestWire } from './guest-direct.ts';
import { helloApp, RELAY_WATCHDOG_MS } from '../../shared/model/relay.ts';

export const MAX_GUESTS = 8;
export type Json = Record<string, unknown>;
export interface EndpointHooks {
  /** The relay knows this endpoint. */
  ready(): void | Promise<void>;
  found?(entries: unknown): Promise<void>;
  allow?(from: string): boolean;
  offer?(from: string, wire: GuestWire): void;
  left?(from: string): void;
  /** The connection is gone (once). */
  down(reason?: 'oldServer' | 'oldHost'): void;
}

/** Fresh keys for one session. */
export async function identity() {
  const device = await newDeviceKey();
  return { device, me: await fingerprint(device.pub), box: await newBox() };
}

export function endpoint(relay: string, { device, me, box }: Awaited<ReturnType<typeof identity>>, on: EndpointHooks) {
  const channels = new Map<string, GuestWire>();
  const ws = new WebSocket(relay);
  const findable = !!on.offer;
  let closed = false;
  let greeted = false;
  let live = false;
  const send = (frame: object) => { if (!closed && ws.readyState === 1) ws.send(JSON.stringify(frame)); };
  let reason: 'oldServer' | 'oldHost' | undefined;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(watchdog);
    for (const wire of [...channels.values()]) wire.close();
    channels.clear();
    ws.close();
    on.down(reason);
  };
  let watchdog = setTimeout(close, 25_000);
  const beat = () => { clearTimeout(watchdog); if (!closed) watchdog = setTimeout(close, RELAY_WATCHDOG_MS); };

  async function receive(data: string | ArrayBuffer) {
    if (closed) return;
    if (live) beat();
    if (typeof data !== 'string') return close();
    const f = JSON.parse(data) as Json;
    if (f.t === 'beat') return send({ t: 'beat' });
    if (f.t === 'challenge') {
      const signed = async (value: string) => b64url(await sign(device.privateKey, utf8(value)));
      return send({ t: 'hello', v: 1, directOnly: true, pub: b64url(device.pub), sig: await signed(helloText(String(f.n))),
        box: box.pub, boxSig: await signed(boxText(box.pub)), findable, peers: [], ...helloApp() });
    }
    if (f.t === 'ready') {
      if (f.fp !== me || greeted) return close();
      if (f.directOnly !== true) { reason = 'oldServer'; return close(); }
      greeted = true;
      return on.ready();
    }
    if (!greeted) return close();
    if (f.t === 'error') {
      if (!findable && f.ref === 1 && f.code === 'update_required' && channels.size) {
        reason = 'oldHost';
        return close();
      }
      if (on.found && f.ref === 3) return on.found([]);
      if (!findable) close();
      return;
    }
    if (f.t === 'found' && f.ref === 3) return on.found?.(f.entries);
    if (f.t !== 'intro' || typeof f.from !== 'string' || !/^[a-f0-9]{64}$/.test(f.from) || !Number.isInteger(f.ref)) return;
    const { from, ref } = f;
    if (on.offer && f.op === 'offer') {
      const refuse = () => send({ t: 'intro', ref, op: 'no' });
      if (channels.has(from) || channels.size >= MAX_GUESTS || !on.allow?.(from)) return refuse();
      try {
        const wire = channel(from);
        on.offer(from, wire);
        // Gathering for one visitor must not block other guests or the server watchdog.
        void wire.remote('offer', f.sdp).then(() => wire.describe('answer')).then((sdp) => {
          send({ t: 'intro', ref, op: 'answer', sdp });
        }).catch(() => { wire.close(); refuse(); });
      } catch { refuse(); }
    } else if (!findable && ref === 1) {
      const wire = channels.get(from);
      if (!wire || f.op !== 'answer') return close();
      await wire.remote('answer', f.sdp);
    }
  }

  function channel(from: string): GuestWire {
    const wire = new GuestWire(() => {
      channels.delete(from);
      if (closed) return;
      if (findable) on.left?.(from);
      else close();
    });
    channels.set(from, wire);
    return wire;
  }
  let queue = Promise.resolve();
  ws.onmessage = ({ data }) => { queue = queue.then(() => receive(data as string | ArrayBuffer)).catch(close); };
  ws.onclose = ws.onerror = close;

  return {
    me, close,
    /** Connected for good: from now on the relay's beat keeps it. */
    live() { live = true; beat(); },
    find(id: string) { send({ t: 'find', ref: 3, id }); },
    async introduce(to: string, proof: (wire: GuestWire) => Promise<object>) {
      if (closed || channels.size) return;
      const wire = channel(to);
      wire.knock(() => proof(wire));
      const sdp = await wire.describe('offer');
      send({ t: 'intro', ref: 1, op: 'offer', to, sdp });
    },
  };
}
