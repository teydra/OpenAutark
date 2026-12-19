// "# Me" (org/me.ts) and how a SYSTEM.md from before 19.12.2026 comes over: the file on disk is never touched, the prompt
// puts the head above what it says, and of its text only lines that Autark itself wrote are left out of the reading.
// jobOf (org/system-parts.ts) gives what an agent is there for out of either shape.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { meText, renamedMe, withMe, withoutOldTemplateLines } from '../../../src/runtime/org/me.ts';
import { jobOf, ownHowIWork } from '../../../src/runtime/org/system-parts.ts';
import { fixture, RESOURCES, route, VIDEO_MODE } from '../context/fixture.ts';

const prompts = new PromptTemplates(() => path.join(RESOURCES, 'prompts'));
const facts = { name: 'Mara', role: 'Researcher', leads: false };
const HEAD = meText(prompts, facts);

/** A hire's file as Autark wrote it until 19.12.2026, with `job` as the template's text. */
const before = (job: string) => `## My role
Researcher.
In my first turn I write who I serve, what I do and what good work looks like here (agents.update), keep the name I was given – or choose a first name in Ada's language and say it once – and then delete this line.

${job}

## What I have here
- This PC is my workplace: its files and apps, the browser with Ada's logins and the secrets catalog; how far I go on my own stands under "What Ada and I agreed".
- Agreements with Ada: none yet.`;

test('the head: name and role, one sentence for one who leads or not, the job only when there is one', () => {
  assert.match(HEAD, /^# Me\nI am Mara, Researcher\.\nI act on my own initiative within my role\.[^\n]+$/);
  assert.match(meText(prompts, { ...facts, role: 'Head of design.', leads: true, job: ' The look. ' }), /^# Me\nI am Mara, Head of design\.\nI lead: [^\n]+\nMy job: The look\.$/);
  assert.match(meText(prompts, { ...facts, role: '' }), /^# Me\nI am Mara\.\n/);
});

test('an untouched old file: only its job comes over, Autark\'s own template lines are not read any more', () => {
  const read = withMe(prompts, before('I find sources and say how far I trust them.'), facts);
  assert.equal(read, `${HEAD}\n\n## My role\nResearcher.\n\nI find sources and say how far I trust them.`);
  const named = before('I find sources and say how far I trust them.').replace('- This PC is my workplace', '- This PC (teydra-server) is my workplace');
  assert.equal(withMe(prompts, named, facts), read, 'a template that named the PC wrote the same line: it goes too, with the section it pointed to');
});

test('an old file with custom text: every line the agent or a person wrote comes over in its place', () => {
  const custom = `## My role
Researcher for the Leipzig office.

I find sources. I never quote a paper I have not opened.

## What I have here
- This PC is my workplace: its files and apps, the browser with Ada's logins and the secrets catalog; how far I go on my own stands under "What Ada and I agreed". The scanner is on drive S.
- Agreements with Ada:
  - 2026-11-03 – reports go out on Fridays.

## Pinned
- The library card is in the secrets catalog.`;
  assert.equal(withMe(prompts, custom, facts), `${HEAD}\n\n${custom}`, 'a template line someone changed is theirs');
  const mixed = before('I find sources.').replace('- Agreements with Ada: none yet.', '- Agreements with Ada: reports go out on Fridays.');
  const read = withMe(prompts, mixed, facts);
  assert.ok(read.endsWith('\n\n## What I have here\n- Agreements with Ada: reports go out on Fridays.'), read);
  assert.equal(withoutOldTemplateLines('## Notes\n\n## Empty on purpose'), '## Notes\n\n## Empty on purpose', 'nothing of ours in it: not a character changes');
});

test('a file of today\'s shape is the agent\'s own, whatever it says', () => {
  const own = '# Me\nI am Mara. Call me Mar.\n\n## Notes\n- Agreements with Ada: none yet.';
  assert.equal(withMe(prompts, `\n${own}\n`, facts), own);
});

test('an old file with an own "# How I work" on top: its version is used, its role stands under the head', () => {
  const f = fixture();
  const file = '# How I work\nI answer in verse.\n\n## My role\nPoet.\n\n## What I have here\n- A rhyming dictionary.';
  assert.deepEqual(ownHowIWork(file), { how: '# How I work\nI answer in verse.', rest: '## My role\nPoet.\n\n## What I have here\n- A rhyming dictionary.' });
  const poet = f.org.add({ ...f.vid, name: 'Vic', role: 'Poet', instructions: file });
  const { stable } = f.context.prompt({ agent: poet, mode: VIDEO_MODE, route: route() });
  assert.equal((stable.match(/^# How I work$/gm) ?? []).length, 1, 'one How I work: the agent\'s own');
  assert.ok(stable.includes('# How I work\nI answer in verse.'), stable);
  assert.ok(stable.includes('# Me\nI am Vic, Poet.\n') && stable.includes('\n\n## My role\nPoet.\n\n## What I have here\n- A rhyming dictionary.'), stable);
  assert.equal(f.org.instructions(poet.id), file, 'the file itself is untouched');
});

test('a new name or role changes the name line while it stands as the app wrote it, and nothing else', () => {
  const was = { name: 'Mara', role: 'Researcher' };
  const now = { name: 'Mia', role: 'Head of research' };
  const text = `${HEAD}\nMy job: Mara finds sources.`;
  assert.equal(renamedMe(prompts, text, was, now), text.replace('I am Mara, Researcher.', 'I am Mia, Head of research.'));
  const own = '# Me\nI am Mara, the one for hard questions.';
  assert.equal(renamedMe(prompts, own, was, now), own);
  assert.equal(renamedMe(prompts, '## My role\nI am Mara, Researcher.', was, now), '## My role\nI am Mara, Researcher.', 'an old file has no name line of ours');
});

test('jobOf: the role part of an old file, the job of a new one, the whole part once it is put another way', () => {
  assert.equal(jobOf('## My role\nPoet.\nI write.\n\n## What I have here\n- Ink.'), 'Poet.\nI write.');
  assert.equal(jobOf('## Your role\r\nPoet.\r\n'), 'Poet.', 'the older heading, Windows line ends');
  assert.equal(jobOf('# How I work\nFast.\n\n## My role\nPoet.'), 'Poet.');
  assert.equal(jobOf(`${HEAD}\nMy job: I find sources.\n\nAnd I check them.\n\n## Notes\n- x`), 'I find sources.\n\nAnd I check them.');
  assert.equal(jobOf('# Me\nI am Mara and I find sources.'), 'I am Mara and I find sources.');
  assert.equal(jobOf('Find sources.'), '');
});
