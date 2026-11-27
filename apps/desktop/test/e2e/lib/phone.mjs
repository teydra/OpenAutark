// Test helper for the e2e runs that drive the real interface in a browser (owner 27.11.2026: the PC serves data only; the
// phone app carries its interface). It plays the two parts of the phone app a browser cannot: the app's own interface –
// app/ui served on 127.0.0.1 with the SPA fallback – and its stream entrance, which passes the data paths (/ws, /rpc,
// /events, /files/, /sandbox/, /turn/) on to the runtime's port unchanged, upgrades included (apps/android
// relay/StreamProxy and runtime/devices/rendezvous/phone.ts do this through the encrypted channel). And a device token
// from the code Accept runs (runtime/pwa/service.ts pairPhone), written into the runtime's own database: the phone
// pairing by Remote ID through the meeting server is a phone app's crypto, which a test runtime cannot drive itself.
// Owns: these two test seams. Never: imported by src/, a port beyond 127.0.0.1, or a token in a log.

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bus } from '../../../src/runtime/bus.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import { mimeForPath } from '../../../src/shared/files/mime.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const UI = path.join(root, 'app', 'ui');
/** What the phone app passes on to a PC; everything else is the app's own interface. */
const DATA = /^\/(?:ws|rpc|events|files\/|sandbox\/|turn\/)/;

let keys = 0;

/**
 * Accepts a phone on the runtime in `dataDir` as Accept in Settings › Devices does (with `personId`: that person's phone)
 * and returns its token. The runtime reads its token rows and device rows from the database on every check.
 */
export function pairTestPhone(dataDir, { name = 'Test phone', personId } = {}) {
  const db = new Db(path.join(dataDir, 'workforce.db'));
  try {
    const n = ++keys;
    const publicKey = Buffer.alloc(32, n).toString('base64url');
    const id = `dev_e2ephone${String(n).padStart(4, '0')}${process.pid}`.slice(0, 40);
    const pwa = new PwaService({ db, clock: { now: () => Date.now() }, bus: new Bus(() => undefined) });
    return pwa.pairPhone({ id, name, publicKey, ...(personId ? { personId } : {}) });
  } finally {
    db.raw.close();
  }
}

/** Sends one UI file (index.html for an app route without an extension); false when there is none. */
async function sendUi(res, pathname) {
  let relative;
  try { relative = decodeURIComponent(pathname).replace(/^\/+/, '') || 'index.html'; } catch { return false; }
  if (relative.split('/').some((segment) => segment.startsWith('.'))) return false;
  let file = path.resolve(UI, relative);
  if (!file.startsWith(UI + path.sep) && file !== UI) return false;
  let info = await stat(file).catch(() => undefined);
  if (!info?.isFile() && !path.basename(relative).includes('.')) {
    file = path.join(UI, 'index.html');
    info = await stat(file).catch(() => undefined);
  }
  if (!info?.isFile()) return false;
  res.writeHead(200, { 'Content-Type': mimeForPath(file), 'Content-Length': String(info.size), 'Cache-Control': 'no-cache' });
  createReadStream(file).pipe(res);
  return true;
}

/**
 * The phone app's part on this machine: its interface at http://127.0.0.1:<port> (`port` 0 = any, a restart passes the old
 * one back so the page keeps its origin) and the data paths passed on to the runtime at `target()` (a function, so a
 * restarted runtime on another port is reached).
 */
export async function servePhone(target, { port = 0 } = {}) {
  const runtimePort = typeof target === 'function' ? target : () => target;
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://x').pathname;
    if (DATA.test(pathname)) {
      const forward = request({ host: '127.0.0.1', port: runtimePort(), method: req.method, path: req.url, headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(res);
      });
      forward.on('error', () => { if (!res.headersSent) res.writeHead(503).end(); else res.destroy(); }); // the PC is away
      req.pipe(forward);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    sendUi(res, pathname).then((sent) => { if (!sent) res.writeHead(404).end(); }, () => res.writeHead(500).end());
  });
  server.on('upgrade', (req, socket, head) => {
    const upstream = connect(runtimePort(), '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    const end = () => { socket.destroy(); upstream.destroy(); };
    upstream.on('error', end);
    socket.on('error', end);
    upstream.on('close', () => socket.destroy());
    socket.on('close', () => upstream.destroy());
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const chosen = server.address().port;
  return {
    port: chosen,
    url: `http://127.0.0.1:${chosen}`,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
