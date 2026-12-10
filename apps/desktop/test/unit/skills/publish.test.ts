// Publish (task 3.4.53): "put this online" is a general ability – the shell, the person's own free Cloudflare account and
// one skill, no new code. The skill is offered in every mode, names only tools that exist, and keeps the lines that stop
// the wrong moves seen live on 10.12.2026 (the upload serves .env and .git/config; a taken name is replaced silently).
// Owns: these assertions only. Never: writes resources or reaches the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseFrontMatter } from '../../../src/runtime/skills/frontmatter.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { ModeLibrary } from '../../../src/runtime/modes/service.ts';
import { maskLinksInText } from '../../../src/shared/secrets/secret-names.ts';
import { ManualClock } from '../fakes.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { RESOURCES } from '../store/helpers.ts';

const { data, body } = parseFrontMatter(readFileSync(path.join(RESOURCES, 'skills', 'publish', 'SKILL.md'), 'utf8'));
/** A phrase of the skill, whatever its line breaks. */
const phrase = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+'));

test('publish: found by the words of the job and offered in every mode', () => {
  const description = String(data.description);
  assert.match(description, /^I read this when something goes online/);
  assert.match(description, /put this online.*website.*link to share/);
  assert.ok(description.length <= 240, `${description.length} characters`);
  const skills = new SkillLibrary({ paths: { workspace: path.join(os.tmpdir(), 'wf-none'), resources: RESOURCES }, clock: new ManualClock(), home: '' });
  const modes = new ModeLibrary({ resources: RESOURCES, clock: new ManualClock() });
  const agent = { id: 'ag_x', skills: [], permissions: {} } as unknown as Agent;
  for (const key of ['general', 'web']) assert.ok(skills.indexFor(agent, modes.get(key)).some((info) => info.name === 'publish'), key);
});

test('publish names only tools the runtime has', () => {
  const names = new Set<string>();
  const src = path.resolve(RESOURCES, '..', 'src', 'runtime');
  for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts')) continue;
    for (const match of readFileSync(path.join(src, file), 'utf8').matchAll(/(?:\bname: |_TOOL = )'([a-z]+\.[a-z_]+)'/g)) names.add(match[1]!);
  }
  const spaces = new Set([...names].map((name) => name.split('.')[0]!));
  const used = [...body.matchAll(/`([a-z]+\.[a-z_]+)[ `]/g)].map((match) => match[1]!).filter((name) => spaces.has(name.split('.')[0]!));
  assert.deepEqual([...new Set(used)].sort(), ['browser.show', 'secrets.list', 'secrets.save', 'shell.exec', 'web.fetch']);
  assert.deepEqual(used.filter((name) => !names.has(name)), []);
});

test('publish: a folder of its own, no account needed first, the claim link is a secret, a taken name, proof before the link', () => {
  assert.match(body, phrase('a `.env` or `.git/config` in it is then downloadable by anyone'));
  assert.match(body, phrase('into a folder of its own'));
  assert.match(body, /wrangler@latest deploy --assets <folder> --name <name> --compatibility-date <today> \[--temporary\]/);
  // Autark masks the claim token in tool output and in chat (secret-names.ts), so the link travels in a file, unread
  assert.match(body, phrase('So I hand it over unread'));
  assert.match(body, /`\[claim\]` from `wrangler-temporary-account\.toml`/);
  assert.match(body, phrase('I attach that file to my message to them alone'));
  assert.equal(maskLinksInText('https://dash.cloudflare.com/claim-preview?claimToken=x1y2z3'), 'https://dash.cloudflare.com/claim-preview?claimToken=hidden');
  assert.equal(maskLinksInText(body), body, 'the token template link reaches the reader unmasked');
  assert.match(body, phrase('A name that already exists in the account is replaced without a question'));
  assert.match(body, phrase('I fetch the link until it answers 200 with words I just wrote'));
  assert.match(body, phrase('Each publish replaces the whole site'));
  // the first publish of a site waits for the person's yes on the finished page (Vera, #559 MUST)
  assert.match(body, phrase('The first time, I show them the finished page from the local folder (`browser.show`) and publish after their yes'));
  assert.match(body, phrase('the same message names the terms'));
});

test('publish: the token link asks for one permission, Workers Scripts: Edit', () => {
  const link = body.match(/`(https:\/\/dash\.cloudflare\.com\/\?to=[^`]+)`/)![1]!;
  assert.deepEqual(JSON.parse(new URL(link).searchParams.get('permissionGroupKeys')!), [{ key: 'workers_scripts', type: 'edit' }]);
});
