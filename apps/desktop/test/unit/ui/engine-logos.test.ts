import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_LOGOS } from '../../../src/ui/lib/engine-logos.ts';
import { PC_CLIS } from '../../../src/ui/settings/providers.ts';

test('every plan engine tile has its own brand mark, not the terminal icon', () => {
  for (const provider of PC_CLIS) {
    const logo = ENGINE_LOGOS[provider];
    assert.ok(logo, `${provider} has a logo`);
    assert.match(logo.path, /^[Mm][\d\s.,\-a-zA-Z]+$/, `${provider} path is plain SVG path data`);
    if (logo.color) assert.match(logo.color, /^#[0-9A-F]{6}$/i);
  }
  assert.equal(new Set(PC_CLIS.map((provider) => ENGINE_LOGOS[provider]?.path)).size, PC_CLIS.length, 'no two engines share a mark');
});
