// One side of a guest link at the meeting server: a disposable identity, never a company device, and the sealed channels
// it has there. The host's and the guest's side are the same here; what they say to each other is guest-link.ts.
// Frames are dealt with one after the other: a hook that waits for another frame's answer would wait forever.
// Owns: the connection, its sign-in and its end. Never: who may come in, what crosses a channel.
import { b64url, fromUtf8, readU32, utf8 } from '../../shared/bytes.js';
import { fingerprint, newDeviceKey, sign } from '../../shared/link/crypto.js';
import { boxText, helloText, newBox,                    } from '../../shared/link/seal.js';
import { Tunnel } from '../../shared/link/tunnel.js';
import { RELAY_WATCHDOG_MS } from '../../shared/model/relay.js';

                                           
                                
                                       
                                
                                           
                                       
               
 

/** Fresh keys for one session. */
export async function identity() {
  const device = await newDeviceKey();
  return { device, me: await fingerprint(device.pub), box: await newBox() };
}

/** `peers`: whom this side wants to reach; a host says `findable` instead, and names its guests as they come. */
export function endpoint(relay        , { device, me, box }                                      , seen                                        , on               ) {
  const channels = new Map                ();
  const ws = new WebSocket(relay);
  ws.binaryType = 'arraybuffer';
  let closed = false;
  let greeted = false;
  let live = false;
  const send = (frame        ) => { if (!closed && ws.readyState === 1) ws.send(JSON.stringify(frame)); };
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(watchdog);
    for (const wire of [...channels.values()]) wire.ended();
    channels.clear();
    ws.close();
    on.down();
  };
  let watchdog = setTimeout(close, 25_000);
  const beat = () => { clearTimeout(watchdog); if (!closed) watchdog = setTimeout(close, RELAY_WATCHDOG_MS); };

  async function receive(data                      ) {
    if (closed) return;
    if (live) beat();
    if (data instanceof ArrayBuffer) {
      const bytes = new Uint8Array(data);
      // Only a single sealed text frame, never raw tunnel binary.
      if (bytes[4] === 1) channels.get(readU32(bytes))?.receive(bytes);
      return;
    }
    const f = JSON.parse(data)        ;
    if (f.t === 'beat') return send({ t: 'beat' });
    if (f.t === 'challenge') {
      const signed = async (value        ) => b64url(await sign(device.privateKey, utf8(value)));
      return send({ t: 'hello', v: 1, pub: b64url(device.pub), sig: await signed(helloText(String(f.n))),
        box: box.pub, boxSig: await signed(boxText(box.pub)), ...seen });
    }
    if (f.t === 'ready') {
      if (f.fp !== me || greeted) return close();
      greeted = true;
      return on.ready();
    }
    if (f.t === 'closed') return channels.get(Number(f.tid))?.ended();
    return on.frame(f);
  }
  let queue = Promise.resolve();
  ws.onmessage = ({ data }) => { queue = queue.then(() => receive(data                        )).catch(close); };
  ws.onclose = ws.onerror = close;

  return {
    me, box, send, close,
    /** Connected for good: from now on the relay's beat keeps it. */
    live() { live = true; beat(); },
    tunnel(tid        , peer        , cipher               , got                       , ended            )                     {
      if (closed || channels.has(tid)) return undefined;
      const wire         = new Tunnel(tid, peer, {
        send(frame) { if (ws.bufferedAmount > 512_000) wire.close(); else ws.send(new Uint8Array(frame)); },
        close: () => send({ t: 'close', tid }),
      }, cipher);
      channels.set(tid, wire);
      wire.onClose(() => { channels.delete(tid); ended(); });
      wire.onMessage((bytes, text) => {
        if (!text || closed) return;
        let frame         ;
        try { frame = JSON.parse(fromUtf8(bytes)); } catch { return; }
        if (frame && typeof frame === 'object') got(frame        );
      });
      return wire;
    },
  };
}
