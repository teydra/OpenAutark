// One table of provider names (shared/model/providers.ts PROVIDER_NAMES): the runtime's default account labels and the
// UI's provider names are that same table, imported directly. Two copies had drifted ("Custom server" / "OpenAI-compatible"),
// so clearing a custom server's name gave it a name that no longer counted as the default.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as serviceShape from '../../../src/runtime/accounts/service-shape.ts';
import * as uiProviders from '../../../src/ui/settings/providers.ts';
import { PROVIDER_NAMES } from '../../../src/shared/model/providers.ts';
import { isDefaultLabel } from '../../../src/shared/model/plan-names.ts';

test('no second name table: runtime and UI keep no alias of PROVIDER_NAMES', () => {
  assert.equal('PROVIDER_LABELS' in serviceShape, false);
  assert.equal('PROVIDER_NAMES' in uiProviders, false);
});

test('a cleared name (ui/settings/AccountRow.tsx rename) is the default again; stored default names stay as they were', () => {
  assert.equal(isDefaultLabel(PROVIDER_NAMES.compatible, PROVIDER_NAMES.compatible), true);
  assert.deepEqual([PROVIDER_NAMES.codex, PROVIDER_NAMES.claude, PROVIDER_NAMES.antigravity, PROVIDER_NAMES.compatible],
    ['Codex', 'Claude Code', 'Google Antigravity', 'Custom server']);
});
