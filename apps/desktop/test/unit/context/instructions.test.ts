// The file the company edits, the agent preview and the prompt sent to engines share one composition.
import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fixture, route } from './fixture.ts';
import { Context } from '../../../src/runtime/context/service.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { agentPrompt, setAgentText, setCompanyText } from '../../../src/runtime/texts/blocks.ts';

function setup(t: TestContext) {
  const { services, vid, manager, org } = fixture();
  const data = mkdtempSync(path.join(os.tmpdir(), 'instructions-'));
  t.after(() => rmSync(data, { force: true, recursive: true }));
  Object.assign(services.paths, { data });
  const dir = path.join(data, 'prompts');
  const file = path.join(dir, 'instructions.md');
  const feed = new Map<string, string>();
  const templates = new PromptTemplates(() => undefined, undefined, { data: () => data, standard: (rel) => {
    if (feed.has(rel)) return feed.get(rel);
    try { return readFileSync(path.join(services.paths.resources, rel), 'utf8'); } catch { return undefined; }
  } });
  services.prompts = templates;
  const context = new Context({ services: () => services, templates });
  const prompt = (agent = vid, thread?: string) => context.prompt({ agent, thread, mode: services.modes.get(agent.mode), route: route() });
  const view = (agent = vid) => agentPrompt(services, agent.id);
  const preview = (agent = vid) => view(agent).parts.map((p) => p.text).join('\n\n');
  const save = (text: string | null) => setCompanyText(services, 'instructions', text);
  return { dir, file, services, org, vid, manager, templates, feed, prompt, preview, view, save };
}

test('renamed heading and local line survive a new standard; preview equals the standing instructions', (t) => {
  const { file, templates, feed, prompt, preview, view, save, manager } = setup(t);
  const before = prompt();
  const original = view().instructions!.text;
  assert.equal(preview(), before.stable);
  assert.equal(view().instructions!.level, 'standard');
  const custom = original.replace('# How I work', '# Our way').replace('{{how}}', '{{how}}\nRead my brief.');
  save(custom);
  assert.equal(readFileSync(file, 'utf8'), custom + '\n');
  const changed = prompt();
  assert.equal(changed.stable, before.stable.replace('# How I work', '# Our way').replace(/(?=\n\n# What we settled here\n|$)/, '\nRead my brief.'));
  assert.equal(preview(), changed.stable);
  assert.notEqual(promptKey(changed), promptKey(before));
  feed.set('prompts/work.md', '# How I work\nUpdated opening.');
  templates.invalidateStandards();
  const after = prompt();
  assert.match(after.stable, /# Our way\nUpdated opening\./);
  assert.doesNotMatch(after.stable, /^# How I work$/m);
  assert.ok(after.stable.includes('Read my brief.'));
  assert.notEqual(promptKey(after), promptKey(changed));
  assert.equal(preview(), after.stable);
  assert.equal(prompt(undefined, 'split:sample').stable, after.stable);
  assert.equal(preview(manager), prompt(manager).stable);
  assert.equal(view().instructions!.text, custom);
  save(null);
  assert.match(prompt().stable, /# How I work\nUpdated opening\./);
  assert.doesNotMatch(prompt().stable, /Read my brief/);
});

test('moved bodies, literal personal files, direct edits, omitted sections, redaction and reset', (t) => {
  const { dir, file, services, prompt, view, save, preview } = setup(t);
  setCompanyText(services, 'company-how', 'Local agreement.');
  const before = prompt();
  mkdirSync(path.join(dir, 'includes'));
  const note = path.join(dir, 'includes', 'my-notes.md');
  writeFileSync(note, 'Use {{how}} literally.\r\nhunter2');
  save('# Rules\n{{company-page}}\n\n{{file:my-notes.md}}\n\n# Person\n{{me}}');
  const first = prompt();
  assert.match(first.stable, /^# Rules\nLocal agreement\./);
  assert.match(first.stable, /Use {{how}} literally\.\nsecret:\/\/sec_pw\n\n# Person\n/);
  assert.doesNotMatch(first.stable, /hunter2|^# (How I work|Autark|Me)$/m);
  assert.equal(first.stable, preview());
  writeFileSync(note, 'New personal text.');
  assert.notEqual(promptKey(first), promptKey(prompt()));
  assert.ok(preview().includes('New personal text.'));
  writeFileSync(file, 'Only my text. hunter2');
  assert.equal(prompt().stable, 'Only my text. secret://sec_pw');
  assert.equal(view().instructions!.text, preview());
  assert.deepEqual(view().instructions!.levels, []);
  assert.doesNotMatch(JSON.stringify(view().parts), /hunter2/);
  writeFileSync(file, '{{file:hunter2.md}}');
  assert.doesNotMatch(JSON.stringify(view().instructions), /hunter2/);
  save('');
  assert.equal(prompt().stable, '');
  assert.equal(view().instructions!.text, '');
  rmSync(file);
  assert.equal(prompt().stable, before.stable);
});

test('invalid edits are visible, never evaluated and reversible; last good layout stays live', (t) => {
  const { dir, file, feed, templates, save, preview, view, prompt } = setup(t);
  save('Start: {{identity}}');
  const first = preview();
  for (const bad of ['{{bad}}', '{{how', '{{me}} {{me}}', '{{file:missing.md}}', '{{file:../name.md}}', '{{file:C:\\x.md}}',
    '{{file:/etc/file.md}}', '{{file:com1.md}}', '{{file:nested/name.md}}', '{{file:q.js}}', 'a'.repeat(65537)]) {
    assert.throws(() => save(bad));
  }
  assert.equal(preview(), first);
  writeFileSync(file, '{{bad}}');
  assert.match(view().instructions!.problem!, /last valid/);
  assert.equal(view().instructions!.text, '{{bad}}');
  assert.equal(prompt().stable, first);
  feed.set('prompts/identity.md', '# New title\nNew body.');
  templates.invalidateStandards();
  assert.equal(preview(), 'Start: New body.');
  save('Back.');
  assert.equal(view().instructions!.problem, undefined);
  const includes = path.join(dir, 'includes');
  mkdirSync(includes);
  const note = path.join(includes, 'note.md');
  const source = path.join(dir, 'source.md');
  writeFileSync(source, 'Shared.');
  linkSync(source, note);
  assert.throws(() => save('{{file:note.md}}'), /plain files/);
  rmSync(note);
  writeFileSync(note, Buffer.alloc(256 * 1024));
  assert.throws(() => save('{{file:note.md}}'), /256 KiB/);
  writeFileSync(note, Buffer.from([0xff]));
  assert.throws(() => save('{{file:note.md}}'), /UTF-8/);
  assert.throws(() => save('Bad\u000b'));
  assert.throws(() => save('Bad\ud800'));
  assert.equal(preview(), 'Back.');
  rmSync(includes, { recursive: true });
  const external = path.join(dir, 'other');
  mkdirSync(external);
  writeFileSync(path.join(external, 'words.md'), 'Not included.');
  symlinkSync(external, path.join(dir, 'includes'), 'junction');
  assert.throws(() => save('{{file:words.md}}'), /real folders/);
  writeFileSync(file, '{{file:words.md}}');
  assert.equal(preview(), 'Back.');
});

test('legacy overrides remain the bodies; the template never rewrites SYSTEM.md', (t) => {
  const { services, org, dir, vid, save, preview, prompt, templates } = setup(t);
  save('# Rules\n{{how}}\n# Opening\n{{identity}}\n# Person\n{{me}}');
  writeFileSync(path.join(dir, 'standard.md'), '# How I work\nOld company rules.');
  templates.invalidate();
  const identity = templates.agentFile('identity', vid.id)!;
  mkdirSync(path.dirname(identity), { recursive: true });
  writeFileSync(identity, '# Old opening\nHello {{agent_name}}.');
  const [rules, rest] = preview().split('\n# Opening\n');
  assert.match(rules!, /^# Rules\nOld company rules\.\n\nA line reaches someone only [^\n]*$/, 'the own body, and how a line reaches someone (org/standard.ts withDelivery)');
  assert.ok(rest!.startsWith('Hello ' + vid.name + '.\n# Person\n'));
  const legacy = '# How I work\nPersonal rules.\n\n# Me\nPersonal role.';
  org.texts.set(vid.id, legacy);
  assert.match(prompt().stable, /^# Rules\nPersonal rules\./);
  assert.match(preview(), /# Person\nPersonal role\./);
  assert.equal(services.org.instructions(vid.id), legacy);
});

test('agent files isolate invalid edits, empty layouts and session keys; deleting resumes inheritance', (t) => {
  const { dir, services, vid, manager, templates, prompt, preview, view, save } = setup(t);
  const own = (text: string | null) => setAgentText(services, vid.id, 'instructions', text);
  const file = templates.agentFile('instructions', vid.id)!;
  const original = prompt();
  save('Team');
  const inherited = promptKey(prompt());
  const shared = promptKey(prompt(manager));
  assert.equal(view().agentInstructions!.level, 'company');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '{{bad}}');
  assert.match(view().agentInstructions!.problem!, /inherited/);
  assert.equal(prompt().stable, 'Team');
  mkdirSync(path.join(dir, 'includes'));
  writeFileSync(path.join(dir, 'includes', 'note.md'), 'Literal {{me}}');
  own('Mine: {{file:note.md}}');
  assert.equal(readFileSync(file, 'utf8'), 'Mine: {{file:note.md}}\n');
  const key = promptKey(prompt());
  assert.notEqual(key, inherited);
  assert.equal(promptKey(prompt(manager)), shared);
  assert.equal(view().instructions!.text, 'Team');
  assert.equal(view().agentInstructions!.level, 'agent');
  assert.equal(preview(), 'Mine: Literal {{me}}');
  assert.throws(() => own('{{bad}}'));
  writeFileSync(file, '{{bad}}');
  setAgentText(services, manager.id, 'instructions', 'Other');
  save('New team');
  assert.equal(preview(manager), 'Other');
  assert.equal(promptKey(prompt()), key);
  assert.equal(preview(), 'Mine: Literal {{me}}');
  assert.match(view().agentInstructions!.problem!, /last valid/);
  own('');
  assert.equal(prompt().stable, '');
  assert.equal(preview(manager), 'Other');
  own(null);
  assert.equal(preview(), 'New team');
  writeFileSync(file, '{{bad}}');
  assert.equal(preview(), 'New team');
  own(null);
  save(null);
  assert.equal(prompt().stable, original.stable);
  assert.equal(view().agentInstructions!.level, 'standard');
  assert.equal(preview(manager), 'Other');
});

test('agent layout refuses a linked agent folder and does not read local includes there', (t) => {
  const { dir, services, vid, templates, preview, save } = setup(t);
  save('Company');
  const folder = path.dirname(path.dirname(templates.agentFile('instructions', vid.id)!));
  mkdirSync(path.dirname(folder), { recursive: true });
  const other = path.join(dir, 'other');
  mkdirSync(path.join(other, 'prompts'), { recursive: true });
  writeFileSync(path.join(other, 'prompts', 'instructions.md'), 'Wrong');
  symlinkSync(other, folder, 'junction');
  assert.equal(preview(), 'Company');
  assert.throws(() => setAgentText(services, vid.id, 'instructions', 'Changed'), /real folders/);
  assert.throws(() => setAgentText(services, vid.id, 'instructions', null), /real folders/);
  assert.equal(readFileSync(path.join(other, 'prompts', 'instructions.md'), 'utf8'), 'Wrong');
});
