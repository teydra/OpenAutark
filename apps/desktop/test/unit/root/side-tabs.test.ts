// A deleted chat's space leaves <data>/side-tabs.json (src/runtime/root/side-tabs.ts): only that space, the rest as it
// was; no file, or a chat without a space: nothing is written; a broken file stays as it is. When this PC's ids move,
// the tabs beside a chat follow it, also where one chat's new id is another's old one.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { watchMovedChats, watchRemovedChats, withoutChatSpace } from '../../../src/runtime/root/side-tabs.ts';

const DOC = { version: 2, spaces: {
  global: { shown: 'tasks', tabs: [{ id: 'tasks', panel: 'tasks' }] },
  'chat:ch_1': { shown: 'web-a', tabs: [{ id: 'web-a', url: 'https://a.example/' }, { id: 'notes:ch_1', panel: 'notes', conversationId: 'ch_1' }] },
  'chat:ch_2': { tabs: [{ id: 'web-b', url: 'https://b.example/' }] },
} };

test('only the deleted chat\'s space goes', () => {
  const next = JSON.parse(withoutChatSpace(JSON.stringify(DOC), 'ch_1')!);
  assert.deepEqual(Object.keys(next.spaces), ['global', 'chat:ch_2']);
  assert.deepEqual(next.spaces.global, DOC.spaces.global);
  assert.equal(next.version, 2);
  assert.equal(withoutChatSpace(JSON.stringify(DOC), 'ch_9'), undefined, 'no space: nothing to do');
});

test('on conversation.removed the file changes; a missing or broken file is left alone', (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'side-tabs-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const file = path.join(dataDir, 'side-tabs.json');
  const warnings: string[] = [];
  let removed: (data: { id: string }) => void = () => undefined;
  watchRemovedChats({ dataDir, bus: { on: (_event, listener) => { removed = listener; } }, log: { warn: (message) => warnings.push(message) } });

  removed({ id: 'ch_1' });
  assert.equal(existsSync(file), false, 'no file is made');
  assert.equal(warnings.length, 0);

  writeFileSync(file, JSON.stringify(DOC));
  const before = statSync(file).mtimeMs;
  removed({ id: 'ch_9' });
  assert.equal(statSync(file).mtimeMs, before, 'a chat without a space: not rewritten');
  removed({ id: 'ch_1' });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, 'utf8')).spaces), ['global', 'chat:ch_2']);

  writeFileSync(file, '{ half written');
  removed({ id: 'ch_2' });
  assert.equal(readFileSync(file, 'utf8'), '{ half written');
  assert.equal(warnings.length, 1);
});

test('ids that move take their tabs along; a missing or broken file, and one without such a chat, is left alone', (t) => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'side-tabs-moved-'));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const file = path.join(dataDir, 'side-tabs.json');
  const warnings: string[] = [];
  let moved: (data: { sources: Array<[string, string]> }) => void = () => undefined;
  watchMovedChats({ dataDir, bus: { on: (_event, listener) => { moved = listener; } }, log: { warn: (message) => warnings.push(message) } });
  const sources: Array<[string, string]> = [['1.1', '1.2'], ['1.2', '1.3']]; // 1.2 is the first one's new number and the second one's old one

  moved({ sources });
  assert.equal(existsSync(file), false, 'no file is made');

  const beside = (id: string, url: string) => ({ shown: `notes:${id}`, tabs: [{ id: 'web-a', url }, { id: `notes:${id}`, panel: 'notes', conversationId: id }] });
  const spaces = { global: DOC.spaces.global, 'chat:1.1.7': beside('1.1.7', 'https://a.example/1.1.7'), 'chat:1.2.7': beside('1.2.7', 'https://b.example/'), 'chat:4.1.7': beside('4.1.7', 'https://c.example/') };
  writeFileSync(file, JSON.stringify({ version: 2, spaces }));
  moved({ sources });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { version: 2, spaces: {
    global: DOC.spaces.global, 'chat:1.2.7': beside('1.2.7', 'https://a.example/1.1.7'), 'chat:1.3.7': beside('1.3.7', 'https://b.example/'), 'chat:4.1.7': beside('4.1.7', 'https://c.example/'),
  } }, 'each chat keeps its own tabs, and an address stays as it is');

  const before = statSync(file).mtimeMs;
  moved({ sources: [['9.1', '9.2']] });
  assert.equal(statSync(file).mtimeMs, before, 'nothing of these ids in it: not rewritten');

  writeFileSync(file, '{ half written');
  moved({ sources });
  assert.equal(readFileSync(file, 'utf8'), '{ half written');
  assert.equal(warnings.length, 0);
});
