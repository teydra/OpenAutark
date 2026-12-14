import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture, route, RESOURCES, VIDEO_MODE } from './fixture.ts';
import { cleanTemplate, renderTemplate } from '../../../src/runtime/context/templates.ts';
import { withSystemMd } from '../../../src/runtime/org/hire.ts';
import path from 'node:path';

test('seed manager composed prompt contains the first-turn naming rule exactly once', () => {
  const f = fixture();
  const standard = renderTemplate(cleanTemplate(readFileSync(path.join(RESOURCES, 'prompts', 'standard.md'), 'utf8')), { role: 'Personal manager', owner: 'Alex', user_name: 'Alex', leads: 'yes', trust: 'yes' });
  const manager = cleanTemplate(readFileSync(path.join(RESOURCES, 'agents/manager.md'), 'utf8')).replace(/^---[\s\S]*?---\s*/, '');
  const seeded = f.org.add({ ...f.manager, instructions: withSystemMd(manager, standard) });
  const { stable } = f.context.prompt({ agent: seeded, mode: VIDEO_MODE, route: route() });
  assert.equal((stable.match(/keep the name I was given/g) ?? []).length, 1);
  assert.match(stable, /or choose a first name in Alex's language and say it once/);
  const later = f.org.add({ ...f.vid, instructions: '## My role\nVideo editor.' });
  assert.doesNotMatch(f.context.prompt({ agent: later, mode: VIDEO_MODE, route: route() }).stable, /keep the name I was given/);
});
