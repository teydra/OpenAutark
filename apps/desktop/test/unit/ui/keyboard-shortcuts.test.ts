import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

type Keydown = (event: Record<string, unknown>) => void;
let keydown: Keydown = () => assert.fail('no keydown listener');
// lib/hotkeys.ts installs its one listener on the window at the first registration
(globalThis as { window?: unknown }).window = { addEventListener: (_type: string, listener: Keydown) => { keydown = listener; } };

const { comboLabel, hotkey, listHotkeys } = await import('../../../src/ui/lib/hotkeys.ts');
const { shortcutGroups } = await import('../../../src/ui/shell/shortcuts-model.ts');
const { zoomKey } = await import('../../../src/ui/lib/text-size.ts');
type Here = Parameters<typeof shortcutGroups>[0];

const windows: Here = { mac: false, desktopApp: true, enterSends: true, feedback: true, bubble: true, global: true, stopWork: true, browser: true };
const rows = (here: Here) => Object.fromEntries(shortcutGroups(here).groups.flatMap((group) => group.rows.map((row) => [row.label, row.keys])));

test('the list reads the registry: only named shortcuts that work here, gone once unregistered', () => {
  let hasSidebar = true;
  let pressed = 0;
  const off = [
    hotkey('mod+k', () => { pressed++; }, { label: 'Search and commands' }),
    hotkey('mod+b', () => {}, { label: 'Show or hide sidebar', shown: () => hasSidebar }),
    hotkey('mod+j', () => {}), // unnamed: works, not listed
  ];
  assert.deepEqual(listHotkeys(), [{ combo: 'mod+k', label: 'Search and commands' }, { combo: 'mod+b', label: 'Show or hide sidebar' }]);
  assert.equal(rows(windows)['Show or hide sidebar'], 'Ctrl+B');
  keydown({ key: 'k', ctrlKey: true, metaKey: true, altKey: false, shiftKey: false, target: null, preventDefault: () => {} });
  assert.equal(pressed, 1, 'a named shortcut still runs');
  hasSidebar = false;
  assert.deepEqual(listHotkeys().map((key) => key.combo), ['mod+k']);
  assert.equal(rows(windows)['Show or hide sidebar'], undefined);
  assert.equal(rows(windows)['Search and commands'], 'Ctrl+K');
  off.forEach((fn) => fn());
  assert.deepEqual(listHotkeys(), []);
});

test('platform labels: Windows/Linux and macOS', () => {
  assert.equal(comboLabel('mod+,', false), 'Ctrl+,');
  assert.equal(comboLabel('mod+,', true), '⌘,');
  const pc = rows(windows);
  assert.equal(pc['Feedback'], 'Ctrl+Shift+F');
  assert.equal(pc['Open or close the bubble'], 'Ctrl+Alt+N');
  assert.equal(pc['Stop all agent work, while agents work'], 'Ctrl+Alt+Shift+X');
  const mac = rows({ ...windows, mac: true });
  assert.equal(mac['Feedback'], '⌘⇧F');
  assert.equal(mac['Open or close the bubble'], '⌘⌥N');
  assert.equal(mac['Stop all agent work, while agents work'], '⌃⌥⇧X'); // Control, not Command
});

test('only what works for this window and person is listed', () => {
  const web = shortcutGroups({ ...windows, desktopApp: false, feedback: false, bubble: false, global: false, browser: false });
  assert.deepEqual(web.groups.map((group) => group.title), ['Message field']);
  assert.equal(web.note, undefined);
  assert.equal(rows({ ...windows, stopWork: false })['Stop all agent work, while agents work'], undefined);
  assert.equal(rows({ ...windows, bubble: false })['Open or close the bubble'], undefined);
  assert.equal(rows({ ...windows, global: false })['Open or close the bubble'], undefined); // Wayland: no global keys
  assert.equal(rows({ ...windows, feedback: false })['Feedback'], undefined);
});

test('the message field follows "Enter sends"', () => {
  assert.equal(rows(windows)['Send'], 'Enter');
  assert.equal(rows(windows)['New line'], 'Shift+Enter');
  assert.equal(rows({ ...windows, enterSends: false })['Send'], 'Ctrl+Enter');
  assert.equal(rows({ ...windows, enterSends: false })['New line'], 'Enter');
});

test('the listed text-size keys are the ones that size the text', () => {
  assert.equal(rows(windows)['Text bigger, smaller, normal'], 'Ctrl + / − / 0');
  assert.deepEqual(['+', '-', '0'].map((key) => zoomKey({ key, mod: true, alt: false })), [1, -1, 0]);
});

test('every app shortcut registered in the UI names itself, so the list cannot miss one', () => {
  const root = new URL('../../../src/ui/', import.meta.url);
  const calls = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file))
    .flatMap((file) => [...readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8').matchAll(/\bhotkey\(\s*['"`]([^'"`]+)['"`].*/g)]);
  const shortcuts = new Map<string, string>();
  for (const [line, combo] of calls) {
    const label = line.match(/\blabel:\s*['"]([^'"]+)['"]/);
    assert.ok(label, line);
    assert.notEqual(combo, 'mod+n');
    assert.notEqual(label[1], 'New chat');
    shortcuts.set(combo, label[1]);
  }
  assert.equal(shortcuts.get('mod+k'), 'Search and commands');
  assert.equal(shortcuts.get('mod+,'), 'Open or close Settings');
  assert.equal(shortcuts.get('mod+b'), 'Show or hide sidebar');
});
