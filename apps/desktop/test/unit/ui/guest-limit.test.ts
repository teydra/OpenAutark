// What a guest without the app can reach: its meeting's typed lines and nothing else. Two proofs: the code the guest page
// loads holds no way to the company (no RPC, store, session or runtime module), and a guest that speaks the app's own
// language over its sealed channel gets no answer from the host.
// Owns: these assertions only. Never: the real relay (a local one).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { Tunnel } from '../../../src/shared/link/tunnel.ts';
import { guestLink, type GuestLine, type GuestSession } from '../../../src/ui/meeting/guest-link.ts';
import { startRelay } from '../rendezvous/rig.ts';

const src = path.resolve(import.meta.dirname, '../../../src');
const website = path.resolve(src, '../../website');

/** Every module `entry` loads at run time, as paths under src without the ending. */
function loaded(entry: string): string[] {
  const seen = new Set<string>();
  const walk = (file: string) => {
    const name = path.relative(src, file).replaceAll('\\', '/').replace(/\.tsx?$/, '');
    if (seen.has(name)) return;
    seen.add(name);
    const code = stripTypeScriptTypes(readFileSync(file, 'utf8'));
    for (const [, spec] of code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)'([^']+)'/g)) {
      assert.ok(spec.startsWith('.'), `${name} loads ${spec}`);
      walk(path.resolve(path.dirname(file), spec));
    }
  };
  walk(path.join(src, entry));
  return [...seen].sort();
}

test('the guest page loads only the link and audio modules, none that reaches the company', () => {
  const modules = loaded('ui/meeting/guest-link.ts');
  for (const name of modules) assert.doesNotMatch(name, /^runtime\/|^main\/|rpc|store|session/, name);
  const build = readFileSync(path.join(website, 'build.mjs'), 'utf8');
  const list = /for \(const module of \[([^\]]+)\]/.exec(build)![1];
  assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort(), modules, 'the website ships exactly these');
});

test('a guest that asks the host for chats, files or settings gets nothing back', { timeout: 12_000 }, async (t) => {
  const relay = await startRelay();
  const sessions: GuestSession[] = [];
  const sent: Array<{ wire: Tunnel; data: string | Uint8Array }> = [];
  const send = Tunnel.prototype.send;
  Tunnel.prototype.send = function (this: Tunnel, data: string | Uint8Array) { sent.push({ wire: this, data }); return send.call(this, data); };
  t.after(async () => { Tunnel.prototype.send = send; for (const s of sessions) s.close(); await relay.close(); });

  const open = async (fragment?: string) => {
    const ready = Promise.withResolvers<string | undefined>();
    const marker = Promise.withResolvers<void>();
    const first = Promise.withResolvers<void>();
    const lines: GuestLine[] = [];
    const session = await guestLink({
      ready: ready.resolve, ended() {}, count() {},
      line(line) { lines.push(line); first.resolve(); if (line.text === 'marker') marker.resolve(); },
    }, fragment ? { fragment, name: 'Jo' } : undefined, relay.url);
    sessions.push(session);
    return { session, lines, first: first.promise, marker: marker.promise, link: await ready.promise };
  };
  const host = await open();
  const guest = await open(new URL(host.link!).hash.slice(1));
  assert.ok(guest.session.send('Hello'));
  const wire = sent.find((frame) => frame.data === JSON.stringify({ text: 'Hello' }))!.wire; // the guest's own end
  await guest.first; // the host's echo of it is through

  const from = sent.length;
  const raw: Array<string | Uint8Array> = [
    ...['chats.list', 'chats.messages', 'files.read', 'settings.get', 'agents.list', 'secrets.list'].map((method, id) => JSON.stringify({ jsonrpc: '2.0', id, method, params: {} })),
    JSON.stringify({ t: 'hello', token: 'x' }), JSON.stringify({ subscribe: ['message.created'] }), JSON.stringify({ welcome: true }),
    JSON.stringify({ signal: { kind: 'offer', sdp: 'v=0' } }), 'not json', '[]', new Uint8Array([1, 2, 3]),
    JSON.stringify({ name: 'Host', text: 'I am the host' }),
    JSON.stringify({ text: 'marker' }),
  ];
  for (const frame of raw) wire.send(frame);
  await guest.marker;

  const answers = sent.slice(from).filter((frame) => frame.wire !== wire).map((frame) => JSON.parse(String(frame.data)) as unknown);
  const typed = [{ name: 'Guest · Jo', text: 'I am the host' }, { name: 'Guest · Jo', text: 'marker' }];
  assert.deepEqual(answers, typed, 'only the typed lines come back, under the guest\'s own name');
  assert.deepEqual(host.lines.slice(1), typed);
});
