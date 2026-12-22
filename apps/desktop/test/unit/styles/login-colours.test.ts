// 2.1.118: the login colours of tokens.css (--provider-*; which login takes which: ui/lib/plan-ink.ts), measured in every theme
// so a later change of one colour cannot make two logins look alike or a figure hard to read:
//   - contrast of the text colour on the three grounds usage stands on (WCAG AA, 4.5:1),
//   - the distance between two logins (OKLab, x100; about 2 is the smallest difference an eye notices side by side), with
//     normal vision and as people with protanopia, deuteranopia and tritanopia see them (Machado et al. 2009, full severity).
// The kinds' own first colours are not held to the simulated distance among each other: the provider's mark, the name and the
// place in the list tell those apart (a row and a card always carry them).
// Owns: these measures. Never: renders anything (test/ui/login-colours-window.test.mjs does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { TONES } from '../../../src/ui/lib/plan-ink.ts';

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

const VISION: Record<string, readonly [Vec, Vec, Vec]> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};

function oklab(hex: string, vision: string): Vec {
  const from = linear(hex);
  const [r, g, b] = VISION[vision].map((row) => Math.min(1, Math.max(0, row[0] * from[0] + row[1] * from[1] + row[2] * from[2])));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function distance(a: string, b: string, vision: string): number {
  const [p, q] = [oklab(a, vision), oklab(b, vision)];
  return 100 * Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

const KINDS = ['claude', 'codex', 'other-0', 'other-1', 'other-2', 'other-3', 'other-4'];
/** A kind's colours in the order its logins take them. */
const family = (kind: string) => Array.from({ length: TONES[kind] ?? 1 }, (_, place) => `--provider-${kind}${place ? `-${place}` : ''}`);

test('every login colour reads on every ground of every theme (AA)', () => {
  for (const [theme, tokens] of Object.entries(THEMES)) for (const ink of KINDS.flatMap(family)) for (const ground of ['--surface', '--sidebar', '--chrome']) {
    assert.ok(tokens[ink] && tokens[ground], `${theme}: ${ink} and ${ground} are set`);
    const ratio = contrast(tokens[ink], tokens[ground]);
    assert.ok(ratio >= 4.5, `${theme}: ${ink} on ${ground} is ${ratio.toFixed(2)}:1`);
  }
});

test('two logins of one plan kind are told apart, with every kind of colour vision', () => {
  for (const [theme, tokens] of Object.entries(THEMES)) for (const kind of KINDS) {
    const inks = family(kind);
    for (let a = 0; a < inks.length; a++) for (let b = a + 1; b < inks.length; b++) for (const vision of Object.keys(VISION)) {
      // up to three logins of a kind are the everyday case and stand further apart
      const least = vision === 'normal' ? 6.9 : b < 3 ? 5 : 3.9;
      const d = distance(tokens[inks[a]], tokens[inks[b]], vision);
      assert.ok(d >= least, `${theme}, ${vision}: ${inks[a]} and ${inks[b]} are ${d.toFixed(1)} apart (at least ${least})`);
    }
  }
});

test('no two logins of different kinds share a colour', () => {
  const all = KINDS.flatMap((kind) => family(kind).map((ink) => ({ kind, ink })));
  for (const [theme, tokens] of Object.entries(THEMES)) for (const [at, a] of all.entries()) for (const b of all.slice(at + 1)) {
    if (a.kind === b.kind) continue;
    const d = distance(tokens[a.ink], tokens[b.ink], 'normal');
    assert.ok(d >= 5, `${theme}: ${a.ink} and ${b.ink} are ${d.toFixed(1)} apart (at least 5)`);
  }
});
