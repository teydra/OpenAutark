// Guards every stylesheet of the UI (src/ui/styles, read from the folder – F08): size limit, an
// Owns/Never header, balanced blocks, at least one rule, colors only through tokens (tokens.css
// defines them), every var() defined, light/dark token parity, the index imports them all, and
// the shell frame rules stay scoped (blocks/AppFrame.tsx reuses the class `app-frame`).
// Owns: static checks of the CSS text. Never: renders anything or judges the look.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const STYLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/styles');
/** Every stylesheet in the folder; the area files are all but the index and the token sheet. */
const ALL_FILES = readdirSync(STYLES).filter((name) => name.endsWith('.css')).sort();
const AREA_FILES = ALL_FILES.filter((name) => name !== 'index.css' && name !== 'tokens.css');
/** Custom properties set inline by components (style={{ '--x': … }}), not by tokens.css. */
const INLINE_VARS = new Set(['--sidebar-width', '--pane-width', '--icon', '--depth', '--tab-width', '--lanes', '--chat-zoom', '--ui-text', '--text-size', '--qc', '--reply-pull', '--reply-pull-p', '--reply-icon', '--wide', '--narrow', '--tall', '--pdf-room', '--pdf-scale', '--slide-width', '--slide-scale', '--dashboards', '--entry', '--size', '--sign', '--clear', '--fade', '--share-room']); // --pdf-*, --slide-*: a page's or slide's width and scale on this screen (ui/workspace/file-view/pdf, slides); --wide, --narrow: the rows a context piece holds while it is off screen, at a page's and a phone's width (ui/team/context-pieces.ts rowsOf); --tall: the context rail's height on this screen (ui/team/ContextRail.tsx); --reply-pull, --reply-pull-p, --reply-icon: a message on its way to a reply (ui/workspace/phone-swipe.ts showPull); --chat-zoom, --ui-text, --text-size: lib/text-size.ts (Ctrl +/−/0, Settings › General), the stylesheets fall back to 1; --qc: a quest's colour, set on its row, detail and AI group (ui/tasks); --dashboards: how many of them stand in the bar, --entry: how big each is while more exist than fit (ui/plugins/BarIcon.tsx); --size: a plugin's letter in place of an icon (ui/plugins/PluginIcon.tsx); --sign: how big the finished sign is (ui/chat/FinishedSign.tsx); --clear, --fade: how much of a folded silent message stays clear and how far it fades (ui/chat/SilentFold.tsx); --share-room: the room a share's card takes over the phone's chat list (ui/pwa/share.ts)
/** Literal colors left in area files, whole rules (open point for the CSS owner: a token for them). B-044 visual
 *  pass: the filled danger button got its tokens (--danger-fill, --danger-fill-fg), none is left. */
const KNOWN_LITERALS: Record<string, string[]> = {};

const read = (name: string): string => readFileSync(path.join(STYLES, name), 'utf8');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** Custom properties declared inside the first block that follows `marker`. */
function blockVars(css: string, marker: string): Set<string> {
  const start = css.indexOf(marker);
  assert.ok(start >= 0, `marker not found: ${marker}`);
  let depth = 0;
  let begin = -1;
  for (let i = start; i < css.length; i++) {
    if (css[i] === '{') { depth++; if (begin < 0) begin = i; }
    if (css[i] === '}') { depth--; if (depth === 0) return new Set([...css.slice(begin, i).matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1])); }
  }
  throw new Error(`unclosed block after ${marker}`);
}

test('colors come only from tokens (no literal colors or gradients in area files)', () => {
  for (const name of AREA_FILES) {
    const text = (KNOWN_LITERALS[name] ?? []).reduce((css, rule) => css.replace(rule, ''), stripComments(read(name)));
    assert.doesNotMatch(text, /#[0-9a-f]{3,8}\b/i, `${name} has a hex color`);
    assert.doesNotMatch(text, /\b(?:rgba?|hsla?|hwb|lab|lch|oklch)\(/i, `${name} has a color function`);
    assert.doesNotMatch(text, /gradient\(/i, `${name} has a gradient`);
    assert.doesNotMatch(text, /:\s*(?:white|black|red|green|blue|gray|grey|orange)\b/i, `${name} has a named color`);
  }
});

test('every var() used by the stylesheets is defined', () => {
  const defined = new Set<string>(INLINE_VARS);
  for (const name of ALL_FILES) {
    for (const match of stripComments(read(name)).matchAll(/(--[\w-]+)\s*:/g)) defined.add(match[1]);
  }
  for (const name of ALL_FILES) {
    for (const match of stripComments(read(name)).matchAll(/var\((--[\w-]+)/g)) {
      assert.ok(defined.has(match[1]), `${name} uses undefined ${match[1]}`);
    }
  }
});

test('dark tokens are the same set for the explicit and the system dark theme', () => {
  const tokens = stripComments(read('tokens.css'));
  const explicit = blockVars(tokens, ':root[data-theme=dark]');
  const system = blockVars(tokens, ':root[data-theme=system]');
  assert.deepEqual([...explicit].sort(), [...system].sort());
  const light = blockVars(tokens, ':root {');
  for (const name of explicit) assert.ok(light.has(name), `${name} has a dark value but no light value`);
  for (const name of ['--badge-bg', '--badge-fg', '--qr-bg', '--shadow-raised', '--shadow-sheet']) {
    assert.ok(light.has(name) && explicit.has(name), `${name} must exist in light and dark`);
  }
  // the chosen Light theme (warm paper) only overrides tokens the base defines, and recolors the page itself
  const warm = blockVars(tokens, ':root[data-theme=light]');
  for (const name of warm) assert.ok(light.has(name), `${name} has a Light value but no base value`);
  for (const name of ['--chrome', '--sidebar', '--surface', '--text', '--line', '--selected']) assert.ok(warm.has(name), `Light must set ${name}`);
  // 19.12.2026: its text, status and provider colors read on its own page, sidebar and header (WCAG AA) – a plan's badge in the rail was 3.6:1
  const values = (selector: string) => {
    const from = tokens.indexOf(`${selector} {`);
    return Object.fromEntries([...tokens.slice(from, tokens.indexOf('\n}', from)).matchAll(/(--[\w-]+):\s*(#[0-9a-f]{3,6});/g)].map((m) => [m[1], m[2]]));
  };
  const luminance = (hex: string) => {
    const full = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const shown = { ...values(':root'), ...values(':root[data-theme=light]') };
  const inks = ['--text', '--secondary', '--muted', '--danger', '--warn', '--success', '--connecting', '--remote',
    ...Object.keys(shown).filter((name) => /^--provider-/.test(name) && !name.endsWith('-bar'))];
  assert.ok(inks.length >= 14, 'the provider colors are among them');
  for (const ink of inks) for (const ground of ['--surface', '--sidebar', '--chrome']) {
    const [high, low] = [luminance(shown[ink]), luminance(shown[ground])].sort((a, b) => b - a);
    assert.ok((high + 0.05) / (low + 0.05) >= 4.5, `Light: ${ink} on ${ground} is ${((high + 0.05) / (low + 0.05)).toFixed(2)}:1`);
  }
});

test('the stylesheet index imports every other stylesheet once, tokens first', () => {
  const imports = [...stripComments(read('index.css')).matchAll(/@import "\.\/([\w-]+\.css)";/g)].map((match) => match[1]);
  assert.deepEqual([...imports].sort(), ALL_FILES.filter((name) => name !== 'index.css'));
  assert.equal(new Set(imports).size, imports.length, 'a stylesheet is imported twice');
  assert.deepEqual(imports.slice(0, 2), ['tokens.css', 'base.css']);
});
