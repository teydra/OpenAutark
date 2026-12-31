// 3.1.42 (22.12.2026): phone.open with `screen` asked a linked PC for 0.3.76, and a beta comes before its release (0.3.76-beta.3 is
// older than 0.3.76), so every beta refused its own equal. A tool that names the first version another PC needs (`since`, ToolDef.wire)
// names one that is out or being built: at most the first section of resources/updates.md, or the beta after it while notes
// wait for that beta (resources/updates/) and it has no section yet.
// Owns: this one check over src/runtime. Never: a linked PC or a call.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareAppVersions } from '../../../src/shared/model/devices.ts';
import { sectionVersions, waitingNotes } from '../../../scripts/update-note.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const NAMED = /\b(?:since: |\w*SINCE = )'(\d+\.\d+\.\d+[^']*)'/g;

/** 0.3.78-beta.1 → 0.3.78-beta.2, 0.3.78 → 0.3.79-beta.1. */
const betaAfter = (version: string) => {
  const [, start, patch, beta] = /^(\d+\.\d+\.)(\d+)(?:-beta\.(\d+))?$/.exec(version)!;
  return beta ? `${start}${patch}-beta.${Number(beta) + 1}` : `${start}${Number(patch) + 1}-beta.1`;
};

test('no tool asks a linked PC for a version later than the one it ships in', () => {
  const [first] = sectionVersions(readFileSync(join(ROOT, 'resources', 'updates.md'), 'utf8'));
  assert.ok(first);
  const out = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version === first;
  const next = out && waitingNotes().length ? betaAfter(first) : first;
  const runtime = join(ROOT, 'src', 'runtime');
  const named = readdirSync(runtime, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts'))
    .flatMap((file) => [...readFileSync(join(runtime, file), 'utf8').matchAll(NAMED)].map((match) => ({ file, version: match[1]! })));
  assert.ok(named.length >= 7, `it reads them: ${named.length}`);
  assert.deepEqual(named.filter(({ version }) => compareAppVersions(version, next) > 0), [], `later than ${next}, so a PC would refuse its own equal`);
});