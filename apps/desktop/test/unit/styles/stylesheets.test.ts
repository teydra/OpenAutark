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

test('every stylesheet stays small, starts with an owner header, has rules and balanced blocks', () => {
  assert.ok(ALL_FILES.length >= 16 && ALL_FILES.includes('tokens.css') && ALL_FILES.includes('chat.css'), `found only ${ALL_FILES.join(', ')}`);
  for (const name of ALL_FILES) {
    const css = read(name);
    assert.ok(css.split('\n').length < 450, `${name} exceeds 450 lines`);
    assert.match(css.trimStart(), /^\/\*[^]*?Owns:[^]*?Never:[^]*?\*\//, `${name} needs an Owns/Never header`);
    const text = stripComments(css);
    assert.ok(text.trim(), `${name} has no rule outside comments`);
    let depth = 0;
    for (const char of text) {
      if (char === '{') depth++;
      if (char === '}') depth--;
      assert.ok(depth >= 0, `${name}: closing brace without opening`);
    }
    assert.equal(depth, 0, `${name}: unclosed block`);
    assert.equal((text.match(/\(/g) ?? []).length, (text.match(/\)/g) ?? []).length, `${name}: unbalanced parentheses`);
  }
});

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

test('compact desktop windows keep caption controls beside the draggable top row on every OS', () => {
  // The frame's row or the pushed screen's own row makes room at either edge. Nothing above it,
  // and no second title row, spends height on the native controls (including macOS traffic lights).
  const css = stripComments(read('mobile.css'));
  const top = '.mobile-shell > .mobile-top, .mobile-shell.own-header > .mobile-main > * > .frame-header';
  assert.ok(css.replace(/\s+/g, ' ').includes(top), 'both frame and pushed-screen headers share the caption rule');
  assert.match(css, /--caption-space:\s*var\(--caption-reserve\)/, 'the top row reserves the right edge');
  assert.match(css, /--caption-start-space:\s*var\(--caption-left\)/, 'the top row reserves the left edge');
  const row = stripComments(read('header.css')).match(/\.frame-header\s*\{([^}]*)\}/);
  assert.ok(row, 'the header row');
  assert.match(row[1], /height:\s*var\(--header-h\)/, 'one row of the overlay height (main/title-bar.ts)');
  assert.match(row[1], /(?:^|;)\s*app-region:\s*drag/, 'the window moves by its top row');
  assert.match(css, /:root\[data-platform=desktop\] \.mobile-shell :is\(button, a, input, select, textarea[^)]*\)\s*\{[^}]*app-region:\s*no-drag/, 'controls in the row stay clickable');
  assert.doesNotMatch(css, /\.mobile-shell::before|--stack-top|--windowbar-h/, 'no extra caption strip or offset');
  assert.doesNotMatch(css, /grid-template-rows:\s*var\(--header-h\)\s+var\(--header-h\)|height:\s*calc\(2\s*\*\s*var\(--header-h\)\)/, 'narrow pushed screens keep one header row');
  const narrow = css.match(/@media \(max-width: 519px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(narrow, 'narrow desktop windows use compact cells');
  assert.match(narrow[1], /grid-auto-columns:\s*32px/, 'fixed smaller cells leave room beside the caption controls');
  assert.doesNotMatch(css, /:has\(> :is\(\.voice-pill|\.mobile-update/,'no docked pills or update strip deciding which element is the top row');
  assert.match(stripComments(read('panel.css')), /:root\[data-platform=desktop\] \.mobile-shell > \.panel-host\s*\{[^}]*top:\s*var\(--header-h\)/, 'the panel stays below the native controls on every desktop OS');
  // the status line takes its own place in the flow (28.11.2026): no overlay, its text wraps
  assert.match(css, /\.mobile-shell > \.status-host(?:,[^{]*)?\{[^}]*position:\s*static/);
  // with tabs it stands above them, so no row moves when it comes (16.1.20; measured in test/ui/phone-fast-start.test.mjs)
  assert.match(css, /\.mobile-shell:not\(\.pushed\) > :is\(\.status-host, \.tab-bar\)\s*\{\s*order:\s*1;?\s*\}/);
  assert.match(css, /\.mobile-shell > \.status-host \.status-text(?:,[^{]*)?\{[^}]*white-space:\s*normal/);
  assert.doesNotMatch(css, /--notice-h/, 'no reserved notice line in the stack');
  // task_3dasz6cc (S9 at 270 px): a long notice scrolls inside its note past a fifth of the screen, all lines past a third
  // (a fifth during a call), so the chat's header with End voice and the call card with Hang up keep their room
  assert.match(css, /\.mobile-shell > \.status-host \.status-text(?:,[^{]*)?\{[^}]*max-height:\s*20dvh;[^}]*overflow-y:\s*auto/, 'a long note scrolls inside itself');
  assert.match(css, /\.mobile-shell > \.status-host(?:, [^{]*)?\{[^}]*max-height:\s*33dvh;[^}]*overflow-y:\s*auto/, 'the lines take at most a third');
  assert.match(css, /\.mobile-shell:has\(\.call-card\) > \.status-host\s*\{[^}]*max-height:\s*20dvh/, 'during a call at most a fifth');
  assert.match(css, /\.mobile-shell > \.status-host > \.status-note(?:,[^{]*)?\{\s*flex:\s*none;?\s*\}/, 'no note is squeezed');
});

// S9 16.12.2026 (270 px): a chat's header showed a caret and "1 …" for its name – the narrow-phone rules covered only the tab roots' top row
test('a very narrow phone gives every header row\'s title the room, a chat\'s too', () => {
  const narrow = stripComments(read('mobile.css')).match(/@media \(max-width: 339px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(narrow, /\.mobile-shell \.frame-header\.has-lead\s*\{[^}]*grid-template-columns:\s*36px/, 'the lead closes up in every row');
  assert.match(narrow, /\.mobile-shell \.frame-header-cells\s*\{[^}]*column-gap:\s*0/, 'the cells close up in every row');
  assert.match(narrow, /\.mobile-shell \.chat-head-avatar\s*\{[^}]*display:\s*none/, 'the chat\'s name takes the avatar\'s room');
});

test('the chat panel overlays exactly when the chat view has no room for the chat + the panel minimum', () => {
  const shell = stripComments(read('shell.css'));
  const minChat = Number(shell.match(/--sidebar-size:[^;]*100% - (\d+)px/)?.[1]);
  const paneMin = Number(shell.match(/--pane-size:\s*min\(clamp\((\d+)px/)?.[1]); // B-080: the stored width's floor, before the room the chat keeps
  // B-044 decision 3: opening the panel never narrows the sidebar (that would move the chat title)
  assert.doesNotMatch(shell, /--panel-reserve/);
  const chat = stripComments(read('chat.css'));
  const threshold = Number(chat.match(/@container chat-view \(max-width: (\d+)px\)\s*\{\s*\.chat-panel/)?.[1]);
  assert.ok(paneMin > 0 && minChat > 0, 'pane minimum or chat reserve not found');
  assert.equal(threshold, paneMin + minChat - 1);
  // beside the chat it is the workspace pane's width (one right-pane width) and leaves the chat its minimum
  assert.ok(chat.includes(`width: clamp(${paneMin}px, var(--pane-size, var(--panel-w)), 100cqi - ${minChat}px)`), 'the panel takes the pane width and leaves the chat its minimum');
});

test('one centred chat column: the text column and the composer share one axis and one width', () => {
  const chat = stripComments(read('chat.css'));
  const composer = stripComments(read('composer.css'));
  assert.ok(stripComments(read('shell.css')).includes('.shell > .app-frame { --pane-size:'), 'every right pane has one width, open or not');
  // B-078: no virtual width (pane reserve added back) and no left-edge maths any more
  assert.doesNotMatch(chat + composer, /--chat-view-w|--col-left|--col-w\b|@property/);
  // both size against the chat column (100cqi) and centre with auto margins
  assert.match(chat, /\.message-column, \.composer-area \{[^}]*width: min\(var\(--message-max\), calc\(\(100cqi - 2 \* var\(--col-inset\)\) \/ var\(--chat-zoom, 1\)\)\);\s*margin-inline: auto/); // 18.11.2026: divided by the chat zoom (CSS zoom scales cqi lengths too)
  assert.match(chat, /--col-inset: clamp\(16px, 5cqi, 24px\)/);
  // a gutter on both edges: the scroller's middle is the column's middle
  assert.match(chat, /\.message-scroller \{[^}]*scrollbar-gutter: stable both-edges/);
  // B-080: the phone layout in a desktop window keeps that mirrored gutter, so the text column sits over the composer's centre
  assert.doesNotMatch(stripComments(read('mobile.css')).match(/\.mobile-shell \.message-scroller \{[^}]*\}/)?.[0] ?? '', /scrollbar-gutter/);
  assert.match(stripComments(read('mobile.css')), /\.mobile-shell \.message-scroller \{ padding: 12px 12px 16px; \}/);
  assert.doesNotMatch(composer, /\.composer-area \{[^}]*margin: 0 0 18px var/);
  // no layout switch keyed on the column's own width (the inset scales without a step)
  assert.doesNotMatch(chat + composer, /@container chat-column/);
});

test('shell frame rules are scoped so the mini-app root (.app-frame) is not restyled', () => {
  const text = stripComments(read('shell.css'));
  for (const match of text.matchAll(/([^{}]*)\{/g)) {
    for (const selector of match[1].split(',')) {
      if (/\.app-frame(?![\w-])/.test(selector)) assert.match(selector.trim(), /^\.shell > \.app-frame/, `unscoped: ${selector.trim()}`);
    }
  }
});
