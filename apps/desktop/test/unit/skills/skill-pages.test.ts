// 2.1.89 skill system: a skill's pages (top-level .md beside SKILL.md) are named in the catalogue and in the skill's own
// text but load only when opened (knowledge.open <skill>/<page>); an old name a merged skill took in opens what it became;
// skills.save with `page` keeps a notepad page in the agent's own folder – also on a built-in skill, which stays as shipped;
// "# My skills" lists name, description and page names. The last test walks it through as an agent would, on the shipped skills.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ManualClock } from '../fakes.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { findTools } from '../../../src/runtime/tools/builtin/find.ts';
import { skillTools } from '../../../src/runtime/tools/builtin/skills.ts';
import { catalogueSection } from '../../../src/runtime/knowledge/catalogue.ts';
import { memoryDb, RESOURCES } from '../store/helpers.ts';
import { KnowledgeStore } from '../../../src/runtime/knowledge/service.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const agent = (id: string): Agent => ({ id, name: id, role: '', avatar: { kind: 'initials', value: 'A' }, mode: 'general', skills: [], modelPolicy: {}, status: 'idle', createdBy: 'human', createdAt: 0, updatedAt: 0 });

const PAGE_BODY = 'Settings live in settings.json; the call is settings.set {key, value}. MARKER-SETTINGS-BODY';

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A built-in "app" skill with two pages, a README and a script; low reports to top, other stands apart. */
function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-pages-'));
  const resources = path.join(root, 'resources');
  const workspace = path.join(root, 'workspace');
  const app = path.join(resources, 'skills', 'app');
  write(path.join(app, 'SKILL.md'), '---\nname: app\ndescription: I read this for any question about the app itself.\nmetadata:\n  modes: [video]\n  replaces:\n    app-settings: settings\n    app-guide: ""\n---\n\n<!--\nminApp: 0.3.75\n-->\n\n# The app\n\nMARKER-SKILL-BODY\n');
  write(path.join(app, 'settings.md'), `---\ndescription: "I open this when a setting is to be changed."\n---\n\n<!--\nminApp: 0.3.75\n-->\n\n# Settings\n\n${PAGE_BODY}\n`);
  write(path.join(app, 'look.md'), '---\ndescription: "I open this when the look is to change."\n---\n\n# Look\n\nMARKER-LOOK-BODY\n');
  write(path.join(app, 'README.md'), 'Not a page.\n');
  write(path.join(app, 'scripts', 'check.ps1'), 'Write-Output ok\n');
  const chains: Record<string, string[]> = { low: ['top'], top: [], other: [] };
  const skills = new SkillLibrary({ paths: { workspace, resources }, clock: new ManualClock(), home: '', chain: (id) => chains[id] ?? [] });
  return { root, workspace, resources, skills };
}

function toolContext(skills: SkillLibrary, who: string, workspace = os.tmpdir()) {
  const services = { skills, modes: { get: () => GENERAL_MODE, list: () => [GENERAL_MODE] }, paths: { workspace } } as Record<string, unknown>;
  services.knowledge = new KnowledgeStore({ db: memoryDb(), clock: new ManualClock(), services: () => services as never });
  return { services, agent: agent(who), mode: 'general' } as never;
}

const openTool = findTools.find((entry) => entry.name === 'knowledge.open')!;
const saveTool = skillTools.find((entry) => entry.name === 'skills.save')!;
type Result = { isError?: boolean; content: Array<{ text: string }> };
const textOf = (result: unknown) => (result as Result).content.map((part) => part.text).join('\n');
async function open(ctx: never, args: Record<string, unknown>): Promise<string> {
  const result = await openTool.run(args as never, ctx) as Result;
  assert.notEqual(result.isError, true, textOf(result));
  return textOf(result);
}

test('a page is named in the catalogue and the skill\'s text, and its text loads only when it is opened', async () => {
  const { root, skills } = fixture();
  try {
    const services = { skills } as never;
    const mode: ModeInfo = { ...GENERAL_MODE, key: 'video', skills: [] };
    const catalogue = catalogueSection(services, agent('low'), mode);
    assert.match(catalogue, /^# My skills\n/);
    assert.match(catalogue, /^- app – "I read this for any question about the app itself\." \(pages: look, settings\)$/m);
    assert.doesNotMatch(catalogue, /MARKER|README|check\.ps1/, 'no page text, no README, no script in the catalogue');

    const ctx = toolContext(skills, 'low');
    const skill = await open(ctx, { id: 'app' });
    assert.match(skill, /^Skill app, loaded – how I work where it fits my task/);
    assert.match(skill, /MARKER-SKILL-BODY/);
    assert.match(skill, /Pages of app \(each opens with knowledge\.open app\/<page>\):\n- look – I open this when the look is to change\.\n- settings – I open this when a setting is to be changed\./);
    assert.doesNotMatch(skill, /MARKER-SETTINGS-BODY|MARKER-LOOK-BODY/, 'opening the skill loads no page');
    assert.doesNotMatch(skill, /minApp/, 'the feed window is for the app, not the reader');

    for (const id of ['app/settings', 'skill:app/settings', 'app/settings.md']) {
      const page = await open(ctx, { id });
      assert.match(page, /^Skill app, page settings, loaded for this work \(file: [^)]*settings\.md\)/, id);
      assert.match(page, /MARKER-SETTINGS-BODY/);
      assert.doesNotMatch(page, /MARKER-SKILL-BODY|MARKER-LOOK-BODY|minApp|description:/, 'only that page, without its front matter');
    }
    assert.match(await open(ctx, { id: 'app', file: 'settings.md' }), /MARKER-SETTINGS-BODY/, 'id + file opens the same page');
    assert.match(await open(ctx, { id: 'app', file: 'scripts/check.ps1' }), /^Skill app, file scripts\/check\.ps1[\s\S]*Write-Output ok/, 'any other file of the folder by its path');

    const missing = await openTool.run({ id: 'app/nothing' } as never, ctx) as Result;
    assert.equal(missing.isError, true);
    assert.match(textOf(missing), /The skill app has no page or file nothing\. Its pages: look, settings\./);
    for (const id of ['app/../app/SKILL.md', 'app/C:/Windows/win.ini']) {
      const outside = await openTool.run({ id } as never, ctx) as Result;
      assert.equal(outside.isError, true, `${id} stays refused`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('an old name a merged skill took in opens what it became, and a mode that lists it gets the new skill', async () => {
  const { root, skills } = fixture();
  try {
    const ctx = toolContext(skills, 'low');
    const page = await open(ctx, { id: 'app-settings' });
    assert.match(page, /^\(app-settings is now the page app\/settings\)\nSkill app, page settings, loaded for this work/);
    assert.match(page, /MARKER-SETTINGS-BODY/);
    const whole = await open(ctx, { id: 'app-guide' });
    assert.match(whole, /^\(app-guide is now part of the skill app\)\nSkill app, loaded/);
    assert.deepEqual(skills.resolve('app-settings', 'low'), { name: 'app', page: 'settings' });
    assert.equal(skills.resolve('unknown-skill', 'low'), undefined);
    for (const key of ['constructor', '__proto__', 'tostring', 'hasownproperty']) assert.equal(skills.resolve(key, 'low'), undefined, `${key} is no old name`);

    // A feed folder not yet renewed still holds the old built-in skill: the name it was merged into stands for it.
    const feed = path.join(root, 'feed');
    write(path.join(feed, 'app-settings', 'SKILL.md'), '---\nname: app-settings\ndescription: The old separate skill.\n---\n\nMARKER-STALE\n');
    const fed = new SkillLibrary({ paths: { workspace: path.join(root, 'workspace'), resources: path.join(root, 'resources') }, clock: new ManualClock(), home: '', feedSkills: () => feed });
    assert.equal(fed.get('app-settings', 'low'), undefined, 'the stale built-in copy is gone');
    assert.deepEqual(fed.resolve('app-settings', 'low'), { name: 'app', page: 'settings' });
    assert.ok(!fed.list('low').some((info) => info.name === 'app-settings'));

    // `app` is tagged for video only: in general it is in the index only because the mode still lists an old name of it.
    assert.ok(!skills.indexFor(agent('low'), GENERAL_MODE).some((info) => info.name === 'app'));
    const listing: ModeInfo = { ...GENERAL_MODE, skills: ['app-settings'] };
    assert.equal(skills.indexFor(agent('low'), listing)[0]?.name, 'app', 'the old name counts as the skill that took it in');

    // A skill of the old name that still exists wins over the alias.
    write(path.join(root, 'workspace', 'skills', 'app-settings', 'SKILL.md'), '---\nname: app-settings\ndescription: Still here.\n---\n\nMine.\n');
    skills.invalidate();
    assert.deepEqual(skills.resolve('app-settings', 'low'), { name: 'app-settings' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('skills.save with page keeps a notepad page in my own folder: the built-in stays as shipped, others do not see it', async () => {
  const { root, workspace, resources, skills } = fixture();
  try {
    const ctx = toolContext(skills, 'low', workspace);
    const saved = JSON.parse(textOf(await saveTool.run({ name: 'app', page: 'my-mail-text', text: 'Dear X,\n\nMARKER-NOTEPAD', description: 'I open this when I write the weekly mail.' } as never, ctx)));
    const overlay = path.join(workspace, 'agents', 'low', 'skills', 'app');
    assert.deepEqual(saved, { ok: true, name: 'app', page: 'my-mail-text', file: path.join(overlay, 'my-mail-text.md'), opens: 'knowledge.open app/my-mail-text' });
    assert.equal(readFileSync(saved.file, 'utf8'), '---\ndescription: "I open this when I write the weekly mail."\n---\n\nDear X,\n\nMARKER-NOTEPAD\n');
    assert.ok(!existsSync(path.join(overlay, 'SKILL.md')), 'an overlay folder, no copy of the skill');
    assert.ok(!existsSync(path.join(resources, 'skills', 'app', 'my-mail-text.md')), 'the built-in folder is untouched');
    assert.equal(skills.get('app', 'low')!.info.source, 'builtin', 'the skill itself is still the shipped one');

    assert.deepEqual(skills.pages('app', 'low').map((page) => page.name), ['look', 'my-mail-text', 'settings']);
    assert.deepEqual(skills.pages('app', 'top').map((page) => page.name), ['look', 'settings'], 'my manager does not see my notepad');
    assert.deepEqual(skills.pages('app', 'other').map((page) => page.name), ['look', 'settings']);
    assert.match(await open(ctx, { id: 'app/my-mail-text' }), /MARKER-NOTEPAD/);

    // Saving again without a description keeps it; an own page of a shipped name comes first for me.
    await saveTool.run({ name: 'app', page: 'my-mail-text', text: 'Dear Y,' } as never, ctx);
    assert.match(readFileSync(saved.file, 'utf8'), /^---\ndescription: "I open this when I write the weekly mail\."\n---\n\nDear Y,\n$/);
    await saveTool.run({ name: 'app', page: 'settings', text: 'My own steps. MARKER-MINE' } as never, ctx);
    assert.match(await open(ctx, { id: 'app/settings' }), /MARKER-MINE/);
    assert.match(await open(toolContext(skills, 'other'), { id: 'app/settings' }), /MARKER-SETTINGS-BODY/, 'others still get the shipped page');

    // An old name saves into what it became; a skill that does not exist yet becomes mine, in every mode.
    const viaAlias = JSON.parse(textOf(await saveTool.run({ name: 'app-settings', page: 'steps', text: 'x' } as never, ctx)));
    assert.equal(viaAlias.name, 'app');
    const fresh = JSON.parse(textOf(await saveTool.run({ name: 'my-notes', page: 'invoice-text', text: 'Invoice no. {n}', description: 'I open this when I write an invoice.' } as never, ctx)));
    assert.equal(fresh.name, 'my-notes');
    assert.match(fresh.created, /new and is now mine/);
    assert.ok(existsSync(path.join(workspace, 'agents', 'low', 'skills', 'my-notes', 'SKILL.md')));
    assert.ok(skills.indexFor(agent('low'), GENERAL_MODE).some((info) => info.name === 'my-notes'), 'the new notepad skill is in my catalogue');
    assert.match(catalogueSection({ skills } as never, agent('low'), GENERAL_MODE), /^- my-notes – .*\(pages: invoice-text\)$/m);

    // My own copy of the skill keeps the pages beside it.
    skills.save({ name: 'app', description: 'My app skill.', body: 'Mine.', ownerAgentId: 'low' });
    assert.ok(skills.pages('app', 'low').some((page) => page.name === 'my-mail-text'));
    assert.ok(skills.pages('app', 'low').some((page) => page.name === 'look'), 'the shipped pages still reach my copy');

    for (const page of ['../x', 'SKILL', 'Upper', 'a b', 'skill', 'readme', 'skill.md', 'nul', 'con', 'com1', 'lpt9']) {
      const refused = await saveTool.run({ name: 'app', page, text: 'x' } as never, ctx) as Result;
      assert.equal(refused.isError, true, `page ${page} refused`);
      if (page !== 'Upper') assert.throws(() => skills.savePage({ name: 'app', page, text: 'x', ownerAgentId: 'low' }), /Page names/, `the library refuses ${page} too`);
    }
    assert.match(readFileSync(path.join(workspace, 'agents', 'low', 'skills', 'app', 'SKILL.md'), 'utf8'), /My app skill\./, 'my SKILL.md is still mine');
    const empty = await saveTool.run({ name: 'app', page: 'blank', text: '  ' } as never, ctx) as Result;
    assert.equal(empty.isError, true, 'an empty page is refused');
    const mixed = await saveTool.run({ name: 'app', page: 'x', text: 'x', main: true } as never, ctx) as Result;
    assert.equal(mixed.isError, true, 'main belongs to the skill, not a page');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a saved overlay outlives its parent: no stub on conflict, preserve the old page description on ordinary writes', () => {
  const { root, workspace, skills } = fixture();
  try {
    const orphan = path.join(workspace, 'agents', 'top', 'skills', 'warehouse');
    const page = path.join(orphan, 'catalogue-import.md');
    write(page, '---\ndescription: "The original description."\n---\n\nAn ordinary page.');
    const args = { ...learned, name: 'warehouse', ownerAgentId: 'top' };
    assert.throws(() => skills.savePage(args), /ordinary page/);
    assert.equal(existsSync(path.join(orphan, 'SKILL.md')), false);
    assert.match(readFileSync(page, 'utf8'), /An ordinary page/);
    const saved = skills.savePage({ ...args, lesson: undefined });
    assert.equal(saved.description, 'The original description.');
    assert.equal(saved.created, true);
    const lesson = skills.savePage({ ...args, page: 'second-case' });
    rmSync(path.join(orphan, 'SKILL.md'));
    skills.invalidate();
    assert.throws(() => skills.savePage({ ...args, page: 'second-case', lesson: undefined }), /lesson.revises/);
    assert.equal(existsSync(path.join(orphan, 'SKILL.md')), false);
    assert.match(readFileSync(lesson.file, 'utf8'), /Set just the stock code/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const learned = {
  name: 'app', page: 'catalogue-import', text: 'General import lost the initial zeros. Set just the stock code column to text.',
  lesson: { when: 'Stock codes are identifiers', except: 'Quantities used in sums', check: 'Reopen the export: 0042 stays 0042 and the total is still 7.' },
};

test('a checked method reaches a fresh reader before a long skill, not the prompt or another branch', async () => {
  const { root, workspace, resources, skills } = fixture();
  try {
    const file = path.join(resources, 'skills', 'app', 'SKILL.md');
    const original = readFileSync(file, 'utf8') + 'Long instructions. '.repeat(480);
    write(file, original);
    const top = toolContext(skills, 'top', workspace);
    const saved = JSON.parse(textOf(await saveTool.run({ ...learned, name: 'app-guide' } as never, top)));
    assert.equal(saved.name, 'app');
    assert.match(saved.revision, /^[a-f0-9]{16}$/);
    assert.equal(readFileSync(file, 'utf8'), original);
    const fresh = new SkillLibrary({ paths: { workspace, resources }, clock: new ManualClock(), home: '', chain: id => id === 'low' ? ['top'] : [] });
    const report = toolContext(fresh, 'low', workspace);
    const catalogue = catalogueSection({ skills: fresh } as never, agent('low'), { ...GENERAL_MODE, key: 'video' });
    assert.match(catalogue, /catalogue-import/);
    assert.doesNotMatch(catalogue, /Stock codes|initial zeros|0042/);
    const skill = await open(report, { id: 'app' });
    assert.match(skill, /knowledge.open app\/catalogue-import – When: Stock codes are identifiers · Except: Quantities used in sums/);
    assert.match(skill, /page 1 of 2/);
    assert.doesNotMatch(skill, /initial zeros|0042/);
    const lesson = await open(report, { id: 'skill:app/catalogue-import' });
    for (const part of [saved.revision, learned.lesson.when, learned.lesson.except, learned.text, learned.lesson.check]) assert.ok(lesson.includes(part), part);
    assert.doesNotMatch(await open(toolContext(fresh, 'other', workspace), { id: 'app' }), /catalogue-import|Stock codes/);
    // A report can adapt the method in its own overlay, not rewrite the manager's.
    const local = { ...learned, text: 'Local importer: choose plain text.', lesson: { ...learned.lesson, revises: saved.revision } };
    const mine = JSON.parse(textOf(await saveTool.run(local as never, report)));
    assert.notEqual(mine.file, saved.file);
    assert.match(await open(report, { id: 'app/catalogue-import' }), /Local importer/);
    assert.doesNotMatch(await open(top, { id: 'app/catalogue-import' }), /Local importer/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('one page per method: revise the current result, refuse a stale correction and never replace plain pages', async () => {
  const { root, workspace, skills } = fixture();
  try {
    const ctx = toolContext(skills, 'top', workspace);
    const save = async (args: object) => saveTool.run(args as never, ctx) as Promise<Result>;
    const a = { ...learned, name: 'stock-sheets', description: 'I open this when I import stock sheets.' };
    for (const invalid of [
      { ...a, page: undefined }, { ...a, main: true }, { ...a, from: 'outside' },
      { ...a, lesson: { ...a.lesson, check: '  ' } }, { ...a, lesson: { ...a.lesson, except: '' } },
      { ...a, lesson: { ...a.lesson, revises: '1234567890abcdef' } },
    ]) {
      assert.equal((await save(invalid)).isError, true);
      assert.equal(skills.get(a.name, 'top'), undefined, 'not even a stub');
    }
    const original = await open(ctx, { id: 'app/settings' });
    assert.equal((await save({ ...learned, page: 'settings' })).isError, true);
    assert.equal(await open(ctx, { id: 'app/settings' }), original);
    const saved = JSON.parse(textOf(await save(a)));
    assert.ok(saved.created);
    assert.equal(skills.get(a.name, 'top')!.info.description, a.description);
    assert.equal(JSON.parse(textOf(await save(a))).revision, saved.revision, 'retry');
    const second = { ...a, page: 'another-case', text: 'Keep this second case as well.' };
    assert.equal(JSON.parse(textOf(await save(second))).ok, true);
    const correction = { ...a, text: 'Choose text before opening the file, not afterward.',
      lesson: { ...a.lesson, when: 'Codes include leading zeros', revises: saved.revision } };
    const updated = JSON.parse(textOf(await save(correction)));
    assert.notEqual(updated.revision, saved.revision);
    for (const stale of [a, { ...correction, text: 'An older answer.' }, { ...a, lesson: undefined, text: 'Overwrite without opening.' }]) {
      const result = await save(stale);
      assert.equal(result.isError, true);
      assert.match(textOf(result), /lesson.revises/);
    }
    const page = await open(ctx, { id: 'stock-sheets/catalogue-import' });
    assert.ok(page.includes(updated.revision));
    assert.match(page, /Codes include leading zeros[\s\S]*before opening/);
    assert.doesNotMatch(page, /Stock codes|General import|older answer/);
    assert.match(await open(ctx, { id: 'stock-sheets/another-case' }), /Keep this second case/);
    assert.equal(skills.pages(a.name, 'top').length, 2);
    const sameLength = { ...correction, text: correction.text.replace('file', 'book'), lesson: { ...correction.lesson, revises: updated.revision } };
    const again = JSON.parse(textOf(await save(sameLength)));
    assert.notEqual(again.revision, updated.revision);
    const latest = await open(ctx, { id: 'stock-sheets/catalogue-import' });
    assert.ok(latest.includes(again.revision));
    assert.match(latest, /opening the book/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('my page comes first also on another agent\'s skill; a changed page shows its new description; a huge file does not open', async () => {
  const { root, workspace, skills } = fixture();
  try {
    // "other" stands apart from low's route; low still sees other's skill, as nothing else has its name.
    const theirs = path.join(workspace, 'agents', 'other', 'skills', 'their-notes');
    write(path.join(theirs, 'SKILL.md'), '---\nname: their-notes\ndescription: Notes of other.\n---\n\nTheirs.\n');
    write(path.join(theirs, 'steps.md'), '# Steps\n\nMARKER-THEIRS\n');
    skills.invalidate();
    assert.equal(skills.get('their-notes', 'low')?.info.ownerAgentId, 'other');
    const mine = skills.savePage({ name: 'their-notes', page: 'steps', text: 'MARKER-MINE', ownerAgentId: 'low' });
    assert.equal(mine.file, path.join(workspace, 'agents', 'low', 'skills', 'their-notes', 'steps.md'));
    assert.equal(skills.pages('their-notes', 'low').find((page) => page.name === 'steps')?.file, mine.file, 'my own page wins over the copy I only see');
    assert.match(readFileSync(path.join(theirs, 'steps.md'), 'utf8'), /MARKER-THEIRS/, 'their page stays as it was');

    // The page list reads a page's description again once the file changed.
    const look = path.join(root, 'resources', 'skills', 'app', 'look.md');
    assert.equal(skills.pages('app', 'low').find((page) => page.name === 'look')?.description, 'I open this when the look is to change.');
    write(look, '---\ndescription: "I open this when colours are to change."\n---\n\n# Look\n');
    skills.invalidate();
    assert.equal(skills.pages('app', 'low').find((page) => page.name === 'look')?.description, 'I open this when colours are to change.');

    write(path.join(root, 'resources', 'skills', 'app', 'scripts', 'big.txt'), 'x'.repeat(2 * 1024 * 1024 + 1));
    const big = await openTool.run({ id: 'app', file: 'scripts/big.txt' } as never, toolContext(skills, 'low')) as Result;
    assert.equal(big.isError, true);
    assert.match(textOf(big), /scripts\/big\.txt has 2048 KB; files up to 2 MB open here\./);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('walkthrough on the shipped skills: catalogue → autark → its settings page → a notepad page I open again', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-pages-walk-'));
  try {
    const workspace = path.join(root, 'workspace');
    const skills = new SkillLibrary({ paths: { workspace, resources: RESOURCES }, clock: new ManualClock(), home: '' });
    const me = agent('builder');
    const catalogue = catalogueSection({ skills } as never, me, GENERAL_MODE);
    const line = catalogue.split('\n').find((one) => one.startsWith('- autark – '));
    assert.ok(line, `autark is in the catalogue:\n${catalogue}`);
    assert.match(line, /setting/);
    assert.match(line, /\(pages: [^)]*settings/);
    for (const name of ['chats', 'skills', 'money', 'writing-style']) {
      assert.equal(catalogue.split('\n').filter((row) => row.startsWith(`- ${name} – `)).length, 1, 'always-skill listed once: ' + name);
    }
    for (const old of ['app-settings', 'app-guide', 'task-ownership', 'phone-access', 'writing-skills', 'team-coordination']) {
      assert.ok(!catalogue.includes(`- ${old} – `), `${old} is merged`);
    }

    const ctx = toolContext(skills, 'builder', workspace);
    const autark = await open(ctx, { id: 'autark' });
    assert.match(autark, /^Skill autark, loaded/);
    assert.match(autark, /\n- settings – I open this when/);
    const settingsFile = readFileSync(path.join(RESOURCES, 'skills', 'autark', 'settings.md'), 'utf8');
    const heading = /^# .+$/m.exec(settingsFile)![0];
    assert.ok(!autark.includes(heading), 'the settings page is not in the skill\'s text');

    const settings = await open(ctx, { id: 'autark/settings' });
    assert.match(settings, /^Skill autark, page settings, loaded for this work/);
    assert.ok(settings.includes(heading));
    assert.match(await open(ctx, { id: 'app-settings' }), /^\(app-settings is now the page autark\/settings\)/, 'an old note that names app-settings still lands');

    const saved = JSON.parse(textOf(await saveTool.run({ name: 'autark', page: 'my-dark-mode', text: 'settings.change {"set": {"preferences.theme": "dark"}}', description: 'I open this when the person wants dark mode again.' } as never, ctx)));
    assert.equal(saved.opens, 'knowledge.open autark/my-dark-mode');
    assert.ok(saved.file.startsWith(path.join(workspace, 'agents', 'builder', 'skills', 'autark')), saved.file);
    assert.match(await open(ctx, { id: 'autark/my-dark-mode' }), /"preferences\.theme": "dark"/);
    assert.match(catalogueSection({ skills } as never, me, GENERAL_MODE), /^- autark – .*my-dark-mode/m, 'my page shows on my catalogue line');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
