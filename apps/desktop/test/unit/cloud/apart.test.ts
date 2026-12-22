// The cloud machine stands apart from the company's devices by construction: its code cannot reach them, and they cannot reach
// it. Read off the imports, so that a later change that joins the two fails here and is decided on purpose.
// bundle.ts is the other cloud variant (2.1.87: a whole Autark that joins the company as a device) and is left out.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const SRC = path.resolve(import.meta.dirname, '../../../src');
const slash = (file: string) => path.relative(SRC, file).replaceAll('\\', '/');
const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name)).map((name) => path.join(SRC, name));
const imports = (file: string): string[] => [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*'(\.[^']+)'/g)].map((match) => slash(path.resolve(path.dirname(file), match[1])));
const CLOUD = sources.filter((file) => slash(file).startsWith('runtime/cloud/') && slash(file) !== 'runtime/cloud/bundle.ts');

test("nothing of the cloud machine's code imports the devices, the numbers, the vault, the company's keys or the sync", () => {
  assert.ok(CLOUD.length >= 10, 'the files were found');
  const wrong = CLOUD.flatMap((file) => imports(file).filter((name) => /^runtime\/(devices|numbers|secrets|company|remote|rpc|http)\//.test(name)).map((name) => `${slash(file)} → ${name}`));
  assert.deepEqual(wrong, []);
});

test('only the wiring knows the channel to the machine, and nothing of the devices names its records', () => {
  const users = sources.filter((file) => !slash(file).startsWith('runtime/cloud/') && imports(file).some((name) => /^runtime\/cloud\/(channel\.ts|claude\/)/.test(name))).map(slash);
  assert.deepEqual(users, ['runtime/compose/cloud.ts']);
  const named = sources.filter((file) => /^runtime\/(devices|numbers|company|remote)\//.test(slash(file)) && /cloud\.(machines|jobs)'/.test(readFileSync(file, 'utf8'))).map(slash);
  assert.deepEqual(named, []);
});
