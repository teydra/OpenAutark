// The web sockets of a page for the Finder (29.12.2026); the desktop app's own are in runtime/devices/lines.ts, a browser has no ping,
// so a dead line shows only when it is used: the page calls finder.renew() on `online` and when it becomes visible again.
// Owns: the browser's WebSocket as a line sees it. Never: which relay, or what is said.

import type { Socket, World } from './line.ts';

interface PageSocket {
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  send(text: string): void;
  close(): void;
}
type Page = { WebSocket: new (url: string) => PageSocket };

export const webDial: World['dial'] = (host, on): Socket => {
  const socket = new (globalThis as unknown as Page).WebSocket(`wss://${host}`);
  socket.onopen = () => on.open();
  socket.onmessage = ({ data }) => { if (typeof data === 'string') on.text(data); };
  socket.onclose = () => on.close();
  return { send: (text) => socket.send(text), close: () => socket.close() };
};
