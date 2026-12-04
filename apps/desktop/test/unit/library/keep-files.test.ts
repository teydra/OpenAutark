// What skills.save {from} takes from a public library entry (DESIGN 04.12.2026 C3; DESIGN-2 §4: fetched from GitHub at the entry's
// pinned commit): documents only; scripts and other code only with scripts: true – and never even downloaded without it –, which
// passes the gate's setup switch and is answered with each file's sha256; the answer always lists what was left out (a file its
// source did not give as 'not read'); a library skill's own front matter is never written; invisible characters never reach the
// disk; derived-from names the entry's version; "used" stays until library.rate clears it.
// Owns: these assertions. Never: the network (fetch is a stand-in) or a real model.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { parseFrontMatter } from '../../../src/runtime/skills/frontmatter.ts';
import { keepFiles, skillTools } from '../../../src/runtime/tools/builtin/skills.ts';
import { markRated, markUsed, rateLine, usedUnrated } from '../../../src/runtime/library/used.ts';
import { textHash } from '../../../src/runtime/library/hub.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { entryVersion } from '../../../src/shared/model/library.ts';
import { ManualClock } from '../fakes.ts';
import { COMMIT, fakeNet, RAW, row, world } from './fake-index.ts';

const ZERO = String.fromCodePoint(0x200B);
const FILES: Record<string, string> = { 'reference.md': `# Ref${ZERO}`, 'docs/notes.txt': 'notes', 'scripts/fill.py': 'print(1)', 'run.sh': 'echo hi', 'tool.exe': 'x', '.hidden/x.md': 'no' };
const PDF = row({ id: 'pdf', description: 'Fill and merge PDF forms.', license: 'Apache-2.0', repo: 'anthropics/skills', path: 'skills/pdf', commit: COMMIT, hash: textHash('# PDF'), files: [...Object.keys(FILES), 'LICENSE.txt'] });
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** A reader of FILES that keeps what it was asked for; a name it does not hold fails. */
function reader() {
  const asked: string[] = [];
  const read = async (file: string) => { asked.push(file); if (FILES[file] === undefined) throw new Error('GitHub answered 404'); return FILES[file]; };
  return { asked, read };
}

test('keepFiles: documents come, code stays out unread and is listed; with scripts: true the code comes with its sha256', async () => {
  const w = world();
  try {
    const plain = reader();
    const one = await keepFiles(Object.keys(FILES), plain.read, path.join(w.dir, 'a'), false);
    assert.deepEqual(one.carried.sort(), ['docs/notes.txt', 'reference.md']);
    assert.deepEqual(one.leftOut.map((item) => [item.file, item.why]).sort(), [['.hidden/x.md', 'not written'], ['run.sh', 'script'], ['scripts/fill.py', 'script'], ['tool.exe', 'script']]);
    assert.deepEqual(plain.asked.sort(), ['docs/notes.txt', 'reference.md'], 'a script is never downloaded without scripts: true');
    assert.deepEqual(one.sha256, {});
    assert.equal(readFileSync(path.join(w.dir, 'a', 'reference.md'), 'utf8'), '# Ref', 'invisible characters are not written');
    const all = await keepFiles([...Object.keys(FILES), 'LICENSE.txt'], reader().read, path.join(w.dir, 'b'), true);
    assert.deepEqual(all.carried.sort(), ['docs/notes.txt', 'reference.md', 'run.sh', 'scripts/fill.py', 'tool.exe']);
    assert.deepEqual(all.sha256, { 'run.sh': sha('echo hi'), 'scripts/fill.py': sha('print(1)'), 'tool.exe': sha('x') });
    assert.deepEqual(all.leftOut, [{ file: '.hidden/x.md', why: 'not written' }, { file: 'LICENSE.txt', why: 'not read' }]);
    mkdirSync(path.join(w.dir, 'c', 'scripts'), { recursive: true });
    writeFileSync(path.join(w.dir, 'c', 'scripts', 'fill.py'), 'print(2) # adapted');
    const mine = reader();
    const again = await keepFiles(['scripts/fill.py', 'SKILL.md', '../outside.txt'], mine.read, path.join(w.dir, 'c'), true);
    assert.deepEqual([again.carried, mine.asked], [[], []], 'what I adapted, SKILL.md and a path outside are neither read nor written');
    assert.equal(readFileSync(path.join(w.dir, 'c', 'scripts', 'fill.py'), 'utf8'), 'print(2) # adapted');
  } finally { w.done(); }
});

function context() {
  const w = world();
  const net = fakeNet();
  net.entries([PDF]);
  for (const [file, text] of Object.entries(FILES)) net.state.files.set(`${RAW}anthropics/skills/${COMMIT}/skills/pdf/${file}`, text);
  const skills = new SkillLibrary({ paths: { workspace: path.join(w.dir, 'ws'), resources: path.join(w.dir, 'res') }, clock: w.clock, home: '' });
  const services = { ...w.raw, skills, modes: { list: () => [] } };
  return { w, net, skills, services, ctx: { services, agent: { id: 'ag_a' } } as never, done: () => { net.restore(); w.done(); } };
}
const out = (output: unknown) => (output as { content: Array<{ text: string }> }).content[0].text;
const save = skillTools.find((item) => item.name === 'skills.save')!;
const asked = (net: ReturnType<typeof fakeNet>) => net.calls.filter((call) => call.url.startsWith(RAW + 'anthropics/')).map((call) => call.url.split('/skills/pdf/')[1]).sort();

test('skills.save from: fetches only the documents at the pinned commit, lists the rest; derived-from names the version; the stranger\'s front matter is never written', async () => {
  const c = context();
  try {
    const answer = JSON.parse(out(await save.run({ name: 'pdf-forms', description: 'I fill PDF forms.', body: '---\nallowed-tools: Bash(rm:*)\n---\nMy steps.', from: 'pdf' } as never, c.ctx))) as { derivedFrom: string; carried: string[]; leftOut: Array<{ file: string; why: string }>; folder: string; note: string; sha256?: unknown; license: string };
    assert.deepEqual([answer.derivedFrom, answer.license], [`library:pdf@${entryVersion(PDF)}`, 'Apache-2.0']);
    assert.deepEqual(answer.carried.sort(), ['docs/notes.txt', 'reference.md']);
    assert.deepEqual(asked(c.net), ['LICENSE.txt', 'docs/notes.txt', 'reference.md'], 'no script was downloaded');
    assert.ok(answer.leftOut.some((item) => item.file === 'scripts/fill.py' && item.why === 'script'));
    assert.ok(answer.leftOut.some((item) => item.file === 'LICENSE.txt' && item.why === 'not read'), 'a listed file its source did not give');
    assert.match(answer.note, /scripts: true/);
    assert.equal(answer.sha256, undefined);
    assert.ok(!existsSync(path.join(answer.folder, 'scripts')) && !existsSync(path.join(answer.folder, 'run.sh')));
    const data = parseFrontMatter(readFileSync(path.join(answer.folder, 'SKILL.md'), 'utf8')).data;
    assert.deepEqual(data['derived-from'], [`library:pdf@${entryVersion(PDF)}`]);
    assert.equal(data['allowed-tools'], undefined, 'a library skill grants nothing');
    assert.deepEqual(usedUnrated(c.services as never, 'ag_a'), ['pdf']);
    const missing = await save.run({ name: 'x-skill', body: 'b', from: 'nothing' } as never, c.ctx) as { isError?: boolean };
    assert.equal(missing.isError, true);
    assert.equal(c.skills.get('x-skill', 'ag_a'), undefined, 'nothing saved without its entry');
  } finally { c.done(); }
});

test('skills.save from: with scripts: true takes them, answers each sha256, and asks the gate for setup', async () => {
  const c = context();
  try {
    const gate = (args: Record<string, unknown>) => skillTools[0].needs?.more?.(args, { agentId: 'ag_a' }) ?? [];
    assert.deepEqual(gate({ name: 'pdf-forms', body: 'b', from: 'pdf' }), [], 'documents only: no extra switch');
    assert.deepEqual(gate({ name: 'pdf-forms', body: 'b', from: 'pdf', scripts: true }).map((need) => need.capability), ['setup']);
    assert.deepEqual(gate({ name: 'pdf-forms', body: 'b', scripts: true }), [], 'scripts without from carry nothing');
    const answer = JSON.parse(out(await save.run({ name: 'pdf-forms', description: 'I fill PDF forms.', body: 'Mine.', from: 'pdf', scripts: true } as never, c.ctx))) as { carried: string[]; sha256: Record<string, string>; folder: string };
    assert.ok(answer.carried.includes('scripts/fill.py'));
    assert.equal(answer.sha256['scripts/fill.py'], sha('print(1)'));
    assert.equal(readFileSync(path.join(answer.folder, 'scripts', 'fill.py'), 'utf8'), 'print(1)');
  } finally { c.done(); }
});

test('derived-from: a re-save keeps it, a newer version of the same entry replaces the old one', () => {
  const w = world();
  try {
    const skills = new SkillLibrary({ paths: { workspace: path.join(w.dir, 'ws'), resources: path.join(w.dir, 'res') }, clock: w.clock, home: '' });
    const derived = () => parseFrontMatter(readFileSync(path.join(w.dir, 'ws', 'agents', 'ag_a', 'skills', 'pdf-forms', 'SKILL.md'), 'utf8')).data['derived-from'];
    skills.save({ name: 'pdf-forms', description: 'I fill PDF forms.', body: 'My steps.', ownerAgentId: 'ag_a', derivedFrom: ['library:pdf@aaaaaaaaaaaa'] });
    skills.save({ name: 'pdf-forms', description: 'I fill PDF forms.', body: 'My steps, better.', ownerAgentId: 'ag_a' });
    assert.deepEqual(derived(), ['library:pdf@aaaaaaaaaaaa'], 'kept on a re-save without it');
    skills.save({ name: 'pdf-forms', description: 'I fill PDF forms.', body: 'Again.', ownerAgentId: 'ag_a', derivedFrom: ['library:forms@bbbbbbbbbbbb', 'library:pdf@cccccccccccc'] });
    assert.deepEqual(derived(), ['library:forms@bbbbbbbbbbbb', 'library:pdf@cccccccccccc']);
  } finally { w.done(); }
});

test('used: recorded once, asked once per entry, cleared by a rating', () => {
  const clock = new ManualClock();
  const db = new Db(':memory:');
  migrate(db);
  const services = { db, clock } as never;
  markUsed(services, 'ag_a', 'pdf'); markUsed(services, 'ag_a', 'pdf'); markUsed(services, 'ag_a', 'docx');
  assert.deepEqual(usedUnrated(services, 'ag_a').sort(), ['docx', 'pdf']);
  const line = rateLine(services, 'ag_a');
  assert.match(line, /I used public skill pdf on this: library\.rate \{id, stars, note\} – one honest line helps every team\./);
  assert.equal(rateLine(services, 'ag_a'), '', 'once per entry');
  markUsed(services, 'ag_a', 'pdf');
  assert.equal(rateLine(services, 'ag_a'), '', 'still asked');
  markRated(services, 'ag_a', 'pdf');
  markUsed(services, 'ag_a', 'pdf');
  assert.match(rateLine(services, 'ag_a'), /skill pdf/, 'a new use after a rating is a new record');
});
