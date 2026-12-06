import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PHONE_FILE_CHUNK as CHUNK, phoneFileCopy } from '../../../src/runtime/phone/files.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

const signal = new AbortController().signal;
const pattern = randomBytes(CHUNK * 2 + 19);
const hash = createHash('sha256').update(pattern).digest('hex');
const folder = () => mkdtemp(join(tmpdir(), 'autark-android-files-'));

test('pull streams offsets, verifies the hash and refuses an existing destination', async () => {
  const dir = await folder();
  const offsets: number[] = [];
  let wrong = false;
  const receive = async (frame: Record<string, unknown>) => {
    if (frame.action === 'pull') return { size: pattern.length, offset: 0 };
    if (frame.action === 'finish') return { bytes: pattern.length, sha256: wrong ? 'bad' : hash };
    if (frame.action === 'abort') return {};
    const offset = Number(frame.offset);
    offsets.push(offset);
    const bytes = pattern.subarray(offset, offset + CHUNK);
    return { offset: offset + bytes.length, data: bytes.toString('base64') };
  };
  try {
    const local = join(dir, 'copy');
    const args = { action: 'pull' as const, path: 'DCIM/photo', local };
    assert.deepEqual(await phoneFileCopy(receive, args, signal), { path: args.path, local, bytes: pattern.length, sha256: hash });
    assert.deepEqual(offsets, [0, CHUNK, 2 * CHUNK]);
    assert.deepEqual(await readFile(local), pattern);
    await assert.rejects(() => phoneFileCopy(receive, args, signal), /already exists/);
    wrong = true;
    await assert.rejects(() => phoneFileCopy(receive, { ...args, local: join(dir, 'bad') }, signal), /SHA-256/);
    assert.deepEqual(await readdir(dir), ['copy']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('push sends ordered chunks and the source SHA-256', async () => {
  const dir = await folder();
  const local = join(dir, 'source');
  await writeFile(local, pattern);
  let offset = 0;
  try {
    const result = await phoneFileCopy(async (frame) => {
      if (frame.action === 'push') {
        assert.equal(frame.size, pattern.length);
        return { size: pattern.length, offset: 0 };
      }
      assert.equal(frame.offset, offset);
      if (frame.action === 'finish') {
        assert.equal(frame.sha256, hash);
        return { bytes: offset, sha256: hash };
      }
      const bytes = Buffer.from(String(frame.data), 'base64');
      assert.deepEqual(bytes, pattern.subarray(offset, offset + CHUNK));
      offset += bytes.length;
      return { offset };
    }, { action: 'push', path: 'Download/image', local }, signal);
    assert.equal(offset, pattern.length);
    assert.deepEqual(result, { path: 'Download/image', local, bytes: pattern.length, sha256: hash });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('passes the phone consent refusal through without leaving a partial destination', async () => {
  const dir = await folder();
  try {
    await assert.rejects(() => phoneFileCopy(async (frame) => {
      if (frame.action === 'abort') return {};
      throw new WorkforceError('unavailable', 'Files are off: ask the person to approve Shared files.');
    }, { action: 'pull', path: 'DCIM/image', local: join(dir, 'image') }, signal), /ask the person/);
    assert.deepEqual(await readdir(dir), []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('lists a bounded page with its cursor', async () => {
  const entries = [{ name: 'album', size: 0, modified: 600, isDir: true }];
  assert.deepEqual(await phoneFileCopy(async (frame) => {
    assert.deepEqual(frame, { action: 'list', path: '.', after: 'a' });
    return { entries, next: 'album' };
  }, { action: 'list', path: '.', after: 'a' }, signal), { entries, next: 'album' });
});

test('pull resumes the same destination after a relay quota close', async () => {
  const dir = await folder();
  const local = join(dir, 'copy');
  const args = { action: 'pull' as const, path: 'Download/movie', local };
  let fail = true;
  try {
    const receive = async (frame: Record<string, unknown>) => {
      if (frame.action === 'pull') {
        assert.equal(frame.offset, fail ? 0 : CHUNK);
        return { size: pattern.length, offset: frame.offset };
      }
      if (frame.action === 'pause') return {};
      if (frame.action === 'finish') return { bytes: pattern.length, sha256: hash };
      const offset = Number(frame.offset);
      if (fail && offset >= CHUNK) throw new WorkforceError('rate_limited', 'The meeting server reached its daily transfer limit.');
      const bytes = pattern.subarray(offset, offset + CHUNK);
      return { offset: offset + bytes.length, data: bytes.toString('base64') };
    };
    await assert.rejects(() => phoneFileCopy(receive, args, signal), /daily transfer limit.*Run the same copy/);
    const stages = await readdir(dir);
    assert.equal(stages.length, 1);
    assert.deepEqual(await readFile(join(dir, stages[0], 'copy.part')), pattern.subarray(0, CHUNK));
    fail = false;
    await phoneFileCopy(receive, args, signal);
    assert.deepEqual(await readFile(local), pattern);
    assert.deepEqual(await readdir(dir), ['copy']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('push resumes at the phone’s stored offset and hashes the entire source again', async () => {
  const dir = await folder();
  const local = join(dir, 'source');
  await writeFile(local, pattern);
  let interrupted = true, offset = 0, key: unknown;
  try {
    const send = async (frame: Record<string, unknown>) => {
      if (frame.action === 'push') {
        if (key) assert.equal(frame.resume, key); else key = frame.resume;
        return { size: pattern.length, offset };
      }
      if (frame.action === 'pause') return {};
      if (frame.action === 'finish') {
        assert.equal(frame.sha256, hash);
        return { bytes: offset, sha256: hash };
      }
      if (interrupted && offset) throw new WorkforceError('unavailable', 'Link disconnected.');
      assert.equal(frame.offset, offset);
      const bytes = Buffer.from(String(frame.data), 'base64');
      assert.deepEqual(bytes, pattern.subarray(offset, offset + CHUNK));
      offset += bytes.length;
      return { offset };
    };
    const args = { action: 'push' as const, path: 'Download/movie', local };
    await assert.rejects(() => phoneFileCopy(send, args, signal), /Copy stopped/);
    assert.equal(offset, CHUNK);
    interrupted = false;
    await phoneFileCopy(send, args, signal);
    assert.equal(offset, pattern.length);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
