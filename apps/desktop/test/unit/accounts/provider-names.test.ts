// One table of provider names (shared/model/providers.ts PROVIDER_NAMES): the runtime's default account labels and the
// UI's provider names are that same table. Two copies had drifted ("Custom server" / "OpenAI-compatible"), so clearing a
// custom server's name gave it a name that no longer counted as the default.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDER_LABELS } from '../../../src/runtime/accounts/service-shape.ts';
import { PROVIDER_NAMES } from '../../../src/ui/settings/providers.ts';
import { isDefaultLabel } from '../../../src/shared/model/plan-names.ts';

test('runtime and UI read one table of provider names', () => {
  assert.equal(PROVIDER_NAMES, PROVIDER_LABELS);
});

test('a cleared name (ui/settings/AccountRow.tsx rename) is the runtime default again; stored default names stay as they were', () => {
  assert.equal(isDefaultLabel(PROVIDER_NAMES.compatible, PROVIDER_LABELS.compatible), true);
  assert.deepEqual([PROVIDER_LABELS.codex, PROVIDER_LABELS.claude, PROVIDER_LABELS.antigravity, PROVIDER_LABELS.compatible],
    ['Codex', 'Claude Code', 'Google Antigravity', 'Custom server']);
});
