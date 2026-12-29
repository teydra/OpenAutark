// One loader (owner 24.12.2026: "remove the load icons from the app, on everything … it calls one thing of our system"):
// the Autark mark of shared/brand/loader.ts and styles/loader.css is the only sign for "this is loading" in the app's
// pages, the bubble's page and the website. This test reads every page's source and names a second one: a turning
// keyframe or icon, any movement without an end that is not in STATES, an old ring, a skeleton, a bar that only runs back
// and forth, a spinner made by hand, "Loading…" as bare text.
// A real share (.b-bar with a width, Ring) and a state such as "recording" or "online" are something else and stay.
// Owns: that rule, with an example of every kind, and the places that use the loader without Preact. Never: how it looks.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { floatPage } from '../../../src/main/float-bar-page.ts';
import { loaderHtml, loaderMarkup } from '../../../src/shared/brand/loader.ts';

const APPS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const INSTEAD = 'the app has one loading sign: <Spinner> (ui/lib/ui.tsx; `busy` on Button and IconButton, `inline` in a line of text), or loaderHtml (shared/brand/loader.ts) where there is no Preact';

const LOADER_CSS = 'desktop/src/ui/styles/loader.css';
/** The files that may write the loader's own class. */
const MAKERS = new Set(['desktop/src/ui/lib/ui.tsx', 'desktop/src/shared/brand/loader.ts', 'desktop/src/ui/meeting/guest-page.ts', 'desktop/src/main/float-bar-page.ts']);
/** The files that may read connection-line.ts notLoaded: '' there means "show the loader", so a list that prints it stays blank. */
const WAITERS = new Set(['desktop/src/ui/shell/connection-line.ts', 'desktop/src/ui/shell/NotLoaded.tsx']);
/** What only looks alike to this test, and why it stays. */
const FINE: Record<string, string> = {
  'desktop/src/ui/blocks/ui/media-link.tsx: "Loading ${noun}…': 'stands beside the loader and carries the percent',
  'desktop/src/ui/chat/ChatList.tsx: "Loading chats…': 'the words of the header, the loader stands right beside them',
  'website/src/assets/stats.js: "Loading': 'the private statistics page, words in its one status line',
};
/** Every movement without an end that is not the loader, and the state it stands for. A new one belongs here only when nothing loads while it runs. */
const STATES: Record<string, string> = {
  'desktop/src/main/float-bar-page.ts pulse': 'the bubble records or an agent works',
  'desktop/src/main/moon-page.ts pulse': 'Moonwalk works on the order its line shows',
  'desktop/src/ui/styles/base.css avatar-working': 'an agent works',
  'desktop/src/ui/styles/call.css call-ringing': 'a call rings',
  'desktop/src/ui/styles/call.css call-speaking': 'someone speaks',
  'desktop/src/ui/styles/calls.css call-pulse': 'a call is recorded or runs',
  'desktop/src/ui/styles/chat.css wf-caret': 'where the next word appears',
  'desktop/src/ui/styles/widgets.css wf-rec': 'the microphone records',
  'desktop/src/ui/styles/work-view.css work-flow': 'a job works',
  'desktop/src/ui/styles/work-view.css work-now': 'a job works',
  'website/src/assets/home.css blink': 'the caret in a drawing',
  'website/src/assets/home.css ride': 'a drawing',
  'website/src/assets/styles.css drip': 'the line that says there is more below',
  'website/src/assets/styles.css flow': 'a drawing',
  'website/src/assets/styles.css marquee': 'a band of names',
};

// #region rule
/** The text without its comments, every line where it was. */
function code(file: string, text: string): string {
  const blank = (part: string) => part.replace(/[^\n]/g, ' ');
  const bare = text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, blank);
  return file.endsWith('.css') ? bare : bare.replace(/(^|\s)\/\/.*$/gm, blank);
}

/** Every loading sign of its own in these files (path → text), as "file:line what". */
function loadingSigns(files: ReadonlyMap<string, string>): string[] {
  const sources = [...files].map(([file, text]) => ({ file, text: code(file, text) }));
  const endless = new Set(sources.flatMap(({ text }) => [...text.matchAll(/animation:([^;}]*\binfinite\b[^;}]*)/g)].flatMap((m) => m[1]!.match(/[A-Za-z][\w-]*/g) ?? [])));
  const found: string[] = [];
  for (const { file, text } of sources) {
    const say = (at: number, what: string) => {
      if (!Object.keys(FINE).some((fine) => `${file}: ${what}`.startsWith(fine))) found.push(`${file}:${text.slice(0, at).split('\n').length} ${what}`);
    };
    const all = (pattern: RegExp, what: (match: RegExpMatchArray) => string) => { for (const match of text.matchAll(pattern)) say(match.index, what(match)); };
    if (file !== LOADER_CSS) {
      for (const match of text.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
        const name = match[1]!, steps = match[2]!;
        if (/\brotate/.test(steps)) say(match.index, `the turning keyframe "${name}"`);
        else if (endless.has(name) && !(`${file} ${name}` in STATES)) say(match.index, `the endless movement "${name}"`);
      }
      // in one line, or this test could not tell which movement never ends
      all(/\banimation-name\s*:|\banimation-iteration-count\s*:\s*infinite\b|\banimation(?:Name|IterationCount)\s*:/g, () => 'a movement in several parts, write it as one `animation:`');
    }
    all(/<animateTransform\b|\biterations:\s*Infinity\b/g, () => 'an endless movement written by hand');
    all(/\bcircle-notch\b|\bname="spinner[\w-]*"/g, (m) => `the loading icon ${m[0]}`);
    all(/\bindeterminate\b|<progress(?![^>]*\bvalue=)[^>]*>/g, () => 'a bar without a share');
    all(/\bspin-ring\b|\.(?:spin|spinning|loader|skeleton|shimmer|loading-(?:dots|bar|ring))(?=\s*[{,:.>])/g, (m) => `the class "${m[0]}"`);
    if (!MAKERS.has(file)) all(/\bclass(?:Name)?\s*[=:]\s*\{?\s*["'`](?:[^"'`]*\s)?(?:spinner|spin|spinning|loader)(?=[\s"'`$])/g, () => 'a spinner made by hand');
    if (!WAITERS.has(file)) all(/\bnotLoaded\.value\b/g, () => 'a blank list while it loads, write <NotLoaded> around its empty words');
    all(/["'`>]\s*(Loading\b[^"'`<\n]*?(?:…|\.\.\.))/g, (m) => `"${m[1]}" as bare text`);
  }
  return found;
}
// #endregion

/**
 * Every page source of the app and the website by its path under apps/. Without the guests' page of 0.3.77-beta.5: it stays
 * byte for byte as it was published, for the links already sent; the page for new links (meet/2) is read.
 */
function pages(): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(path.join(APPS, dir), { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (dir === 'website/public/meet' && entry.name !== '2') continue;
      if (entry.isDirectory()) { if (entry.name !== 'vendor') walk(file); }
      else if (/\.(tsx?|css|html|m?js)$/.test(entry.name)) files.set(file, readFileSync(path.join(APPS, file), 'utf8'));
    }
  };
  for (const dir of ['desktop/src', 'website/src', 'website/public']) walk(dir);
  return files;
}

test('no page has a loading sign of its own', () => {
  const files = pages();
  assert.ok(files.size > 500 && files.has(LOADER_CSS), `read ${files.size} files`);
  assert.deepEqual(loadingSigns(files), [], INSTEAD);
});

test('every kind of a second loading sign is named with its file and line', () => {
  const css = 'desktop/src/ui/styles/x.css', page = 'desktop/src/ui/x/X.tsx';
  const one = (file: string, text: string) => loadingSigns(new Map([[file, text]]));
  for (const [file, text, what] of [
    [css, '.a { color: red; }\n@keyframes turn { to { transform: rotate(360deg); } }', ':2 the turning keyframe "turn"'],
    [css, '.b { animation: run 1s infinite; }\n@keyframes run { to { transform: translateX(100%); } }', ':2 the endless movement "run"'],
    [css, '@keyframes gleam { to { background-position: 200% 0; } }\n.c { animation: gleam 2s linear infinite; }', ':1 the endless movement "gleam"'],
    [css, '.d { animation: breathe 2s infinite; }\n@keyframes breathe { 50% { opacity: .4; } }', ':2 the endless movement "breathe"'],
    [css, '.e { animation-name: run; }', ':1 a movement in several parts, write it as one `animation:`'],
    [css, '.f { animation: run 1s; animation-iteration-count: infinite; }', ':1 a movement in several parts, write it as one `animation:`'],
    [css, '.spin-ring { border: 2px solid; }', ':1 the class "spin-ring"'],
    [css, '.skeleton { opacity: .5; }', ':1 the class ".skeleton"'],
    [css, '.b-bar.indeterminate { width: 30%; }', ':1 a bar without a share'],
    [page, 'const a = <span class="row spinner" />;', ':1 a spinner made by hand'],
    [page, 'const a = <Icon name="circle-notch" />;', ':1 the loading icon circle-notch'],
    [page, 'const a = <progress />;', ':1 a bar without a share'],
    [page, 'el.animate(turn, { duration: 900, iterations: Infinity });', ':1 an endless movement written by hand'],
    [page, 'const a = (\n  <p>Loading…</p>);', ':2 "Loading…" as bare text'],
    [page, "const a = ready ? list : 'Loading the list ...';", ':1 "Loading the list ..." as bare text'],
    [page, "const a = <EmptyState>{notLoaded.value ?? 'No chats yet.'}</EmptyState>;", ':1 a blank list while it loads, write <NotLoaded> around its empty words'],
  ] as const) assert.deepEqual(one(file, text), [file + what]);
  // what stays: a share, a state's pulse, a movement that ends, a comment, a label for the loader
  for (const [file, text] of [
    ['desktop/src/ui/styles/widgets.css', '.b-bar > i { width: 40%; }\n.live { animation: wf-rec 2s infinite; }\n@keyframes wf-rec { 50% { opacity: .4; } }'],
    [css, '.sheet { animation: rise .2s; }\n@keyframes rise { from { transform: translateY(8px); } }\n/* .spin-ring is gone */'],
    [page, '// "Loading…" stood here\nconst a = <Spinner inline label="Loading the list" />;\nconst b = <progress value={share} />;'],
  ] as const) assert.deepEqual(one(file, text), []);
});

test("the bubble's page and the pull on a phone take the loader from the same source", () => {
  const css = readFileSync(path.join(APPS, LOADER_CSS), 'utf8');
  const page = floatPage(css);
  assert.ok(page.includes(css), "its movement is the app's own stylesheet");
  assert.ok(page.includes(JSON.stringify(loaderMarkup(14)).slice(1, -1)), "its shape is the app's own markup");
  assert.match(floatPage(), /const LOADER = "<span class=/, 'without the stylesheet the page still stands');
  assert.match(loaderHtml(16), /^<span class="spinner" style="width:16px;height:16px" aria-hidden="true"><i class="spur small"/);
  const build = readFileSync(path.join(APPS, 'desktop/scripts/build.mjs'), 'utf8');
  assert.match(build, /src\/ui\/styles\/loader\.css'\), path\.join\(out, 'loader\.css'\)/);
});
