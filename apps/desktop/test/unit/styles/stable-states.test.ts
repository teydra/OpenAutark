// B-044 §2, the owner's standing rule ("Ich mag nicht, dass sich da irgendwas bewegt … Alles bleibt
// 100 Prozent gerade"): selection and toggles change colour, background, border colour or an icon –
// never the box. A CSS lint over the header, nav and view stylesheets (src/ui/styles, all but the
// message content sheets): no rule whose selector carries a state – .selected, .on, .current,
// .active, .pressed, .expanded, [aria-pressed], [aria-expanded], [aria-selected], [aria-current], [aria-checked]
// (a checked menu item, round 2 of the visual pass) or :has(…) –
// sets font-weight, padding, margin, width (min-/max- too) or min-height, because a neighbour would
// move when the state flips; nor does a state class or aria state hide a box (display: none – a narrow tab's × that
// came only with the selection moved its icon). `:has(…)` naming the phone layout (.mobile-shell) is a layout mode, not
// a state. The few deliberate exceptions are listed in ALLOWED, each with why it moves nothing. The
// main views' scroll areas reserve their scrollbar (scrollbar-gutter: stable), so a list that grows
// past the window does not narrow its column.
// Owns: these static checks of the CSS text. Never: renders (test/ui/lib/stable.mjs measures boxes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { splitList, styleRules } from './css-rules.ts';

const STYLES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui/styles');
/** Content inside messages (markdown, display blocks): its :has(…) rules describe the content's shape, not a control's state. */
const CONTENT = new Set(['blocks.css', 'markdown.css', 'widgets.css']);
const FILES = readdirSync(STYLES).filter((name) => name.endsWith('.css') && name !== 'index.css' && name !== 'tokens.css' && !CONTENT.has(name)).sort();

const STATE = /\.(?:selected|on|current|active|pressed|expanded)(?![\w-])|\[aria-(?:pressed|expanded|selected|current|checked)\b|:has\((?![^)]*\.mobile-shell)/;
const SIZE = /^(?:font-weight|padding(?:-[a-z-]+)?|margin(?:-[a-z-]+)?|(?:min-|max-)?width|min-height)$/;

/** Deliberate exceptions: file, a part of the selector, and why nothing moves. */
const ALLOWED: Array<{ file: string; selector: string; why: string }> = [
  { file: 'chat.css', selector: '.message.human .message-content:has(', why: 'the shape of the message content (a display block needs the full bubble width), fixed once the message renders' },
  { file: 'chat.css', selector: '.message:has(.message-author .avatar.working)', why: 'the streaming caret after the last word of a reply being written: it follows the text, no control moves' },
  { file: 'settings.css', selector: '.mode-option.selected .mode-radio::after', why: 'the radio\'s dot inside its fixed 18 px ring (grid-centred), the ring keeps its size' },
  { file: 'mobile.css', selector: '.mobile-shell.pushed .mobile-main:not(:has(> .chat-view))', why: 'the pushed screen\'s kind (a chat brings its own bottom inset), not a state of a control' },
  { file: 'tasks-detail.css', selector: '.todo-tool .w-record:not(:has(.w-record-dot))', why: 'the owner\'s "the big teleprompter only while recording": the script reads like the notes until Record, then the take\'s own view takes over – a mode of the tool, not a click on a neighbour' },
  { file: 'file-view-word.css', selector: '.word-p:has(> .word-way)', why: 'a document\'s contents line, whose link brings its own height: the shape of the text, fixed once the file is drawn' },
  { file: 'who-works.css', selector: '.device-row:has(+ .machine-jobs)', why: 'a machine\'s row and its results are one block, drawn together or not at all by the caller\'s rights: no click changes it' },
  { file: 'friends.css', selector: 'body:has(.friends-layer.phone) .mobile-shell > .status-host', why: 'People covers a phone\'s whole screen and the status lines move under its head: a mode of the screen, and nothing else in it is laid out by them' },
  { file: 'moon-bar.css', selector: '.workspace-pane > :has(+ .moon-bar)', why: 'the page above the Moonwalk strip fills the rest of the pane, as it does as the pane\'s last child (chat-area.css, team.css): the same box rule in both cases, no control changes its size' },
  { file: 'work-view.css', selector: '.work-job.solo .work-mark:has(> .work-dot)', why: 'the mark of a single job is a dot or an icon, each with its own width: the job says which, no click changes it' },
  { file: 'work-view.css', selector: '.work-end:has(> [data-waiting])', why: 'how long a job waits stands in the line itself, in place of the buttons over its end: the job says so, no click changes it' },
  { file: 'work-view.css', selector: '.work-view:has(.work-mark) > .work-rest', why: 'the line for the remaining jobs starts under the words of those above, which have a mark or not: the shape of the list, no click changes it' },
];

function violations(): string[] {
  const out: string[] = [];
  for (const file of FILES) {
    for (const rule of styleRules(readFileSync(path.join(STYLES, file), 'utf8'))) {
      for (const selector of splitList(rule.selector)) {
        if (!STATE.test(selector)) continue;
        if (ALLOWED.some((entry) => entry.file === file && selector.includes(entry.selector))) continue;
        const sized = rule.declarations.filter((item) => SIZE.test(item.property));
        if (sized.length) out.push(`${file}:${rule.line} ${selector} { ${sized.map((item) => `${item.property}: ${item.value}`).join('; ')} }`);
      }
    }
  }
  return out;
}

test('no state selector changes a box: selection is colour, background or an icon, never weight, padding, margin or size', () => {
  assert.ok(FILES.length > 20, 'the stylesheets were found');
  assert.ok(FILES.includes('header.css') && FILES.includes('chat.css') && FILES.includes('mobile.css'), 'headers, views and the phone layout are checked');
  assert.deepEqual(violations(), [], 'move the size into the base rule (the same in every state) or change only colour/background');
});

/** The state part of STATE without :has(…), which there describes content's shape (an empty label, a model's effort). */
const CLASS_STATE = /\.(?:selected|on|current|active|pressed|expanded)(?![\w-])|\[aria-(?:pressed|expanded|selected|current|checked)\b/;

test('no state class hides a box: what comes and goes with a state keeps its room and changes colour', () => {
  const hidden: string[] = [];
  for (const file of FILES) {
    for (const rule of styleRules(readFileSync(path.join(STYLES, file), 'utf8'))) {
      if (!rule.declarations.some((item) => item.property === 'display' && item.value === 'none')) continue;
      for (const selector of splitList(rule.selector)) if (CLASS_STATE.test(selector)) hidden.push(`${file}:${rule.line} ${selector}`);
    }
  }
  assert.deepEqual(hidden, [], 'keep the box in every state (transparent, as the tabs\' × cells) instead of display: none');
  const sample = styleRules('.a:not(.selected) .b { display: none } .c:has(.d:empty) { display: none } .e.on .f { display: block }');
  assert.deepEqual(sample.flatMap((rule) => splitList(rule.selector).filter((selector) => CLASS_STATE.test(selector) && rule.declarations.some((item) => item.property === 'display' && item.value === 'none'))), ['.a:not(.selected) .b'], 'the check sees what it must refuse');
});

/** The main views' scroll areas (B-044 §2): a scrollbar that comes with more rows must not narrow the column. */
const VIEW_SCROLLERS: Array<{ file: string; selector: string }> = [
  { file: 'chat.css', selector: '.message-scroller' }, { file: 'chat.css', selector: '.chat-panel-body' },
  { file: 'tasks-page.css', selector: '.tasks-list' }, { file: 'tasks-page.css', selector: '.cal-scroll' }, // a task's facts scroll in .chat-panel-body (04.12.2026)
  { file: 'team.css', selector: '.agent-scroll' }, // .team-scroll went as dead code (r28)
  { file: 'settings.css', selector: '.settings-body' },
  { file: 'first-run.css', selector: '.first-run-scroll' }, { file: 'shell.css', selector: '.sidebar-body' },
  { file: 'repair.css', selector: '.repair-view' },
  // visual pass, round 2: a dialog's content (lib/dialog.tsx) – a field never shifts when the form starts to scroll
  { file: 'overlays.css', selector: '.dialog-content' },
];

/** Declarations of the rule written exactly as `selector` in `file`. */
function declarations(file: string, selector: string): Record<string, string> {
  const rule = styleRules(readFileSync(path.join(STYLES, file), 'utf8')).find((entry) => entry.selector === selector);
  assert.ok(rule, `${file}: ${selector}`);
  return Object.fromEntries(rule.declarations.map((item) => [item.property, item.value]));
}
