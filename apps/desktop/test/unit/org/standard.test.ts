// "# How I work" (org/standard.ts): SYSTEM.md holds only the agent's own text, the shipped areas are read from their files.
// - standardHow joins them, the same for every mode, with "## Leading" after them for one who leads; a company's own copy from before stays in force with its parts;
// - the old "<!-- Autark standard: … -->" block of an older file is dropped by the next write of the text; a text of nothing
//   but that block writes nothing, so it can never become the newer file on a linked PC and replace the real text;
// - the prompt with and without an old block: context/prompt.test.ts.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Org } from '../../../src/runtime/org/service.ts';
import { HOW_FILES, PromptTemplates, renderTemplate } from '../../../src/runtime/context/templates.ts';
import { standardHow, standardValues, withoutOldStandard, type StandardKind } from '../../../src/runtime/org/standard.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { clock, memoryDb, recordingBus, RESOURCES } from '../store/helpers.ts';

const prompts = new PromptTemplates(() => path.join(RESOURCES, 'prompts'));
const OLD = '<!-- Autark standard: agent · 0123abcd\nThe team\'s standard SYSTEM.md for this kind of agent.\n\n# How I work\nA -- > B\n-->';

function org() {
  return new Org({ db: memoryDb(), bus: recordingBus().bus, clock: clock(), templatesDir: path.join(RESOURCES, 'agents') });
}

test('How I work: the shipped areas in their order, the same for each mode and for all who do not lead', () => {
  const how = standardHow(prompts, 'worker', {});
  assert.ok(how.startsWith('# How I work\n'), how.slice(0, 60));
  assert.doesNotMatch(how, /\{\{|\n\n\n|<!--/, 'no placeholder, comment or empty line is left');
  for (const kind of ['assistant', 'worker'] as const) {
    for (const mode of ['trust', 'secure'] as const) assert.equal(standardHow(prompts, kind, {}, mode), how);
  }
  assert.doesNotMatch(how, /## Leading/);
  const areas = HOW_FILES.map((name) => prompts.standardText(name));
  let at = -1;
  for (const area of areas) {
    const next = how.indexOf(area.trim().split('\n').at(-1)!);
    assert.ok(next > at, `each area once, in order: ${area.slice(0, 40)}`);
    at = next;
  }
  assert.equal(standardHow({ renderText: () => '' }, 'worker', {}), '', 'none installed: nothing');
  assert.equal(standardHow({ renderText: () => 'Not a standard.' }, 'worker', {}), '', 'a text that does not begin with How I work is none');
});

// CEO 8-S5/S6/S8: "einen Systemraum für Agenten (workers) und einen für Manager" – delegate, turn a recurring ask into a lasting
// fix, find out why a person declines, shield the team and the person.
test('one who leads gets the shipped areas and then "## Leading"; a company\'s own copy from before stands without it', () => {
  const worker = standardHow(prompts, 'worker', {});
  for (const mode of ['trust', 'secure'] as const) {
    const manager = standardHow(prompts, 'manager', {}, mode);
    assert.ok(manager.startsWith(`${worker}\n\n## Leading\n`), manager.slice(worker.length, worker.length + 40));
    assert.doesNotMatch(manager, /\{\{|\n\n\n|<!--/);
    for (const thought of ['lasting fix', 'When a person declines, I find out why', 'I stand between the person and my team']) assert.ok(manager.includes(thought), thought);
  }
  const companyCopy = { renderText: () => '# How I work\nOurs.', resolve: () => ({ text: '# How I work\nOurs.', level: 'company' as const }), standardText: (name: Parameters<typeof prompts.standardText>[0]) => (name === 'work-leading' ? '## Leading\nX.' : prompts.standardText(name)) };
  for (const [beta, line] of [[false, 'A line reaches someone only as a `<chat'], [true, 'A line reaches someone only through chat.send']] as const) {
    const how = standardHow(companyCopy, 'manager', {}, 'trust', beta);
    assert.ok(how.startsWith(`# How I work\nOurs.\n\n${line}`), how);
    assert.equal(how.split('\n').length, 4, 'its text and the delivery line that is true now, no Leading');
  }
});

test('a company\'s own copy from before keeps its parts for one who leads and for each mode', () => {
  assert.deepEqual(['manager', 'assistant', 'worker'].map((kind) => standardValues(kind as StandardKind).leads), ['yes', '', '']);
  const own = { renderText: (_name: string, values: Readonly<Record<string, string>>) => renderTemplate('# How I work\nFor {{user_name}}.{{#leads}} I lead.{{/leads}}{{#secure}} Secure.{{/secure}}\n\n## My role\n{{role}}.', values) };
  assert.equal(standardHow(own, 'manager', { user_name: 'Ada' }), '# How I work\nFor Ada. I lead.');
  assert.equal(standardHow(own, 'worker', { user_name: 'Ada' }, 'secure'), '# How I work\nFor Ada. Secure.');
});

test('an old comment block goes with the next write; the rest of the text is untouched', () => {
  assert.equal(withoutOldStandard('# Mine\nText.'), '# Mine\nText.');
  assert.equal(withoutOldStandard(`# Mine\nText.\n\n${OLD}`), '# Mine\nText.');
  assert.equal(withoutOldStandard(`# Mine\n\n${OLD}\n\nMore of mine.\n\n${OLD}`), '# Mine\n\nMore of mine.', 'every copy, a "-- >" inside cannot end it early');
  assert.equal(withoutOldStandard('# Mine\n<!-- my own note -->\nText.'), '# Mine\n<!-- my own note -->\nText.', 'a comment of the agent\'s own stays');
  assert.equal(withoutOldStandard(OLD), '');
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