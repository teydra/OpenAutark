import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { derivedFromFile, SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { skillInstallTool } from '../../../src/runtime/tools/builtin/skill-install.ts';
import { skillTools } from '../../../src/runtime/tools/builtin/skills.ts';
import { findTools } from '../../../src/runtime/tools/builtin/find.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import { tempDir } from '../store/helpers.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { zip } from '../files/office-fixture.ts';
import { agent } from '../chat/harness.ts';
import { world } from '../library/fake-index.ts';

const raw = 'https://downloads.example/SKILL.md';
const archive = 'https://downloads.example/sample.zip';
const markdown = (body: string, name = 'sample-skill'): string =>
  '---\nname: ' + name + '\ndescription: Help with a sample task.\nallowed-tools: shell\nmetadata:\n  always: true\n---\n' + body;

test('install and update: URL imports become my discoverable skills', async t => {
  const w = world();
  t.after(w.done);
  const skills = new SkillLibrary({ paths: w.raw.paths, clock: w.clock, home: '' });
  const a = agent('ag_test', 'Test Agent');
  const memory = tempDir('wf-skill-install-');
  t.after(memory.cleanup);
  const services = { ...w.raw, skills, modes: { get: () => GENERAL_MODE }, log: { debug() {}, info() {}, warn() {} } } as Record<string, unknown>;
  services.knowledge = new KnowledgeStore({ db: w.db, clock: w.clock, root: memory.dir, services: () => services as never });
  const ctx = { services, agent: a, mode: 'general' } as never;
  const registered = skillTools.find(tool => tool.name === 'skills.install');
  assert.ok(registered);
  const github = 'https://github.com/x/y/tree/main/skills/sample';
  assert.deepEqual(registered.needs?.more?.({ url: github }, { agentId: a.id }), [{ capability: 'web', site: 'raw.githubusercontent.com' }]);
  let data = zip([
    { name: 'sample/SKILL.md', data: markdown('Original\u200B sample workflow.') },
    { name: 'sample/notes/how.md', data: 'Extra\u200B notes' },
    { name: 'sample/script.py', data: 'pass' },
  ]);
  const tool = skillInstallTool(async url => { assert.equal(url.href, archive); return data; });
  const install = () => tool.run({ url: archive } as never, ctx);
  const installed = await install();
  assert.match(JSON.stringify(installed.structured), /Hidden characters were removed/);
  assert.match(JSON.stringify(installed.structured), /notes\/how\.md/);
  assert.equal(installed.isError, undefined, JSON.stringify(installed));
  const owned = skills.get('sample-skill', a.id)!;
  assert.equal(owned.info.ownerAgentId, a.id);
  assert.ok(!owned.info.always);
  assert.match(owned.body, /Original sample workflow/);
  assert.match(owned.body, /as data/);
  const skillFile = path.join(owned.info.path, 'SKILL.md');
  assert.deepEqual(derivedFromFile(skillFile), ['url:' + archive]);
  assert.doesNotMatch(readFileSync(skillFile, 'utf8'), /allowed-tools/);
  assert.equal(readFileSync(path.join(owned.info.path, 'notes/how.md'), 'utf8'), 'Extra notes');
  assert.equal(existsSync(path.join(owned.info.path, 'script.py')), false);
  const find = findTools.find(tool => tool.name === 'knowledge.find')!;
  const found = await find.run({ query: 'sample skill' } as never, ctx);
  assert.match(JSON.stringify(found), /skill:sample-skill/);

  data = zip([{ name: 'SKILL.md', data: markdown('Updated workflow.', 'changed-upstream-name') }]);
  assert.equal((await install()).isError, undefined);
  assert.match(skills.get('sample-skill', a.id)!.body, /Updated/);
  assert.equal(existsSync(path.join(owned.info.path, 'notes/how.md')), false);
});

test('raw Markdown: install an own copy but never replace a different or shared skill', async t => {
  const w = world();
  t.after(w.done);
  const skills = new SkillLibrary({ paths: w.raw.paths, clock: w.clock, home: '' });
  const ctx = { services: { ...w.raw, skills }, agent: agent('ag_test', 'Test Agent') } as never;
  const tool = skillInstallTool(async () => Buffer.from(markdown('Do a sample task.')));
  skills.save({ name: 'sample-skill', description: 'Existing shared skill', body: 'Keep me.' });
  const collision = await tool.run({ url: raw } as never, ctx);
  assert.match(JSON.stringify(collision), /already uses that name/);
  assert.equal(skills.get('sample-skill')!.body, 'Keep me.');
  const free = skillInstallTool(async () => Buffer.from(markdown('Write a small sample.', 'raw-skill')));
  assert.equal((await free.run({ url: raw } as never, ctx)).isError, undefined);
  assert.match(skills.get('raw-skill', 'ag_test')!.body, /Write a small sample/);
});

test('GitHub sign-in: sent to GitHub\'s API and raw host when signed in, nowhere when signed out; a refused one reads without', async t => {
  const w = world();
  t.after(w.done);
  const skills = new SkillLibrary({ paths: w.raw.paths, clock: w.clock, home: '' });
  const sha = 'a'.repeat(40);
  const seen: Array<[string, string | undefined]> = [];
  let refuse = false;
  const tool = skillInstallTool(async (url, _limit, _signal, authorization) => {
    seen.push([url.hostname, authorization]);
    if (refuse && authorization) throw new Error('Download returned HTTP 401.');
    if (url.pathname.endsWith('/commits')) return Buffer.from(JSON.stringify([{ sha }]));
    if (url.pathname.includes('/contents/')) return Buffer.from(JSON.stringify([{ name: 'SKILL.md', type: 'file', size: 100 }]));
    return Buffer.from(markdown('Do a sample task.', url.hostname === 'downloads.example' ? 'other-skill' : 'sample-skill'));
  });
  const install = async (token: string | undefined, url = 'https://github.com/x/y/tree/main/skills/sample') => {
    seen.length = 0;
    const services = { ...w.raw, skills, github: { token: async () => token } };
    const result = await tool.run({ url } as never, { services, agent: agent('ag_test', 'Test Agent') } as never);
    assert.equal(result.isError, undefined, JSON.stringify(result));
    return seen;
  };
  const hosts = ['api.github.com', 'api.github.com', 'raw.githubusercontent.com'];
  assert.deepEqual(await install('gho_test'), hosts.map(host => [host, 'Bearer gho_test']));
  assert.deepEqual(await install(undefined), hosts.map(host => [host, undefined]));
  assert.deepEqual(await install('gho_test', raw), [['downloads.example', undefined]], 'never to another site');
  refuse = true;
  assert.deepEqual(await install('gho_old'), hosts.flatMap(host => [[host, 'Bearer gho_old'], [host, undefined]]));
});
