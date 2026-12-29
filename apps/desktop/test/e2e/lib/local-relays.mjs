// The public relays of the app's own list (shared/link/find/relays-v1.json), played by one small server on this PC: a browser test
// sends its pages' sockets here (guest-rig.mjs), so nothing leaves the PC and the relays' bad days are the test's own.
//   const relays = await localRelays(); const guests = relays.side(); guests.cut(); guests.restore(); await relays.close();
// Owns: passing an event on to whoever asks for its topic at the same relay, a side that loses all of them. Never: a check of
// what is said (unit/link/find-*.test.ts), real relays.
import { createServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { Finder } from '../../../src/shared/link/find/finder.ts';
import hosts from '../../../src/shared/link/find/relays-v1.json' with { type: 'json' };

/** Whether a page's socket goes to one of the relays that ship. */
export const isRelay = (url) => hosts.includes(new URL(url).host);

export async function localRelays() {
  const server = createServer((_request, response) => response.end());
  const sockets = new WebSocketServer({ server });
  const open = new Set(); // { socket, host, side, asks: Map<request, topics> }
  const off = new Set();
  const ends = [];
  let sides = 0;

  sockets.on('connection', (socket, request) => {
    const { searchParams } = new URL(request.url, 'http://relay');
    const one = { socket, host: searchParams.get('host'), side: searchParams.get('side'), asks: new Map() };
    socket.on('error', () => undefined);
    if (off.has(one.side)) return socket.terminate();
    open.add(one);
    socket.on('close', () => open.delete(one));
    const say = (to, ...words) => to.socket.send(JSON.stringify(words));
    socket.on('message', (raw) => {
      const [what, about, ...filters] = JSON.parse(String(raw));
      if (what === 'REQ') { one.asks.set(about, new Set(filters.flatMap((filter) => filter['#p'] ?? []))); say(one, 'EOSE', about); }
      if (what === 'CLOSE') one.asks.delete(about);
      if (what !== 'EVENT') return;
      say(one, 'OK', about.id, true, '');
      const topic = about.tags.find(([name]) => name === 'p')?.[1];
      for (const other of open) if (other.host === one.host) for (const [ask, topics] of other.asks) if (topics.has(topic)) say(other, 'EVENT', ask, about);
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });

  return {
    /** One computer or phone: `at(host)` is its address of a relay; `cut()`: it loses all of them until `restore()`. */
    side() {
      const side = String(++sides);
      const at = (host) => `ws://127.0.0.1:${server.address().port}/?side=${side}&host=${host}`;
      return {
        at,
        cut() { off.add(side); for (const one of open) if (one.side === side) one.socket.terminate(); },
        restore() { off.delete(side); },
        /** What an app's runtime looks with, in this process. */
        finder() {
          const finder = new Finder({
            timers: { set: (run, ms) => setTimeout(run, ms).unref(), clear: clearTimeout },
            now: Date.now,
            date: async () => Math.floor(Date.now() / 1000),
            dial(host, on) {
              const socket = new WebSocket(at(host));
              socket.on('open', on.open);
              socket.on('message', (data) => on.text(String(data)));
              socket.on('close', on.close);
              socket.on('error', () => undefined);
              return { send: (text) => { if (socket.readyState === 1) socket.send(text); }, close: () => socket.terminate() };
            },
          }, hosts);
          ends.push(() => finder.stop());
          return finder;
        },
      };
    },
    async close() {
      for (const end of ends) end();
      for (const one of sockets.clients) one.terminate();
      await new Promise((resolve) => { server.close(resolve); });
    },
  };
}
