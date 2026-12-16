// No policy mock here. Also used by the shipped-default tests.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, readlinkSync } from 'node:fs';
import path from 'node:path';

export const windows = process.platform === 'win32';
export const disabled = { code: 'conflict', message: /^Replacement disabled/ };
export const requestToken = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

// Include empty destinations, requests, sidecars and recovery records. Only the
// permanent SQLite lease itself may be created by an otherwise refused attempt.
export function unchanged(root: string) {
  function contents() {
    const files = new Map<string, string>();
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      const file = path.join(entry.parentPath, entry.name);
      if (entry.isFile() && entry.name.endsWith('.workforce-lock')) continue;
      files.set(path.relative(root, file), entry.isDirectory() ? 'directory'
        : entry.isSymbolicLink() ? readlinkSync(file)
        : createHash('sha256').update(readFileSync(file)).digest('hex'));
    }
    return files;
  }
  const before = contents();
  return () => assert.deepEqual(contents(), before);
}

export function assertDisabled(root: string, operation: () => unknown) {
  const check = unchanged(root);
  assert.throws(operation, disabled);
  check();
}

export async function assertRejected(root: string, operation: () => Promise<unknown>) {
  const check = unchanged(root);
  await assert.rejects(operation, disabled);
  check();
}
