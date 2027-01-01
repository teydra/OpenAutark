// A program's window as Moonwalk reads it: the elements of Windows' UI Automation become the same rows a phone's screen has
// (phone/moon-touch.ts), so one reader, one loop and one guard work a browser, a phone and a PC program.
// Owns: which elements are rows, what each one is and says, and the way back from a row to its element.
// Never: reads a window or acts in it (moon-side.ts), names a thing for the worker (phone/moon-screen.ts).

import { isSecretLabel } from '../../shared/secrets/secret-places.ts';
import type { Box, MoonNode, MoonScreen } from '../phone/moon-touch.ts';
import { browsersOwn, pcSite, pcTakesLogin } from './moon-pc-login.ts';
import type { WindowInfo, WindowNodes } from './service.ts';
import type { UiNode } from './tree.ts';

/** A row and the element it stands for: which window it is in, and its own place on the screen in physical pixels. */
export interface PcRow { hwnd: number; node: UiNode }
export interface PcReading {
  screen: MoonScreen;
  rows: PcRow[];
  /** Where the reading's 0,0 is on the screen. */
  origin: { x: number; y: number };
}

type Row = MoonNode & { parent: number };

const PRESSED = new Set(['button', 'splitbutton', 'hyperlink', 'menuitem', 'listitem', 'treeitem', 'dataitem', 'tabitem', 'combobox', 'headeritem', 'checkbox', 'radiobutton']);
/** Parts of a window that are drawn, not worked: a scrollbar's own buttons only make a list longer. */
const SKIPPED = new Set(['scrollbar', 'thumb', 'separator', 'tooltip']);
const CLASS: Record<string, string> = {
  button: 'Button', splitbutton: 'Button', checkbox: 'CheckBox', radiobutton: 'RadioButton', tabitem: 'WindowTab', combobox: 'Spinner', edit: 'EditText',
  image: 'ImageView', text: 'TextView', hyperlink: 'Link', menuitem: 'MenuItem', listitem: 'ListItem', treeitem: 'TreeItem', dataitem: 'DataItem', slider: 'SeekBar',
};
/** A text only to be read (a log, a page, a terminal) stands as lines: so many of them, the last ones, where the newest words are. */
const READ_LINES = 80;
const TEXT_MAX = 300;

const has = (node: UiNode, pattern: string): boolean => !!node.patterns?.includes(pattern);
const wide = (node: UiNode): boolean => !!node.rect && node.rect[2] > 0 && node.rect[3] > 0;
/** Words are typed here: a field, or a document that can be written in. */
const typed = (node: UiNode): boolean => !node.readonly && (node.role === 'edit' || (node.role === 'document' && has(node, 'value')) || (node.role === 'document' && node.cls === 'RichEditD2DPT'));
const pressed = (node: UiNode): boolean => PRESSED.has(node.role) || has(node, 'invoke') || has(node, 'toggle') || has(node, 'select') || has(node, 'expand');
const many = (node: UiNode): boolean => node.role === 'document' || /\n/.test(String(node.value ?? '')) || (node.rect?.[3] ?? 0) > 70;

/** Stands in a value for something that is no text: a picture in a mail, and in Chrome the inside of an empty field. */
export const OBJECT = '\uFFFC';
/** The words in a value. One with nothing but that character and spaces is empty. */
export function wordsOf(value: string | number | undefined): string {
  const all = value === undefined ? '' : String(value);
  if (!all.includes(OBJECT)) return all;
  const words = all.replaceAll(OBJECT, '');
  return words.trim() ? words : '';
}

/** What a list item or a box shows beside its name: the choice of a combobox, a slider's place. */
function shown(node: UiNode): string {
  const name = node.name ?? '';
  const value = node.value === undefined || node.role === 'hyperlink' ? '' : wordsOf(node.value);
  const words = value && value !== name ? (name ? `${name}: ${value}` : value) : name;
  const open = node.expand === 'expanded' ? ' (open)' : node.expand === 'collapsed' && node.role !== 'combobox' ? ' (closed)' : '';
  return `${words.slice(0, TEXT_MAX - 10)}${words ? open : ''}`;
}

/** The reading of one window, with the menus open in front of it. `rect`: the window's own place. */
export function pcScreen(read: WindowNodes, window: { process: string; rect?: [number, number, number, number] }, id: number): PcReading {
  const popups = read.popups.filter(({ from }) => wide(read.nodes[from] ?? ({} as UiNode)));
  const roots = [read.nodes[0], ...popups.map(({ from }) => read.nodes[from])].flatMap((node) => (node && wide(node) ? [node.rect!] : []));
  const all = roots.length ? roots : [window.rect ?? [0, 0, 1, 1]];
  const x = Math.min(...all.map((r) => r[0]));
  const y = Math.min(...all.map((r) => r[1]));
  const width = Math.max(...all.map((r) => r[0] + r[2])) - x;
  const height = Math.max(...all.map((r) => r[1] + r[3])) - y;

  const nodes: Row[] = [];
  const rows: PcRow[] = [];
  const takes = pcTakesLogin(read, window.process);
  /** Per element: the row it became or, when it is none, the row it belongs to. -2: it and all in it is left out. */
  const place: number[] = [];
  const starts: { bounds: Box; name: string; from: number }[] = [];
  const box = ([l, t, w, h]: [number, number, number, number]): Box => [
    Math.max(0, Math.round(l - x)), Math.max(0, Math.round(t - y)), Math.min(width, Math.round(l + w - x)), Math.min(height, Math.round(t + h - y)),
  ];
  const add = (row: Partial<MoonNode>, parent: number, source: PcRow): number => {
    nodes.push({ index: nodes.length, depth: parent < 0 ? 0 : (nodes[parent]?.depth ?? 0) + 1, pkg: window.process, ...row, parent } as Row);
    rows.push(source);
    return nodes.length - 1;
  };

  let part = -1;
  read.nodes.forEach((node, i) => {
    while (popups[part + 1] && popups[part + 1]!.from <= i) {
      part += 1;
      starts.push({ bounds: box(read.nodes[popups[part]!.from]!.rect!), name: popups[part]!.beside ?? (read.nodes[popups[part]!.from]!.name || 'the open menu'), from: nodes.length });
    }
    const hwnd = part < 0 ? read.hwnd : popups[part]!.hwnd;
    const above = node.p >= 0 && node.p < i ? place[node.p] ?? -1 : -1;
    if (above === -2 || SKIPPED.has(node.role)) { place[i] = -2; return; }
    const parent = above;
    const bounds = wide(node) ? box(node.rect!) : undefined;
    if (node.offscreen || !bounds || bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) { place[i] = parent; return; }
    const source: PcRow = { hwnd, node };
    const state = { bounds, ...(node.rid ? { rid: node.rid } : {}), ...(node.disabled ? { enabled: false } : {}), ...(node.focused ? { focused: true } : {}) };
    const id = node.aid && !/^\d+$/.test(node.aid) ? node.aid : undefined;

    if (typed(node) || node.password) {
      const secret = !!node.password || isSecretLabel(node.name) || isSecretLabel(node.aid);
      const value = wordsOf(node.value).replace(/\r\n?/g, '\n');
      place[i] = add({
        ...state, cls: 'EditText', edit: true, clickable: true, ...(id ? { id } : {}), ...(node.name ? { hint: node.name.slice(0, TEXT_MAX) } : {}),
        ...(secret ? { password: true, ...(value ? { filled: true } : {}) } : value ? { text: value } : {}),
        ...(!secret && many(node) ? { lines: true, long: true } : {}), ...(node.up ? { up: true } : {}), ...(node.down ? { down: true } : {}),
        ...(takes(i) ? { login: true } : {}), ...(node.password && browsersOwn(read, window.process, i) ? { apart: true } : {}),
      }, parent, source);
      return;
    }

    const lists = has(node, 'scroll') && (node.up || node.down);
    const reads = (node.role === 'document' || node.role === 'edit') && typeof node.value === 'string' && node.value.trim() !== '' && node.value !== node.name;
    if (reads && !read.nodes.some((child) => child.p === i && (child.name || child.value !== undefined))) {
      // Nothing in it says what it shows: its text becomes lines from top to bottom.
      const lines = String(node.value).split(/\r\n?|\n/).map((line) => line.trimEnd()).filter((line) => line.trim()).slice(-READ_LINES);
      const at = add({ ...state, cls: 'Document', ...(node.name ? { desc: node.name.slice(0, TEXT_MAX) } : {}), ...(lists ? { scrollable: true, up: node.up, down: node.down } : {}) }, parent, source);
      const each = (bounds[3] - bounds[1]) / lines.length;
      lines.forEach((line, k) => {
        const top = Math.round(bounds[1] + k * each);
        add({ cls: 'TextView', text: line.slice(0, TEXT_MAX), bounds: [bounds[0], top, bounds[2], Math.max(top + 1, Math.round(bounds[1] + (k + 1) * each))] }, at, source);
      });
      place[i] = at;
      return;
    }

    const press = pressed(node) && node.role !== 'window' && node.role !== 'document';
    const words = shown(node);
    if (node.role === 'text' && words) {
      // A button's own label would only say its name twice.
      for (let up = parent; up >= 0; up = nodes[up]!.parent) if (nodes[up]!.clickable) { if ((nodes[up]!.text ?? '').includes(words)) { place[i] = parent; return; } break; }
    }
    if (!press && !lists && !words && !node.focused) { place[i] = parent; return; }
    const toggles = has(node, 'toggle') || node.role === 'checkbox';
    const picks = node.role === 'radiobutton';
    place[i] = add({
      ...state,
      cls: toggles && node.role !== 'checkbox' ? 'Switch' : CLASS[node.role] ?? 'View',
      ...(id ? { id } : {}),
      // A window's or a pane's name is the frame around everything, and the title says it already.
      ...(words && (press || !['window', 'pane', 'group', 'custom', 'titlebar', 'document'].includes(node.role)) ? { text: words } : {}),
      ...(press ? { clickable: true } : {}),
      ...(toggles || picks ? { checkable: true, checked: toggles ? node.toggle === 'on' : !!node.selected } : {}),
      ...(node.selected && !picks ? { selected: true } : {}),
      ...(node.role === 'header' ? { heading: true } : {}),
      ...(lists ? { scrollable: true, ...(node.up ? { up: true } : {}), ...(node.down ? { down: true } : {}) } : {}),
    }, parent, source);
  });

  return {
    screen: {
      id, nodes, pkg: window.process, site: pcSite(read, window.process), title: read.title, window: read.hwnd, width: Math.max(1, width), height: Math.max(1, height),
      covers: starts, ...(popups.some((one) => one.beside === undefined) ? { front: true } : {}),
    },
    rows, origin: { x, y },
  };
}

/** Nothing to read: no window is open, or this one is not for a job. */
export function pcNothing(window: WindowInfo | undefined, process: string): PcReading {
  const [x, y, width, height] = window?.rect ?? [0, 0, 1, 1];
  return {
    screen: {
      nodes: window ? [] : [{ index: 0, depth: 0, parent: -1, cls: 'TextView', pkg: '', text: 'No program is open. Open one with u "Name".', bounds: [0, 0, 1, 1] }],
      pkg: process, title: window?.title ?? '', window: window?.hwnd ?? 0, width: Math.max(1, width), height: Math.max(1, height),
    },
    rows: [], origin: { x, y },
  };
}

/** What a reading shows, to tell whether a step changed anything. A scroll moves the focus at once and the page later: `focus` false leaves it out. */
export function pcMark({ screen }: PcReading, focus = true): string {
  return JSON.stringify([screen.window, screen.title, screen.nodes.map((n) => [n.cls, n.text, n.desc, n.checked, n.selected, n.enabled, focus && n.focused, n.bounds])]);
}
