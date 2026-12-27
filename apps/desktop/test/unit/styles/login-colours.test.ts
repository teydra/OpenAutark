// The provider colours of tokens.css (--provider-*; which provider takes which: ui/lib/plan-ink.ts), measured in every theme
// so a later change of one colour cannot make two providers look alike or a figure hard to read:
//   - contrast of the text colour on the three grounds usage stands on (WCAG AA, 4.5:1),
//   - the distance between two providers (OKLab, x100; about 2 is the smallest difference an eye notices side by side) with
//     normal vision; the provider's mark, the name and the place in the list tell them apart too.
// Owns: these measures. Never: renders anything (test/ui/login-colours-window.test.mjs does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

type Vec = readonly [number, number, number];

const css = readFileSync(path.resolve(import.meta.dirname, '../../../src/ui/styles/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The hex tokens of the block that starts with `selector {`. */
function block(selector: string): Record<string, string> {
  const from = css.indexOf(selector);
  assert.ok(from >= 0, `tokens.css has ${selector}`);
  const body = css.slice(css.indexOf('{', from), css.indexOf('}', from));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{3,6});/g)].map((m) => [m[1], m[2]]));
}

const base = block(':root {');
const THEMES: Record<string, Record<string, string>> = {
  'light (system)': base,
  Light: { ...base, ...block(':root[data-theme=light] {') },
  dark: { ...base, ...block(':root[data-theme=dark]') },
};

const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
function linear(hex: string): Vec {
  const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  return [0, 2, 4].map((at) => channel(parseInt(full.slice(at, at + 2), 16) / 255)) as unknown as Vec;
}
const luminance = ([r, g, b]: Vec) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(linear(a)), luminance(linear(b))].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

function oklab(hex: string): Vec {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function distance(a: string, b: string): number {
  const [p, q] = [oklab(a), oklab(b)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

const INKS = ['claude', 'codex', 'other-0', 'other-1', 'other-2', 'other-3', 'other-4'].map((kind) => `--provider-${kind}`);

test('every provider colour reads on every ground of every theme (AA)', () => {
  for (const [theme, tokens] of Object.entries(THEMES)) for (const ink of INKS) for (const ground of ['--surface', '--sidebar', '--chrome']) {
    assert.ok(tokens[ink] && tokens[ground], `${theme}: ${ink} and ${ground} are set`);
    const ratio = contrast(tokens[ink], tokens[ground]);
    assert.ok(ratio >= 4.5, `${theme}: ${ink} on ${ground} is ${ratio.toFixed(2)}:1`);
  }
});

test('no two providers share a colour', () => {
  for (const [theme, tokens] of Object.entries(THEMES)) for (const [at, a] of INKS.entries()) for (const b of INKS.slice(at + 1)) {
    const d = distance(tokens[a], tokens[b]);
    assert.ok(d >= 5, `${theme}: ${a} and ${b} are ${d.toFixed(1)} apart (at least 5)`);
  }
});

test('no colour is left over from a colour per login', () => {
  assert.doesNotMatch(css, /--provider-(claude|codex|other-\d)-\d/);
});
