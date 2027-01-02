// Hire seed (org/hire.ts): every new agent starts from Autark's SYSTEM.md (resources/prompts/system.md) filled in – its name,
// its role, one of two sentences for one who leads or does not, and its template's or creator's text as its job. "# How I work"
// is never copied into the file (the prompt reads it). A text that begins with "# Me" or "# How I work" is a whole SYSTEM.md.
// Without the template (a fake, a test profile) a hire is unchanged.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { withSystemMd } from '../../../src/runtime/org/hire.ts';
import { meText } from '../../../src/runtime/org/me.ts';
import type { StandardKind } from '../../../src/runtime/org/standard.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';

const prompts = new PromptTemplates(() => path.join(RESOURCES, 'prompts'));
type Facts = { name: string; role: string; job: string };
const systemMd = (facts: Facts, kind: StandardKind) => meText(prompts, { ...facts, leads: kind === 'manager' });
const LEADS = /\nI lead: I turn a goal into work that has an owner and an agreed end/;
const ACTS = /\nI act on my own initiative within my role\./;

function setup(template: (facts: Facts, kind: StandardKind) => string | undefined = systemMd) {
  return new Org({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents'), systemMd: template });
}

test('a role heading, further headings and a whole SYSTEM.md: what the creator wrote is kept, nothing is said twice', () => {
  const org = setup();
  const clara = org.create({ name: 'Clara', role: 'Writer', instructions: '## My role\nI write the letters.', createdBy: HUMAN_ID });
  assert.match(org.instructions(clara.id), /\nMy job: I write the letters\.$/, 'the heading from before is not needed below "# Me"');
  const rio = org.create({ name: 'Rio', role: 'Researcher', instructions: 'Find sources.\n\n## What I have here\n- Only the shared drive.', createdBy: HUMAN_ID });
  assert.match(org.instructions(rio.id), /\nMy job: Find sources\.\n\n## What I have here\n- Only the shared drive\.$/);
  const headed = org.create({ name: 'Hal', role: 'Planner', instructions: '## Ground rules\n- Ask first.', createdBy: HUMAN_ID });
  assert.match(org.instructions(headed.id), /^# Me\nI am Hal, Planner\.\n[^\n]+\n\n## Ground rules\n- Ask first\.$/, 'a text with its own heading stands below the head');
  for (const whole of ['# How I work\nMy own way.\n\n## My role\nWriter.', '# Me\nI am Mo and nobody else.']) {
    const mo = org.create({ role: 'Writer', instructions: whole, createdBy: HUMAN_ID });
    assert.equal(org.instructions(mo.id), whole, 'a whole SYSTEM.md is taken as it is');
  }
  const refined = org.update(rio.id, { instructions: `${org.instructions(rio.id)}\n- Hosting renewals are settled.` }, { by: HUMAN_ID });
  assert.match(org.instructions(refined.id), /Hosting renewals are settled/);
});

test('without the template a hire is unchanged; a text that would not fit beside it stays the creator\'s', () => {
  const plain = setup(() => undefined);
  const bare = plain.create({ name: 'Bo', role: 'Helper', instructions: 'Help.', createdBy: HUMAN_ID });
  assert.equal(plain.instructions(bare.id), 'Help.');
  const head = (job: string) => `# Me\nI am Bo.${job ? `\nMy job: ${job}` : ''}`;
  assert.equal(withSystemMd('Help.', () => undefined), 'Help.');
  assert.equal(withSystemMd('Help.', head), '# Me\nI am Bo.\nMy job: Help.');
  assert.equal(withSystemMd('x'.repeat(59_990), head), 'x'.repeat(59_990));
});
