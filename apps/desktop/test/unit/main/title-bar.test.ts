// The native caption controls belong to the UI's header row: same height (Windows/Linux overlay =
// --header-h in both layouts – the compact window's top bar is that row, mobile.css), same color per
// theme (overlay color = --chrome), macOS traffic lights centered in the same row. Reads the
// CSS text; no Electron.
// Owns: main/title-bar.ts ↔ styles/tokens.css parity. Never: renders a window.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TITLE_BAR_HEIGHT } from '../../../src/shared/api/desktop.ts';
import { dimmedColors, overlayHeight, titleBarColors, titleBarOverlay, trafficLightPosition } from '../../../src/main/title-bar.ts';

import { formattedTokens, palette } from '../../../scripts/design-tokens.mjs';

const tokens = readFileSync(new URL('../../../src/ui/styles/tokens.css', import.meta.url), 'utf8');
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

test('native tokens.json is generated from the current CSS', () => {
  const generated = readFileSync(new URL('../../../src/main/tokens.json', import.meta.url), 'utf8');
  assert.equal(generated, formattedTokens(), 'run npm run design-tokens after changing tokens.css');
});

test('the overlay fills its row in both layouts; heights match the tokens', () => {
  assert.match(tokens, new RegExp(`--header-h: ${TITLE_BAR_HEIGHT}px;`));
  // One pixel short of the row, so the sheet's edge line (the top bar's line) below the row stays visible.
  assert.equal(overlayHeight('columns'), TITLE_BAR_HEIGHT - 1);
  assert.equal(overlayHeight('compact'), TITLE_BAR_HEIGHT - 1, 'the compact top bar holds the controls: no strip above it');
  assert.equal(titleBarOverlay(false).height, TITLE_BAR_HEIGHT - 1, 'a new window starts in the column layout');
  assert.equal(titleBarOverlay(true, 'compact').height, TITLE_BAR_HEIGHT - 1);
  assert.equal(titleBarOverlay(false, 'columns').color, titleBarOverlay(false, 'compact').color);
});

test('overlay uses the renderer chrome, with 70% text for glyphs and the modal backdrop over both', () => {
  for (const [dark, theme] of [[false, 'light'], [true, 'dark']] as const) {
    const resolve = palette(tokens, theme);
    const chrome: number[] = resolve('chrome').slice(0, 3);
    const text: number[] = resolve('text').slice(0, 3);
    const expectedGlyph = chrome.map((c, i) => c * 0.3 + text[i] * 0.7);
    const backdrop: number[] = resolve('backdrop');
    const plain = titleBarColors(dark);
    const dimmed = dimmedColors(dark);
    const equalColor = (actual: string, channels: number[]) => {
      rgb(actual).forEach((channel, i) => assert.equal(channel, Math.round(channels[i] * 255)));
    };
    equalColor(plain.color, chrome);
    equalColor(plain.symbolColor, expectedGlyph);
    const dim = (c: number, i: number) => c * (1 - backdrop[3]) + backdrop[i] * backdrop[3];
    equalColor(dimmed.color, chrome.map(dim));
    equalColor(dimmed.symbolColor, expectedGlyph.map(dim));
  }
  assert.deepEqual(titleBarOverlay(true, 'compact', true), { ...dimmedColors(true), height: TITLE_BAR_HEIGHT - 1 });
  assert.deepEqual(titleBarOverlay(false, 'columns', false), { ...titleBarColors(false), height: TITLE_BAR_HEIGHT - 1 });
});

test('macOS traffic lights sit vertically centered in the existing header row', () => {
  const { x, y } = trafficLightPosition();
  assert.equal(x, 14);
  assert.equal(y, 17);
  assert.equal(y * 2 + 14, TITLE_BAR_HEIGHT);
});
