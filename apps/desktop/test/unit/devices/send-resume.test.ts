// R46 (devices/send-resume.ts, send-file.ts, receive-file.ts): a link that drops mid-transfer no longer ends it. The
// sender waits for the link, asks the receiver how much it holds and goes on from there; a piece written there whose
// answer was lost is not sent twice; a last piece or a folder's end whose answer was lost does not land a second copy;
// the whole file's sha256 is checked there; a link that stays away (or a receiver too old to go on) ends it with how far
// it got and nothing kept. A real Bus, both "PCs" on one temp disk, a link that drops on cue.
// Owns: these assertions only. Never: a real mesh or sockets.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Bus } from '../../../src/runtime/bus.ts';
import { sizeText } from '../../../src/runtime/devices/landing.ts';
import { sendFile } from '../../../src/runtime/devices/send-file.ts';
import { dropIdle, receivePiece } from '../../../src/runtime/devices/receive-file.ts';
import { RESUME_MS } from '../../../src/runtime/devices/send-resume.ts';
import { LINK_DROPPED } from '../../../src/runtime/devices/rpc-peer.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const MiB = 1024 * 1024;
type Out = { ok?: boolean; path?: string; files?: number; bytes?: number; resumed?: number };
const outOf = (output: unknown): Out => JSON.parse((output as { content: Array<{ text: string }> }).content[0].text) as Out;
type Call = Record<string, unknown>;
/** When a call meets the link: `before` – it never arrives; `after` – it ran there, its answer is lost. */
type Drop = (call: Call, n: number) => 'before' | 'after' | undefined;

const unreachable = () => new WorkforceError('unavailable', 'Tower is not reachable (last seen just now).', { details: { deviceId: 'dev_tower', reachable: false } });

function pcs(t: { after(fn: () => void): void }, drop: Drop, opts: { comesBack?: boolean; receiver?: (params: Call) => Promise<unknown> } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-resume-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const here = path.join(dir, 'here');
  const there = path.join(dir, 'there');
  mkdirSync(here, { recursive: true });
  mkdirSync(path.join(there, 'workspace'), { recursive: true });
  const tower = { paths: { workspace: path.join(there, 'workspace') }, devices: { self: () => ({ id: 'dev_tower', name: 'Tower' }), list: () => [{ id: 'dev_me', name: 'Notebook' }] } } as never;
  const bus = new Bus((error) => { throw error; });
  const calls: Call[] = [];
  let online = true;
  const services = {
    bus,
    paths: { workspace: here, data: dir },
    devices: {
      self: () => ({ id: 'dev_me', name: 'Notebook' }),
      list: () => [{ id: 'dev_me', name: 'Notebook', kind: 'pc', status: 'online', self: true, n: 1 }, { id: 'dev_tower', name: 'Tower', kind: 'pc', status: 'online', n: 2 }],
      online: () => online,
      call: async (_id: string, _method: string, params: Call) => {
        calls.push(params);
        const begin = params.begin as { from?: string } | undefined;
        if (begin?.from) begin.from = path.join(dir, 'mirror'); // Tower lacks the sender's folder: its inbox
        if (!online) throw unreachable();
        const when = params.abort ? undefined : drop(params, calls.length);
        const goDown = () => {
          online = false;
          if (opts.comesBack !== false) setImmediate(() => { online = true; bus.emit('device.upserted', { id: 'dev_tower', name: 'Tower', kind: 'pc', status: 'online' } as never); });
        };
        if (when === 'before') { goDown(); throw unreachable(); }
        const answer = await (opts.receiver ?? ((p: Call) => receivePiece(tower, p, 'dev_me')))(params);
        if (when === 'after') { goDown(); throw new WorkforceError('unavailable', LINK_DROPPED); }
        return answer;
      },
    },
  };
  const ctx = { services, agent: { id: 'ag_a', name: 'A' }, runId: 'run', mode: 'general', signal: new AbortController().signal, status: () => undefined } as never;
  const send = async (file: string) => outOf(await sendFile.run({ to: 2, path: file }, ctx));
  return { here, inbox: path.join(there, 'workspace', 'inbox', 'Notebook'), calls, send, ctx, tower };
}

const bytes = (n: number, seed = 7) => { const out = Buffer.alloc(n); for (let i = 0; i < n; i++) out[i] = (i * 31 + seed) & 255; return out; };
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** The link drops once, at the first piece (of `rel`) that starts at `from` or later: how large pieces are depends on how long the last ones took. */
function cutAt(from: number, when: 'before' | 'after', rel?: string) {
  const cut: { call?: Call; drop: Drop } = { drop: (call) => {
    if (cut.call || typeof call.offset !== 'number' || call.offset < from || (rel && call.rel !== rel)) return undefined;
    cut.call = call;
    return when;
  } };
  return cut;
}

/** What went over, piece by piece: each starts where the one before it ended, none is larger than 1 MiB, and together they are `data`. */
function wholeOnce(calls: readonly Call[], data: Buffer): void {
  let at = 0;
  for (const call of calls) {
    if (typeof call.offset !== 'number') continue;
    const piece = Buffer.from(call.dataBase64 as string, 'base64');
    assert.equal(call.offset, at, 'no byte twice, none left out');
    assert.ok(piece.length <= MiB, 'a piece is at most 1 MiB');
    assert.ok(piece.equals(data.subarray(at, at + piece.length)));
    at += piece.length;
  }
  assert.equal(at, data.length);
}

test('a piece that arrived but whose answer was lost: the sender asks, goes on after it, and the file is whole', async (t) => {
  const cut = cutAt(MiB, 'after');
  const pc = pcs(t, cut.drop);
  const data = bytes(3 * MiB + 17);
  writeFileSync(path.join(pc.here, 'big.bin'), data);
  const out = await pc.send(path.join(pc.here, 'big.bin'));
  assert.equal(out.ok, true);
  assert.equal(cut.call?.last, false, 'the link dropped in the middle of the file');
  assert.equal(out.resumed, 1);
  assert.equal(sha(readFileSync(out.path!)), sha(data));
  const resumes = pc.calls.filter((call) => call.resume === true);
  assert.equal(resumes.length, 1);
  wholeOnce(pc.calls, data);
  assert.equal(pc.calls.at(-1)!.sha256, sha(data), 'the last piece carries the whole file\'s sha256');
});

test('a piece that never arrived: the sender waits for the PC to come online and sends it again', async (t) => {
  const cut = cutAt(MiB, 'before');
  const pc = pcs(t, cut.drop);
  const data = bytes(3 * MiB, 3);
  writeFileSync(path.join(pc.here, 'big.bin'), data);
  const out = await pc.send(path.join(pc.here, 'big.bin'));
  assert.equal(sha(readFileSync(out.path!)), sha(data));
  assert.equal(pc.calls.filter((call) => call.offset === cut.call!.offset).length, 2, 'the lost piece went again');
  wholeOnce(pc.calls.filter((call) => call !== cut.call), data);
  assert.deepEqual(readdirSync(pc.inbox), ['big.bin'], 'no part file left');
});

test('the last piece landed but its answer was lost: the resume learns where it is, no second copy', async (t) => {
  let dropped = false;
  const pc = pcs(t, (call) => (!dropped && call.last === true ? (dropped = true, 'after') : undefined));
  writeFileSync(path.join(pc.here, 'small.txt'), 'hello');
  const out = await pc.send(path.join(pc.here, 'small.txt'));
  assert.equal(out.path, path.join(pc.inbox, 'small.txt'));
  assert.deepEqual(readdirSync(pc.inbox), ['small.txt']);
});

test('a folder: drops inside its second file and at its end still give one whole folder', async (t) => {
  const cut = cutAt(MiB / 2, 'after', 'b.bin');
  let ended = false;
  const pc = pcs(t, (call, n) => (call.done && !ended ? (ended = true, 'after') : cut.drop(call, n)));
  const root = path.join(pc.here, 'Project');
  mkdirSync(path.join(root, 'empty'), { recursive: true });
  writeFileSync(path.join(root, 'a.txt'), 'top');
  const b = bytes(2 * MiB + 5, 9);
  writeFileSync(path.join(root, 'b.bin'), b);
  const out = await pc.send(root);
  assert.equal(out.path, path.join(pc.inbox, 'Project'));
  assert.equal(out.files, 2);
  assert.deepEqual([cut.call?.last, ended], [false, true], 'both drops happened');
  assert.equal(out.resumed, 2);
  wholeOnce(pc.calls.filter((call) => call.rel === 'b.bin'), b);
  assert.equal(sha(readFileSync(path.join(out.path!, 'b.bin'))), sha(b));
  assert.deepEqual(readdirSync(pc.inbox), ['Project'], 'no " (2)", no working folder');
});

test('a link that stays away ends it with how far it got, and nothing is kept there', async (t) => {
  const cut = cutAt(MiB, 'before');
  const pc = pcs(t, cut.drop, { comesBack: false });
  writeFileSync(path.join(pc.here, 'big.bin'), bytes(3 * MiB));
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const sending = Promise.resolve(sendFile.run({ to: 2, path: path.join(pc.here, 'big.bin') }, pc.ctx));
    let settled = false;
    const result = sending.then(() => 'sent', (error: unknown) => error).finally(() => { settled = true; });
    // the sender reads its file and dials on real I/O first: keep turning the clock until it gave up
    for (let i = 0; !settled && i < 20_000; i++) { await new Promise((resolve) => setImmediate(resolve)); mock.timers.tick(RESUME_MS / 20); }
    const error = await result;
    assert.ok(error instanceof WorkforceError, String(error));
    assert.equal(error.message, `The link to Tower dropped after ${sizeText(cut.call!.offset as number)} of 3 MB of big.bin, and did not come back within 4 minutes; Tower keeps nothing of it – send it again.`);
    assert.equal(error.details?.reachable, false, 'the registry notes a wake for when Tower is back');
  } finally { mock.timers.reset(); }
  assert.equal(pc.calls.at(-1)!.abort, true, 'the receiver is told to drop it');
  // the abort could not reach Tower (the link stayed away): only its hidden part file is there, never the final name
  assert.deepEqual(readdirSync(pc.inbox).filter((name) => !/^\.[0-9a-f-]{36}\.part$/.test(name)), [], 'no half file under big.bin');
  assert.equal(await dropIdle(pc.tower, 0), 1, 'Tower drops the idle transfer by itself');
  assert.deepEqual(readdirSync(pc.inbox), [], 'and its part file with it');
});

test('a resume never writes into a file that was at the target before: it lands as " (2)", the old file untouched', async (t) => {
  const cut = cutAt(MiB / 2, 'after');
  const pc = pcs(t, cut.drop);
  mkdirSync(pc.inbox, { recursive: true });
  writeFileSync(path.join(pc.inbox, 'big.bin'), 'old file there');
  const data = bytes(2 * MiB + 3, 5);
  writeFileSync(path.join(pc.here, 'big.bin'), data);
  const out = await pc.send(path.join(pc.here, 'big.bin'));
  assert.equal(cut.call?.last, false);
  assert.equal(out.resumed, 1);
  assert.equal(out.path, path.join(pc.inbox, 'big (2).bin'));
  assert.equal(sha(readFileSync(out.path!)), sha(data));
  assert.equal(readFileSync(path.join(pc.inbox, 'big.bin'), 'utf8'), 'old file there');
  assert.deepEqual(readdirSync(pc.inbox).sort(), ['big (2).bin', 'big.bin']);
});

test('a receiver too old to resume: the give-up says so', async (t) => {
  const cut = cutAt(MiB / 2, 'after');
  const old = async (params: Call) => {
    if (params.resume === true) throw new WorkforceError('bad_request', 'A file piece needs offset and dataBase64.');
    return { ok: true };
  };
  const pc = pcs(t, cut.drop, { receiver: old });
  writeFileSync(path.join(pc.here, 'big.bin'), bytes(2 * MiB + 1));
  const error = await pc.send(path.join(pc.here, 'big.bin')).then(() => undefined, (caught: Error) => caught);
  const got = sizeText(cut.call!.offset as number);
  assert.ok(error?.message.includes(`dropped after ${got} of 2 MB of big.bin, and Tower runs an older Autark that cannot go on with a transfer`), String(error));
});

test('the receiver: other bytes than the sha256 says keep nothing; a resume waits for a piece still being written', async (t) => {
  const pc = pcs(t, () => undefined);
  const id = '55555555-5555-4555-8555-555555555555';
  await receivePiece(pc.tower, { id, begin: { name: 'x.bin', folder: false, agentId: 'ag_a' } }, 'dev_me');
  await assert.rejects(receivePiece(pc.tower, { id, offset: 0, dataBase64: Buffer.from('abc').toString('base64'), last: true, sha256: sha(Buffer.from('abd')) }, 'dev_me'), /x\.bin arrived with other bytes than were sent \(sha256\); nothing of it was kept\./);
  assert.deepEqual(readdirSync(pc.inbox), []);
  const next = '66666666-6666-4666-8666-666666666666';
  await receivePiece(pc.tower, { id: next, begin: { name: 'y.bin', folder: false, agentId: 'ag_a' } }, 'dev_me');
  const writing = receivePiece(pc.tower, { id: next, offset: 0, dataBase64: bytes(MiB).toString('base64'), last: false }, 'dev_me');
  const asked = await receivePiece(pc.tower, { id: next, resume: true }, 'dev_me');
  await writing;
  assert.equal(asked.have, MiB, 'the piece on its way is counted');
});
