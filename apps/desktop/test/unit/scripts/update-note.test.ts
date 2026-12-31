// scripts/update-note.mjs: the release gate reads the section headings of resources/updates.md exactly as the runtime's
// update note does (src/runtime/system/update-note.ts parseUpdates), and the waiting notes end up whole in the section of
// the version that ships.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { joinNotes, sectionVersions } from '../../../scripts/update-note.mjs';
import { parseUpdates } from '../../../src/runtime/system/update-note.ts';

test('the gate finds the same versions as the runtime, in file order', () => {
  const text = '# Autark updates\n\nIntro.\n\n## 0.3.18\n\nNew.\n\n## v0.3.17\n\nOld.\n\n### 0.3.16 is no section\n';
  assert.deepEqual(sectionVersions(text), ['0.3.18', '0.3.17']);
  assert.deepEqual(sectionVersions(text), parseUpdates(text).map((section) => section.version));
});

test('the shipped updates.md has sections the runtime reads, newest first', () => {
  const text = readFileSync(new URL('../../../resources/updates.md', import.meta.url), 'utf8');
  const versions = sectionVersions(text);
  assert.ok(versions.length > 0);
  assert.deepEqual(versions, parseUpdates(text).map((section) => section.version));
});

test('waiting notes join the section of the version that ships; every other section stays as it was', () => {
  const text = '# Autark updates\n\nIntro.\n\n## 0.3.18\n\n- One.\n\n## 0.3.17\n\n- Old.\n';
  const notes = ['- Two.\r\n- Three.\r\n', 'Four, without its dash.\n', '\n'];
  const added = '- Two.\n- Three.\n- Four, without its dash.';
  assert.equal(joinNotes(text, '0.3.18', notes), text.replace('- One.', `- One.\n${added}`));
  assert.equal(joinNotes(text, '0.3.19', notes), text.replace('## 0.3.18', `## 0.3.19\n\n${added}\n\n## 0.3.18`), 'a new section comes first');
  assert.equal(joinNotes(text, '0.3.17', notes), text.replace('- Old.', `- Old.\n${added}`), 'the last section too');
  assert.equal(joinNotes(text, '0.3.19', []), text, 'nothing waits: nothing changes');
  assert.deepEqual(parseUpdates(joinNotes(text, '0.3.19', notes))[0], { version: '0.3.19', text: `## 0.3.19\n\n${added}` });
  const headed = joinNotes(text, '0.3.19', ['- Two.\n\n## 0.3.18\n\nHow to check.', '- Three.']);
  assert.deepEqual(sectionVersions(headed), ['0.3.19', '0.3.18', '0.3.17'], 'a heading inside a note is no section');
  assert.match(parseUpdates(headed)[0].text, /How to check\.\n- Three\./, 'and cuts nothing off');
});
