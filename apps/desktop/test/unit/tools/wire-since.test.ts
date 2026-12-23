// 3.1.42 (22.12.2026): phone.open with `screen` asked a linked PC for 0.3.76, and a beta comes before its release (0.3.76-beta.3 is
// older than 0.3.76), so every beta refused its own equal. A tool that names the first version another PC needs (`since`, ToolDef.wire)
// names one that is out or being built: at most the first section of resources/updates.md, the version the change ships in.
// Owns: this one check over src/runtime. Never: a linked PC or a call.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareAppVersions } from '../../../src/shared/model/devices.ts';
import { sectionVersions } from '../../../scripts/update-note.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const NAMED = /\b(?:since: |\w*SINCE = )'(\d+\.\d+\.\d+[^']*)'/g;

test('no tool asks a linked PC for a version later than the one it ships in', () => {
  const [next] = sectionVersions(readFileSync(join(ROOT, 'resources', 'updates.md'), 'utf8'));
  assert.ok(next);
  const runtime = join(ROOT, 'src', 'runtime');
  const named = readdirSync(runtime, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'))
    .flatMap((file) => [...readFileSync(join(runtime, file), 'utf8').matchAll(NAMED)].map((match) => ({ file, version: match[1]! })));
  assert.ok(named.length >= 7, `it reads them: ${named.length}`);
  assert.deepEqual(named.filter(({ version }) => compareAppVersions(version, next) > 0), [], `later than ${next}, so a PC would refuse its own equal`);
});