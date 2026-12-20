// The library lists every public skill with its licence shown (owner 04.12.2026): openLicense names the open ids; library.open adds
// one line for an entry whose licence is not open; library.publish (library/publish.ts) refuses a skill built on such an entry,
// or on one that left the catalogue, and lets one built on an MIT entry through.
// Owns: these assertions. Never: the network beyond the fake index, a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { findTools } from '../../../src/runtime/tools/builtin/find.ts';
import { publishEntry, type PublishDeps } from '../../../src/runtime/library/publish.ts';
import { textHash } from '../../../src/runtime/library/hub.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { openLicense } from '../../../src/shared/model/library.ts';
import { COMMIT, fakeNet, RAW, row, world } from './fake-index.ts';

const SKILL = '---\nname: thing\n---\n\n# Thing\nTheir steps.\n';
const entryRow = (id: string, license: string) => row({ id, description: 'Does a thing with files.', license, author: 'acme', repo: 'acme/skills', path: `skills/${id}`, commit: COMMIT, hash: textHash(SKILL), files: [] });

test('openLicense: the open ids are open, words, none and empty are not', () => {
  for (const id of ['MIT', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', '0BSD', 'Unlicense', 'CC0-1.0', 'CC-BY-4.0', 'MPL-2.0']) assert.equal(openLicense(id), true, id);
  for (const words of ['none', '', 'GPL-3.0', 'Proprietary. Complete terms in LICENSE.txt', 'mit']) assert.equal(openLicense(words), false, words);
});

test('knowledge.open of a library entry: a not-open licence adds the line I read, an open one adds nothing', async () => {
  const w = world();
  const net = fakeNet();
  try {
    net.entries([entryRow('free', 'MIT'), entryRow('locked', 'none')]);
    for (const id of ['free', 'locked']) net.state.files.set(`${RAW}acme/skills/${COMMIT}/skills/${id}/SKILL.md`, SKILL);
    const skills = new SkillLibrary({ paths: { workspace: path.join(w.dir, 'ws'), resources: path.join(w.dir, 'res') }, clock: w.clock, home: '' });
    const ctx = { services: { ...w.raw, skills }, agent: { id: 'ag_a' } } as never;
    const open = (id: string) => (findTools.find((tool) => tool.name === 'knowledge.open')!.run({ id: `library:${id}` } as never, ctx) as Promise<{ content: Array<{ text: string }> }>).then((out) => out.content[0].text);
    assert.match(await open('locked'), /\nLicence: none – I may use it here; I do not pass its text on\.$/);
    assert.doesNotMatch(await open('free'), /I do not pass its text on/);
  } finally { net.restore(); w.done(); }
});

function deps(over: Partial<PublishDeps> = {}): { deps: PublishDeps; shared: unknown[] } {
  const shared: unknown[] = [];
  return {
    shared,
    deps: {
      enabled: () => true, redact: (text) => text, check: async () => ({ text: '', structured: { internal: false, found: [] }, by: 'fake' }),
      share: async (entry) => { shared.push(entry); return { key16: '52c4f46b3a4a8ca4' }; }, known: async () => undefined, ...over,
    },
  };
}
const derived = (id: string) => `---\nname: mine\ndescription: I do the thing my way.\nderived-from: ["library:${id}@abcdef123456"]\n---\n\n# Mine\nMy own steps for the thing, in my words.`;

test('library.publish: refused when built on an entry with licence none, shared when built on MIT, refused when the entry left the catalogue', async () => {
  const catalogue: Record<string, string> = { locked: 'none', free: 'MIT' };
  const source = async (id: string) => (id in catalogue ? { license: catalogue[id] } : undefined);
  const refused = deps({ source });
  const no = await publishEntry({ kind: 'skill', name: 'mine', text: derived('locked') }, refused.deps);
  assert.ok(!no.ok && /built on locked, whose author did not allow passing it on \(licence: none\) – I can use it, not share it/.test(no.text), JSON.stringify(no));
  assert.equal(refused.shared.length, 0);
  const yes = deps({ source });
  assert.deepEqual(await publishEntry({ kind: 'skill', name: 'mine', text: derived('free') }, yes.deps), { ok: true, id: 'mine' });
  assert.equal(yes.shared.length, 1);
  const gone = deps({ source });
  const lost = await publishEntry({ kind: 'skill', name: 'mine', text: derived('vanished') }, gone.deps);
  assert.ok(!lost.ok && /built on vanished.*cannot check its licence/.test(lost.text), JSON.stringify(lost));
  assert.equal(gone.shared.length, 0);
  const linked = deps({ source });
  const fromUrl = derived('free').replace('library:free@abcdef123456', 'url:https://example.com/SKILL.md');
  const unknownLicence = await publishEntry({ kind: 'skill', name: 'mine', text: fromUrl }, linked.deps);
  assert.ok(!unknownLicence.ok && /licence is not verified/.test(unknownLicence.text));
  assert.equal(linked.shared.length, 0);
  const plain = deps({ source });
  assert.deepEqual(await publishEntry({ kind: 'skill', name: 'mine', text: derived('free').replace(/derived-from.*\n/, '') }, plain.deps), { ok: true, id: 'mine' });
});
