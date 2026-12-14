// The team's standard SYSTEM.md (org/standard.ts): SYSTEM.md holds only the agent's own text.
// - one prompt file, standard.md (KI-Texte 02.12.2026): the kind picks its {{#leads}} / {{^leads}} parts; the mode stance stands once,
//   in "What <name> and I agreed" (security/agreements.ts – owner 06.12.2026: each rule once), so both modes read the same text;
// - standardHow is the rendered "# How I work" of a kind, read from the shipped standard (the person's own version wins);
// - a hire's file has the role and what-I-have-here parts, no How I work and no comment;
// - the old "<!-- Autark standard: … -->" block of an older file is dropped by the next write of the text; a text of nothing
//   but that block writes nothing, so it can never become the newer file on a linked PC and replace the real text;
// - the prompt with and without an old block: context/prompt.test.ts.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { systemMdValues } from '../../../src/runtime/org/hire.ts';
import { STANDARD, standardHow, standardValues, withoutOldStandard, type StandardKind } from '../../../src/runtime/org/standard.ts';
import { defaultSettings } from '../../../src/runtime/settings/defaults.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';

const settings = defaultSettings({ locale: 'en-US', timezone: 'UTC' });
settings.profile.name = 'Ada';
const prompts = new PromptTemplates(() => path.join(RESOURCES, 'prompts'));
const OLD = '<!-- Autark standard: agent · 0123abcd\nThe team\'s standard SYSTEM.md for this kind of agent.\n\n# How I work\nA -- > B\n-->';

function org() {
  const systemMd = (values: Readonly<Record<string, string>>, kind: StandardKind) => prompts.renderText(STANDARD, { ...systemMdValues(settings), ...values, ...standardValues(kind) });
  return new Org({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents'), systemMd });
}

test('one standard: the kind picks Leading or Doing my part, the mode changes nothing; standardHow is the rendered "# How I work"', () => {
  assert.deepEqual(['manager', 'assistant', 'worker'].map((kind) => standardValues(kind as StandardKind).leads), ['yes', '', '']);
  const values = { user_name: 'Ada' };
  const secure = standardHow(prompts, 'worker', values, 'secure');
  assert.equal(secure, standardHow(prompts, 'worker', values, 'trust'), 'the mode stance stands once, in the agreements section – the standard reads the same in both modes');
  assert.ok(!secure.includes('runs this PC in'), 'no second copy of the mode line');
  assert.doesNotMatch(secure, /\{\{|\n\n\n/, 'no placeholder or empty line is left by a hidden part');
  const worker = standardHow(prompts, 'worker', values);
  const lead = standardHow(prompts, 'manager', values);
  assert.match(worker, /^# How I work\nI work for Ada like a capable colleague/);
  assert.ok(worker.includes('\n## Doing my part\n') && !worker.includes('## Leading'));
  assert.ok(lead.includes('\n## Leading\n') && !lead.includes('## Doing my part') && !lead.includes('## My role'), 'the manager standard leads; its role part is not in it');
  assert.equal(standardHow(prompts, 'assistant', values), worker, 'an assistant reads the agent standard');
  assert.equal(standardHow({ renderText: () => '' }, 'worker', values), '', 'no standard installed: nothing');
  assert.equal(standardHow({ renderText: () => 'Not a standard.' }, 'worker', values), '', 'a text that does not begin with How I work is no standard');
});

test('an old comment block goes with the next write; the rest of the text is untouched', () => {
  assert.equal(withoutOldStandard('# Mine\nText.'), '# Mine\nText.');
  assert.equal(withoutOldStandard(`# Mine\nText.\n\n${OLD}`), '# Mine\nText.');
  assert.equal(withoutOldStandard(`# Mine\n\n${OLD}\n\nMore of mine.\n\n${OLD}`), '# Mine\n\nMore of mine.', 'every copy, a "-- >" inside cannot end it early');
  assert.equal(withoutOldStandard('# Mine\n<!-- my own note -->\nText.'), '# Mine\n<!-- my own note -->\nText.', 'a comment of the agent\'s own stays');
  assert.equal(withoutOldStandard(OLD), '');
});

test('a hire\'s file: role and what it has here, no How I work, no comment; the leader\'s file is the same shape', () => {
  const o = org();
  const manager = o.ensureSeed()!;
  const writer = o.create({ template: 'writer', name: 'Wes', createdBy: manager.id });
  for (const agent of [manager, writer]) {
    const text = o.instructions(agent.id);
    assert.ok(text.startsWith('## My role\n') && text.includes('\n## What I have here\n'), text.slice(0, 80));
    assert.doesNotMatch(text, /# How I work|<!--|\{\{/);
  }
});

test('an edit of an older file drops its comment; an edit of nothing but the comment writes nothing', () => {
  const o = org();
  const wes = o.create({ name: 'Wes', role: 'Writer', instructions: 'Write tight.', createdBy: HUMAN_ID });
  o.update(wes.id, { instructions: `# How I work\nMy way.\n\n## My role\nWriter.\n\n${OLD}` }, { by: wes.id });
  assert.equal(o.instructions(wes.id), '# How I work\nMy way.\n\n## My role\nWriter.', 'the block is gone, my text stays');
  o.update(wes.id, { instructions: OLD }, { by: HUMAN_ID });
  assert.equal(o.instructions(wes.id), '# How I work\nMy way.\n\n## My role\nWriter.', 'a comment-only text replaces nothing');
  o.update(wes.id, { instructions: '' }, { by: HUMAN_ID });
  assert.equal(o.instructions(wes.id), '', 'an empty text, written on purpose, is still the person\'s to write');
  const hired = o.create({ name: 'Ida', role: 'Editor', instructions: `## My role\nEditor.\n\n${OLD}`, createdBy: HUMAN_ID });
  assert.ok(!o.instructions(hired.id).includes('<!--'), 'a hire from an older text starts without it');
});

test('one-time conversion: an untouched copy of the standard goes with its comment, an edited one stays', () => {
  const held = '# How I work\nI own outcomes.\n\n## Judgment\n- A --> B';
  const block = `<!-- Autark standard: agent · 0123abcd\nThe team's standard.\n\n${held.replaceAll('-->', '-- >')}\n-->`;
  const role = '## My role\nWriter.';
  assert.equal(withoutOldStandard(`# How I work\nI own   outcomes.\n\n## Judgment\n- A --> B\n\n${role}\n\n${block}`), role, 'equal (whitespace apart): the shipped standard applies now');
  const edited = `# How I work\nI own outcomes, sharpened.\n\n${role}`;
  assert.equal(withoutOldStandard(`${edited}\n\n${block}`), edited, 'edited: stays the agent\'s own, only the comment goes');
  assert.equal(withoutOldStandard(block), '', 'a comment alone is nothing (and is never written)');
});