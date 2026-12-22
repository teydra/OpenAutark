// Stanislaus 21.12.2026, one picture in all his companies: a company that names the person's picture without its bytes
// takes them from another company of the same person on this PC – never from another person's, never other bytes – and
// the profile's thumbnail says which picture it was made from, so a slow window cannot put an older one back.
// Owns: these assertions, on made-up companies in a temp folder. Never: a real company or its files.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blobParts } from '../../../src/shared/files/serving.ts';
import { REMOVED_FILE } from '../../../src/shared/model/companies.ts';
import { pictureFromSibling, startOwnPicture } from '../../../src/runtime/root/own-picture.ts';
import { localProfile, profileLogins, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-own-picture-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

/** Companies 1..n of one PC, company i named names[i-1], each bound to its person once started. */
function pc(label: string, names: string[]) {
  const first = path.join(tmp, label, 'Autark');
  const companies = { first, dir: first + ' Companies' };
  const company = (n: number) => ({ dataDir: n === 1 ? first : path.join(companies.dir, `company-${n}`), companies });
  for (const [i, name] of names.entries()) {
    mkdirSync(company(i + 1).dataDir, { recursive: true });
    writeFileSync(path.join(company(i + 1).dataDir, 'settings.json'), JSON.stringify({ profile: { name } }));
  }
  for (const n of names.keys()) profileLogins(company(n + 1));
  /** Puts bytes in company n's blobs under `id` (their own hash unless another id is named). */
  const blob = (n: number, bytes: Uint8Array, id = sha(bytes)) => {
    const file = path.join(company(n).dataDir, 'blobs', ...blobParts(id));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    return id;
  };
  return { company, blob };
}
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A made-up picture: a PNG's signature, then `text`. */
const bytes = (text: string) => new Uint8Array([...PNG, ...new TextEncoder().encode(text)]);

test('the picture comes from another company of the same person, only as the same bytes', async () => {
  const p = pc('same', ['Alex Lane', 'Alex Lane', 'Kim', 'Alex Lane']);
  assert.equal(localProfile(p.company(1))!.id, localProfile(p.company(2))!.id, 'one person');
  const picture = bytes('picture of Alex');
  const id = p.blob(2, picture);
  assert.deepEqual(await pictureFromSibling(p.company(1), id), picture);
  assert.equal(await pictureFromSibling(p.company(1), 'f'.repeat(64)), undefined, 'a file no company has');
  assert.equal(await pictureFromSibling(p.company(1), 'not-an-id'), undefined);

  const kims = p.blob(3, bytes('picture of Kim'));
  assert.equal(await pictureFromSibling(p.company(1), kims), undefined, 'another person\'s company keeps its files');
  const forged = p.blob(4, bytes('other bytes'), 'e'.repeat(64));
  assert.equal(await pictureFromSibling(p.company(1), forged), undefined, 'bytes whose hash is not the id are not the picture');
  const text = new TextEncoder().encode('not a picture, a note of Alex');
  assert.equal(await pictureFromSibling(p.company(1), p.blob(2, text)), undefined, 'review 907: a picture only, never another kind of file');
  writeFileSync(path.join(p.company(2).dataDir, REMOVED_FILE), '{}');
  assert.equal(await pictureFromSibling(p.company(1), id), undefined, 'a removed company gives nothing');
});

test('review 907: a copy that found no bytes is tried again by the timer, a bounded number of times, without a restart', async () => {
  const p = pc('later', ['Alex Lane', 'Alex Lane', 'Alex Lane']);
  const picture = bytes('picture of Alex, later');
  const id = sha(picture);
  const rows = new Map<string, Uint8Array>();
  let changed = () => {};
  const off = startOwnPicture({
    app: p.company(1),
    files: { get: (fileId) => rows.has(fileId) ? { id: fileId } as never : undefined, put: async (data) => { const ref = sha(data); rows.set(ref, data); return { id: ref } as never; } },
    settings: { get: () => ({ profile: { avatarFileId: id } }) as never },
    bus: { on: (_event, listener) => { changed = listener; return () => { changed = () => {}; }; } },
    log: { info() {}, warn() {} },
    retryMs: [60, 60, 60, 60, 60],
  });
  const settle = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
  await settle();
  assert.equal(rows.size, 0, 'no company has the bytes yet');
  for (let i = 0; i < 5; i += 1) changed(); // a burst of settings changes does not use the tries up
  await settle();
  assert.equal(rows.size, 0);
  p.blob(2, picture); // the other company's file arrives from another PC
  await settle(450);
  assert.deepEqual(rows.get(id), picture, 'taken by the retry, no restart needed');
  off();

  const q = pc('never', ['Alex Lane', 'Alex Lane']);
  let reads = 0;
  const stop = startOwnPicture({
    app: q.company(1),
    files: { get: () => undefined, put: async () => { throw new Error('not reached'); } },
    settings: { get: () => { reads += 1; return { profile: { avatarFileId: 'c'.repeat(64) } } as never; } },
    bus: { on: () => () => {} },
    log: { info() {}, warn() {} },
    retryMs: [10, 10],
  });
  await settle(120);
  assert.equal(reads, 3, 'the first try and two retries, then not before the next start');
  stop();
});

test('a company that names the picture without its bytes stores them once; one that has them leaves them', async () => {
  const p = pc('start', ['Alex Lane', 'Alex Lane']);
  const picture = bytes('picture of Alex, 2');
  const id = p.blob(2, picture);
  let avatarFileId: string | undefined;
  const rows = new Map<string, Uint8Array>();
  const puts: string[] = [];
  let changed = () => {};
  const off = startOwnPicture({
    app: p.company(1),
    files: { get: (fileId) => rows.has(fileId) ? { id: fileId } as never : undefined, put: async (data) => { const ref = sha(data); rows.set(ref, data); puts.push(ref); return { id: ref } as never; } },
    settings: { get: () => ({ profile: { avatarFileId } }) as never },
    bus: { on: (_event, listener) => { changed = listener; return () => { changed = () => {}; }; } },
    log: { info() {}, warn() {} },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  await settle();
  assert.deepEqual(puts, [], 'no picture named, nothing taken');
  avatarFileId = id;
  changed();
  changed(); // a second change while the first one runs
  await settle();
  assert.deepEqual(puts, [id], 'taken once');
  assert.deepEqual(rows.get(id), picture);
  changed();
  await settle();
  assert.deepEqual(puts, [id], 'a picture it has is not taken again');
  off();
});

test('the profile\'s thumbnail keeps the picture it was made from; one of an older picture does not replace it', async () => {
  const p = pc('thumb', ['Alex Lane', 'Alex Lane']);
  const [older, current] = ['a'.repeat(64), 'b'.repeat(64)];
  saveProfile(p.company(1), 'Alex Lane', 'data:image/jpeg;base64,AAAA', current);
  assert.equal(localProfile(p.company(2))!.photoOf, current, 'in every company of the profile');
  saveProfile(p.company(1), 'Alex L.');
  assert.deepEqual([localProfile(p.company(2))!.photo, localProfile(p.company(2))!.photoOf], ['data:image/jpeg;base64,AAAA', current], 'a rename keeps both');
  saveProfile(p.company(1), 'Alex L.', 'data:image/jpeg;base64,BBBB');
  assert.equal(localProfile(p.company(2))!.photoOf, undefined, 'a photo picked by hand was made from no picture');
  saveProfile(p.company(1), 'Alex L.', 'data:image/jpeg;base64,BBBB', 'no file id');
  assert.equal(localProfile(p.company(2))!.photoOf, undefined);

  const names: unknown[] = [];
  const run = (params: object) => createHandlerTable().get('profiles.save')!.handler(params as never, {
    scope: { kind: 'owner', person: true, desktop: true },
    services: { host: { app: p.company(2) }, settings: { get: () => ({ profile: { avatarFileId: current } }), update: (patch: unknown) => { names.push(patch); } } },
  } as never);
  await run({ name: 'Alex L.', photo: 'data:image/jpeg;base64,CCCC', photoOf: current });
  assert.deepEqual([localProfile(p.company(1))!.photo, localProfile(p.company(1))!.photoOf], ['data:image/jpeg;base64,CCCC', current]);
  await run({ name: 'Alex Lane', photo: 'data:image/jpeg;base64,DDDD', photoOf: older });
  assert.deepEqual([localProfile(p.company(1))!.name, localProfile(p.company(1))!.photo, localProfile(p.company(1))!.photoOf], ['Alex Lane', 'data:image/jpeg;base64,CCCC', current], 'the name is saved, the older picture\'s thumbnail is not');

  // Renamed in one company; the window of another one, which still lists the old name, then saves its new thumbnail.
  names.length = 0;
  saveProfile(p.company(1), 'Alexandra Lane');
  await run({ photo: 'data:image/jpeg;base64,EEEE', photoOf: current });
  assert.deepEqual([localProfile(p.company(1))!.name, localProfile(p.company(1))!.photo], ['Alexandra Lane', 'data:image/jpeg;base64,EEEE'], 'the new name stays');
  await run({ photo: 'data:image/jpeg;base64,FFFF', photoOf: older });
  await run({ photo: null });
  assert.deepEqual([localProfile(p.company(1))!.name, localProfile(p.company(1))!.photo], ['Alexandra Lane', undefined], 'nor does a late or a removed picture bring the old one back');
  assert.deepEqual(names, [], 'and no company\'s settings get a name');
});
