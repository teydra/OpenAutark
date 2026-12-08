// Hire seed (org/hire.ts): every new agent starts from the team's standard SYSTEM.md of its kind (org/standard.ts:
// standard.md with its parts for one who leads or not), rendered with the person's name and the hire's role –
// "## My role" with its template's or creator's instructions right below the role lines, then "## What I have here"; the
// standard's "# How I work" is not copied (the prompt reads it). A text that begins with "# How I work" is a whole SYSTEM.md;
// one that begins with "## My role" is the whole own part. Without the standard (no prompt, a fake) a hire is unchanged.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { systemMdValues, withSystemMd } from '../../../src/runtime/org/hire.ts';
import { STANDARD, standardValues, type StandardKind } from '../../../src/runtime/org/standard.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';

const settings = defaultSettings({ locale: 'en-US', timezone: 'UTC' });
settings.profile.name = 'Ada';
const prompts = new PromptTemplates(() => path.join(RESOURCES, 'prompts'));
const systemMd = (values: Readonly<Record<string, string>>, kind: StandardKind = 'worker') => prompts.renderText(STANDARD, { ...systemMdValues(settings), ...values, ...standardValues(kind) });
const HAVE = /\n\n## What I have here\n- This PC is my workplace: its files and apps, [^\n]*Ada's logins[^\n]*\n- Money: how I handle it stands in what Ada and I agreed; within that I weigh a purchase the way my skill money does\.\n- Under Ada's name: [^\n]*\n- Agreements with Ada: none yet\.$/;
const START = 'In my first turn I set my role (agents.update). I keep the name the person gave me';

function setup(template: (values: Readonly<Record<string, string>>, kind: StandardKind) => string | undefined = systemMd) {
  return new Org({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents'), systemMd: template });
}

test('a hire starts from the standard of its kind – its role with the template text, what it has here; How I work stays out of the file', () => {
  const org = setup();
  const manager = org.ensureSeed()!;
  assert.doesNotMatch(org.instructions(manager.id), /# How I work|## Leading|<!--/, 'the standard\'s How I work is read at prompt time, never copied');
  assert.ok(org.instructions(manager.id).startsWith(`## My role\nPersonal manager.\n${START}`), 'its role line, then the line about making it its own');
  assert.match(org.instructions(manager.id), /\n\nI am the person's personal manager – their right hand/, 'the template text follows its role lines');
  assert.match(org.instructions(manager.id), HAVE, 'what it has here closes the text');
  assert.doesNotMatch(org.instructions(manager.id), /This is my SYSTEM\.md|\{\{|\}\}/, 'no preface, no placeholder');
  const writer = org.create({ template: 'writer', name: 'Wes', createdBy: manager.id });
  assert.ok(org.instructions(writer.id).startsWith('## My role\n'));
  assert.ok(org.instructions(writer.id).includes(`\n\n${org.template('writer')!.instructions.trim()}\n\n## What I have here`));
  assert.doesNotMatch(org.instructions(writer.id), /report to (Ada|Manager)/, 'the name of its manager is not frozen into the text');
  const own = org.create({ name: 'Quill', role: 'Editor', instructions: 'Edit tight.', createdBy: HUMAN_ID });
  assert.ok(org.instructions(own.id).includes(`## My role\nEditor.\n${START}`) && org.instructions(own.id).includes('\n\nEdit tight.\n\n## What I have here\n'));
  assert.match(org.instructions(own.id), HAVE);
});

test('an own what-I-have part, a whole own part and a whole SYSTEM.md are taken as they are', () => {
  const org = setup();
  const ownWhat = org.create({ name: 'Rio', role: 'Researcher', instructions: 'Find sources.\n\n## What I have here\n- Only the shared drive.', createdBy: HUMAN_ID });
  assert.equal((org.instructions(ownWhat.id).match(/## What I have here/g) ?? []).length, 1, 'an own what-I-have part replaces the standard\'s');
  assert.match(org.instructions(ownWhat.id), /- Only the shared drive\.$/);
  const whole = org.create({ name: 'Clara', role: 'Writer', instructions: '## My role\nI am Clara.', createdBy: HUMAN_ID });
  assert.match(org.instructions(whole.id), /^## My role\nI am Clara\.\n\n## What I have here\n/, 'one role heading, what I have here below');
  assert.equal((org.instructions(whole.id).match(/## My role/g) ?? []).length, 1);
  const mine = org.create({ name: 'Mo', role: 'Writer', instructions: '# How I work\nMy own way.\n\n## My role\nWriter.', createdBy: HUMAN_ID });
  assert.equal(org.instructions(mine.id), '# How I work\nMy own way.\n\n## My role\nWriter.', 'an own How I work keeps the whole text');
  const refined = org.update(ownWhat.id, { instructions: `${org.instructions(ownWhat.id)}\n- Hosting renewals are settled (Ada, 05.11.).` }, { by: HUMAN_ID });
  assert.match(org.instructions(refined.id), /Hosting renewals are settled/);
});

test('without the standard a hire is unchanged; a text that would not fit beside it stays the person\'s', () => {
  const plain = setup(() => undefined);
  const bare = plain.create({ name: 'Bo', role: 'Helper', instructions: 'Help.', createdBy: HUMAN_ID });
  assert.equal(plain.instructions(bare.id), 'Help.');
  assert.equal(withSystemMd('Help.', ''), 'Help.');
  assert.equal(withSystemMd('Mine.', '## My role\nR.\n\n## What I have here\n- this PC'), '## My role\nR.\n\nMine.\n\n## What I have here\n- this PC', 'the own text sits between the role line and what I have here');
  assert.equal(withSystemMd('## My role\nMine.', '# How I work\nH.\n\n## My role\nR.\n\n## What I have here\n- this PC'), '## My role\nMine.\n\n## What I have here\n- this PC', 'the standard\'s How I work is never copied');
  assert.equal(withSystemMd('Mine.', '# How I work\nH.\n\n## My role\nR.\n\n## What I have here\n- this PC'), '## My role\nR.\n\nMine.\n\n## What I have here\n- this PC');
  assert.equal(withSystemMd('x'.repeat(59_990), '## My role\nR.\n\n## What I have here\n- this PC'), 'x'.repeat(59_990));
  assert.deepEqual(systemMdValues(settings), { owner: 'Ada', user_name: 'Ada' });
  // 19.11.2026: one PC line for every mode – the mode itself is the stable prompt's "What Ada and I agreed"
  assert.match(systemMd({ role: 'Helper' }), /\n\n## My role\nHelper\.\n[^\n]+\n\n## What I have here\n- This PC is my workplace: its files and apps, [^\n]*stands under "What Ada and I agreed"\./);
});

test('B-047: a hire without a name gets a free human first name and keeps the template role', () => {
  const org = setup();
  const manager = org.ensureSeed()!;
  assert.equal(manager.name, 'Manager', 'the seed keeps its role as a name until it names itself');
  const first = org.create({ template: 'researcher', createdBy: manager.id });
  const second = org.create({ template: 'researcher', createdBy: manager.id });
  for (const hire of [first, second]) {
    assert.match(hire.name, /^\p{Lu}\p{Ll}+$/u, `a first name, not a role: ${hire.name}`);
    assert.equal(hire.role, 'Researcher');
  }
  assert.notEqual(first.name, second.name, 'names stay unique');
  assert.equal(org.create({ template: 'writer', name: 'Writer', createdBy: HUMAN_ID }).name, 'Writer', 'an explicit name is the creator\'s choice (agents.create checks it)');
});
