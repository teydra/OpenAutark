// What a guest without the app can reach: its meeting's typed lines and nothing else. Two proofs: the code the guest page
// loads holds no way to the company (no RPC, store, session or runtime module), and a guest that speaks the app's own
// language over its sealed channel gets no answer from the host.
// Owns: these assertions only. Never: a real relay (helpers/guest-net.ts).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { GuestWire } from '../../../src/ui/meeting/guest-direct.ts';
import { hostGuests, joinAsGuest, type GuestLine } from '../../../src/ui/meeting/guest-link.ts';
import { guestNet } from '../../helpers/guest-net.ts';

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
      if (/^(?:preact(?:\/hooks)?|@noble\/.+)$/.test(spec) || spec.endsWith('.json')) continue; // shipped beside it (website/build.mjs)
      assert.ok(spec.startsWith('.'), `${name} loads ${spec}`);
      walk(path.resolve(path.dirname(file), spec));
    }
  };
  walk(path.join(src, entry));
  return [...seen].sort();
}

test('the guest page loads only the meeting\'s own modules, none that reaches the company', () => {
  const modules = loaded('ui/meeting/guest-page.ts');
  for (const name of modules) assert.doesNotMatch(name, /^runtime\/|^main\/|rpc|store|session/, name);
  const build = readFileSync(path.join(website, 'build.mjs'), 'utf8');
  const list = /for \(const module of \[([^\]]+)\]/.exec(build)![1];
  assert.deepEqual([...list.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort(), modules, 'the website ships exactly these');
});

test('a guest that asks the host for chats, files or settings gets nothing back', { timeout: 12_000 }, async (t) => {
  const net = guestNet(t);
  const sent: Array<{ wire: GuestWire; data: string }> = [];
  const send = GuestWire.prototype.send;
  GuestWire.prototype.send = function (this: GuestWire, data: string) { sent.push({ wire: this, data }); return send.call(this, data); };
  t.after(() => { GuestWire.prototype.send = send; });

  const link = Promise.withResolvers<string>();
  const hostLines: GuestLine[] = [];
  const host = await hostGuests({ ready: link.resolve, guests() {}, signal() {}, relay() {}, line(line) { hostLines.push(line); }, ended() {} }, net.pc().rpc, { door: 'meeting', make: true });
  net.closers.push(() => host.close());
  host.direct(true);
  const inside = Promise.withResolvers<void>();
  const first = Promise.withResolvers<void>();
  const marker = Promise.withResolvers<void>();
  const guest = await joinAsGuest({
    waiting() {}, inside: () => inside.resolve(), people() {}, recording() {}, relay() {}, signal() {}, ended() {}, trouble() {},
    line(line) { first.resolve(); if (line.text === 'marker') marker.resolve(); },
  }, { fragment: new URL(await link.promise).hash.slice(1), name: 'Jo' }, net.page());
  net.closers.push(() => guest.close());
  await inside.promise;
  assert.ok(guest.say('Hello'));
  const wire = sent.find((frame) => frame.data === JSON.stringify({ text: 'Hello' }))!.wire; // the guest's own end
  await first.promise; // the host's echo of it is through

  const from = sent.length;
  const raw: string[] = [
    ...['chats.list', 'chats.messages', 'files.read', 'settings.get', 'agents.list', 'secrets.list'].map((method, id) => JSON.stringify({ jsonrpc: '2.0', id, method, params: {} })),
    JSON.stringify({ t: 'hello', token: 'x' }), JSON.stringify({ subscribe: ['message.created'] }), JSON.stringify({ welcome: true }),
    JSON.stringify({ signal: { op: 'offer', sdp: 'v=0' } }), JSON.stringify({ people: [{ id: 'host-person', name: 'Host' }] }), JSON.stringify({ gone: 'ended' }), 'not json', '[]',
    JSON.stringify({ name: 'Host', text: 'I am the host' }),
    JSON.stringify({ text: 'marker' }),
  ];
  for (const frame of raw) wire.send(frame);
  await marker.promise;

  const answers = sent.slice(from).filter((frame) => frame.wire !== wire).map((frame) => JSON.parse(String(frame.data)) as unknown);
  const from0 = hostLines[0].from;
  const typed = ['I am the host', 'marker'].map((text) => ({ from: from0, name: 'Jo', text, guest: true }));
  assert.deepEqual(answers, typed, 'only the typed lines come back, under the guest\'s own name and marked as a guest\'s');
  assert.deepEqual(hostLines.slice(1), typed);
});
