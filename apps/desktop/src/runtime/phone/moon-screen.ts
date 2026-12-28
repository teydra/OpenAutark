// A phone's screen as Moonwalk reads it: the rows of Android's accessibility tree become the same short numbered lines
// as a web page does (runtime/browser/moon-eyes.ts), so one loop, one guard and one language work both.
// Owns: which rows are things, their names, kinds and states, and what stands in one line.
// Never: asks a phone (moon-run.ts), finds the point of a touch (moon-touch.ts), gives out numbers (shared/model/moon-look.ts),
// judges a press (moonwalk/guard.ts with the phone's own words in moon-guard.ts; here the guard only gets all that the screen
// says about a thing).
import { createHash } from 'node:crypto';
import type { EyesItem, EyesRead } from '../../shared/model/moon-look.ts';
import type { Floor } from '../moonwalk/guard.ts';
import { enterFloor, held, isMessage, isSecret, isSecretId, pressFloor, RISKY, said, type PhoneThing } from './moon-guard.ts';
import { area, listOf, type Box, type MoonNode, type MoonScreen } from './moon-touch.ts';

export interface ScreenRead {
  read: EyesRead;
  /** The row behind each item, by place in `read.items`. */
  rows: number[];
  /** The rows of fields only the person fills or reads, by their name too: what they hold is in no item. */
  secrets: ReadonlySet<number>;
}

type Kind = 'press' | 'field' | 'box' | 'pick';
interface Piece { box: Box; parts: (string | number)[] }
/** Words on the screen, and the row they stand in. */
interface Words { row: number; box: Box; text: string }

const NAME_MAX = 140;
const ABOUT_MAX = 40;
const VALUE_MAX = 300;
/** A PC's document: enough to work on it, not the whole of it. */
const LONG_MAX = 2000;
const LINE_PARTS = 40;
/** So many words on each side tell a thing from its like: a card can have a price and a line or two between the name and the button. */
const NEAR = 4;
/** Prices, counts and times: they can be the same in two lines and change in one. */
const AMOUNTS = /\p{Sc}?\s*\d[\d.,:]*\s*(?:\p{L}{1,3}(?!\p{L})|%|\p{Sc})?/gu;
/** A press area this large that holds other things is the ground they stand on, not a thing of its own. */
const GROUND = 0.6;
const SEARCHES = /(?<!\p{L})(?:search|such(?:e|en|begriff)|durchsuchen|find|finden|filter|query)(?!\p{L})/iu;
/** Ids that name the part, not what it does: such a thing stays without a name, and the guard treats it as unknown. */
const PLAIN_ID = /^(?:(?:button|btn|icon|image|img|view|container|item|layout|frame|content|root|card|row|text|title|wrapper|holder|action|clickable|main|the|left|right|start|end|top|bottom|first|second|resource|name|obfuscated|fab|floating)\d*|\d+| )+$/i;
/** Does an id say more than which part it is? "0_resource_name_obfuscated" and "ab1" say nothing. */
const tells = (id: string): boolean => /\p{L}{3}/u.test(id) && !PLAIN_ID.test(id);
/** Boxes that only note a choice. Whatever else can be on and off acts at once, like a button. */
const TICKS = /(?:CheckBox|RadioButton|CheckedTextView|Chip)$/;
/** The names beside a field that Enter is told with, at the most; those that cost or can't be undone always. */
const BESIDE_MAX = 8;

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** Text and description of one thing: the longer one when it says the other too, else both. "OK" can be described as "Buy now". */
function both(text = '', desc = ''): string {
  if (!text || !desc) return text || desc;
  const [a, b] = [text, desc].map((words) => ` ${words.toLowerCase().replace(/[\s.,;:!?…-]+/g, ' ').trim()} `) as [string, string];
  return a.includes(b) ? text : b.includes(a) ? desc : `${text} (${desc})`;
}

/** "com.app:id/btn_sendMessage" → "btn send message". */
export function idWords(id: string | undefined): string {
  const last = (id ?? '').replace(/^.*[/:]/, '');
  return last.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').replace(/[_\-.\s]+/g, ' ').trim().toLowerCase();
}

/** What a touch at this row does by itself. A box that only shows its state belongs to the row around it. */
const touchable = (node: MoonNode): boolean => !!(node.clickable || node.edit || node.checkable);

class Reader {
  private readonly nodes: MoonNode[];
  private readonly inside: number[][];
  private readonly kinds: (Kind | null)[];
  /** The box whose state a row shows, by row: a line of the settings and the switch at its end are one thing. */
  private readonly switches = new Map<number, number>();
  private readonly items: EyesItem[] = [];
  private readonly rows: number[] = [];
  private readonly place = new Map<number, number>();
  private readonly secrets = new Set<number>();
  /** Words that belong to no thing: what a page says about its buttons. */
  private loose: Words[] = [];
  private readonly scene = { secret: false, message: false, risky: false };
  private readonly screen: MoonScreen;
  private readonly title: string;

  constructor(screen: MoonScreen) {
    this.screen = screen;
    this.title = said(screen.title);
    this.nodes = screen.nodes.map((node) => ({ ...node, text: node.edit ? node.text ?? '' : said(node.text), desc: said(node.desc), hint: said(node.hint) }));
    this.inside = this.nodes.map(() => []);
    this.nodes.forEach((node, i) => { this.inside[node.parent]?.push(i); });
    this.kinds = this.nodes.map((node) => this.kindOf(node));
    this.nodes.forEach((node, i) => { this.fold(node, i); });
  }

  run(): ScreenRead {
    this.look();
    this.nodes.forEach((_node, i) => { if (this.kinds[i]) { this.place.set(i, this.items.length); this.rows.push(i); this.items.push(this.item(i)); } });
    this.tellApart();
    this.items.forEach((item, at) => { if (item.kind === 'field') item.enter = this.enterOf(this.rows[at] ?? -1, item); });
    const { screen } = this;
    const pieces = this.nodes.flatMap((node, i) => (node.parent < 0 ? this.walk(i) : []));
    const lines = sideBySide(pieces);
    const more = (['up', 'down'] as const).filter((way) => listOf(screen, null, way === 'up') >= 0);
    if (more.includes('up')) lines.unshift(['(more above: v up)']);
    if (more.includes('down')) lines.push(['(more below: v)']);
    const focused = this.nodes.findIndex((node, i) => !!node.focused && this.kinds[i] === 'field');
    return {
      read: {
        binding: { route: `${screen.pkg}#${screen.window}`, values: stamp(this.items) },
        title: this.title, url: `app://${screen.pkg}`, ...(screen.front ? { front: true } : {}),
        focus: this.place.get(focused) ?? -1, lines, items: this.items,
      },
      rows: this.rows, secrets: this.secrets,
    };
  }

  /** What the whole screen says about each of its things. */
  private look(): void {
    this.loose = this.nodes.flatMap((node, i) => (this.kinds[i] || node.edit || !node.bounds || !this.own(i) || this.owner(i) >= 0 ? [] : [{ row: i, box: node.bounds, text: this.own(i) }]));
    const fields = this.nodes.flatMap((_node, i) => (this.kinds[i] === 'field' ? [i] : []));
    for (const i of fields) if (this.nodes[i]?.password || this.labels(i).some(isSecret) || isSecretId(this.id(i))) this.secrets.add(i);
    const page = [this.title, ...this.loose.map(({ text }) => text)];
    this.scene.secret = this.secrets.size > 0 || page.some(isSecret);
    this.scene.message = fields.some((i) => this.writes(i));
    this.scene.risky = /settings$/i.test(this.screen.pkg) && page.some((text) => RISKY.test(text));
  }

  // ---- what is a thing ----

  private kindOf(node: MoonNode): Kind | null {
    if (!node.bounds || !area(node.bounds)) return null;
    if (node.edit) return 'field';
    if (node.checkable) return node.cls === 'RadioButton' || node.cls === 'CheckedTextView' ? 'pick' : 'box';
    return node.clickable ? 'press' : null;
  }

  private fold(node: MoonNode, i: number): void {
    const kind = this.kinds[i];
    if (kind === 'press' && node.bounds && area(node.bounds) > GROUND * this.screen.width * this.screen.height && this.holds(i)) this.kinds[i] = null;
    if ((kind !== 'box' && kind !== 'pick') || node.clickable) return;
    const owner = this.owner(i);
    if (owner < 0 || this.kinds[owner] !== 'press' || this.switches.has(owner)) return;
    this.switches.set(owner, i);
    this.kinds[owner] = kind;
    this.kinds[i] = null;
  }

  /** Does something else in this row take a touch? */
  private holds(i: number): boolean {
    return (this.inside[i] ?? []).some((child) => { const node = this.nodes[child]; return (!!node && touchable(node)) || this.holds(child); });
  }

  private owner(i: number): number {
    let at = this.nodes[i]?.parent ?? -1;
    while (at >= 0 && !this.kinds[at]) at = this.nodes[at]?.parent ?? -1;
    return at;
  }

  // ---- its words ----

  private own(i: number): string {
    const node = this.nodes[i];
    return !node || node.edit ? '' : both(node.text, node.desc);
  }

  private id(i: number): string { return said(idWords(this.nodes[i]?.id)); }

  /** The words inside a field that are not what was typed: many apps draw its label there. */
  private within(i: number): string[] {
    const typed = this.nodes[i]?.text;
    return (this.inside[i] ?? []).flatMap((child) => (this.kinds[child] ? [] : this.words(child))).filter((text) => text !== typed && /\p{L}/u.test(text));
  }

  /** All that names a field. */
  private labels(i: number): string[] { return [this.nodes[i]?.hint ?? '', this.nodes[i]?.desc ?? '', ...this.within(i), this.before(i)].filter(Boolean); }

  /** Is this field for a message? */
  private writes(i: number): boolean { return [...this.labels(i), this.id(i)].some(isMessage); }

  /** Every text and every description in a row, each as the app gives it. */
  private texts(i: number): string[] {
    const node = this.nodes[i];
    return [...(!node || node.edit ? [] : [node.text ?? '', node.desc ?? ''].filter(Boolean)), ...(this.inside[i] ?? []).flatMap((child) => (this.kinds[child] ? [] : this.texts(child)))];
  }

  /** The words of a row and all in it that is no thing of its own, each once. */
  private words(i: number, all = false): string[] {
    const own = this.own(i);
    const inner = (this.inside[i] ?? []).flatMap((child) => (this.kinds[child] && !all ? [] : this.words(child, all)));
    const rest = [...new Set(inner)].filter((text) => text !== own && !own.includes(text));
    return own ? [own, ...rest] : rest;
  }

  private item(i: number): EyesItem {
    const node = this.nodes[i] ?? { index: i, depth: 0, parent: -1 };
    const kind = this.kinds[i];
    const box = this.nodes[this.switches.get(i) ?? i] ?? node;
    const off = node.enabled === false ? ' (off)' : '';
    if (kind === 'field') {
      const name = both(node.hint, node.desc) || this.within(i)[0] || this.before(i) || this.id(i);
      const value = held(clip(node.text ?? '', node.long ? LONG_MAX : VALUE_MAX));
      const state = this.secrets.has(i) ? ((node.password ? node.filled : value) ? 'filled, hidden' : 'empty, secret') : value ? `"${value}"` : 'empty';
      return { kind: 'field', name: clip(name, NAME_MAX), about: '', state: state + off };
    }
    const words = this.words(i);
    const id = this.id(i);
    const name = words[0] ?? ((kind !== 'press' && this.before(i)) || (tells(id) ? `(${id})` : ''));
    const state = kind === 'press' ? (node.selected ? 'on' : '') : box.checked ? 'on' : 'off';
    // Only what calls itself a switch is one: apps also build answers, votes and buttons out of what can be ticked.
    const how = kind === 'box' && /Switch$/.test(box.cls ?? '') ? '' : kind !== 'press' || /Tab$/.test(node.cls ?? '') ? 'tick' : words.length > 1 || this.holds(i) ? 'row' : '';
    return { kind: kind === 'press' ? '' : kind ?? '', name: clip(name, NAME_MAX), about: '', state: (state + off).trim(), how, floor: this.least(i, how) };
  }

  /** What a press on it does at the least, by all that the screen says about it (moon-guard.ts). */
  private least(i: number, how: string): Floor {
    const press = this.kinds[i] === 'press';
    const is: PhoneThing['is'] = !press && !TICKS.test(this.nodes[this.switches.get(i) ?? i]?.cls ?? '') ? 'switch'
      : how === 'tick' ? (press ? 'tab' : 'tick') : how === 'row' && !/Button$/.test(this.nodes[i]?.cls ?? '') ? 'row' : 'button';
    const own = this.texts(i);
    // a switch or a box often stands beside its words
    const texts = [...(own.length || press ? own : [this.before(i)]), ...(is === 'switch' ? this.around(i).line.map(({ text }) => text) : [])];
    const id = this.id(i);
    return pressFloor({ is, texts, id, tells: tells(id), front: !!this.screen.front, near: () => this.near(i), ...this.scene });
  }

  private around(i: number): { line: Words[]; near: Words[][] } { return beside(this.nodes[i]?.bounds ?? [0, 0, 0, 0], i, this.loose); }

  /** What a yes agrees with: all that a window in front says, else the words in its line and the closest above and below it. */
  private near(i: number): string[] {
    if (!this.screen.front) { const { line, near } = this.around(i); return [this.title, ...[...line, ...(near[0] ?? []), ...(near[1] ?? [])].map(({ text }) => text)]; }
    const button = (at: number): boolean => this.kinds[at] === 'press' && this.words(at).length < 2 && !this.holds(at);
    return [this.title, ...this.nodes.flatMap((_node, at) => { const text = this.own(at); return !text || this.path(at).some((up) => up === i || button(up)) ? [] : [text]; })];
  }

  /** The words that stand closest before a field or a box without a name of its own. */
  private before(i: number): string {
    for (let at = i, up = this.nodes[i]?.parent ?? -1, rounds = 0; up >= 0 && rounds < 3; at = up, up = this.nodes[up]?.parent ?? -1, rounds += 1) {
      const sisters = this.inside[up] ?? [];
      for (const other of sisters.slice(0, sisters.indexOf(at)).reverse()) {
        if (this.kinds[other] === 'field') return '';
        const words = this.words(other);
        if (words.length) return words[0] ?? '';
      }
      const own = this.own(up);
      if (own) return own;
    }
    return '';
  }

  /** Things of one name are told apart by the words of the largest place that holds only this one of them. */
  private tellApart(): void {
    const groups = new Map<string, number[]>();
    this.items.forEach((item, at) => { const key = `${item.kind}|${item.name}`; groups.set(key, [...(groups.get(key) ?? []), at]); });
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const above = group.map((at) => this.path(this.rows[at] ?? -1));
      group.forEach((at, k) => {
        const item = this.items[at];
        const others = new Set(above.flatMap((path, j) => (j === k ? [] : path)));
        const alone = (above[k] ?? []).filter((row) => !others.has(row));
        const words = alone.length ? this.words(alone[alone.length - 1] ?? -1, true).filter((text) => text !== item?.name) : [];
        if (item) item.about = clip(words.join(' '), ABOUT_MAX);
      });
      const alike = new Map<string, number[]>();
      for (const at of group) { const about = this.items[at]?.about ?? ''; alike.set(about, [...(alike.get(about) ?? []), at]); }
      for (const twins of alike.values()) if (twins.length > 1) this.placeTwins(twins);
    }
  }

  /** Android drops the boxes that only lay things out, so a list can come as "Tea, Add, Coffee, Add" without its lines. Then the words
   *  around each one tell them apart, and go into its number: when the list moves, "Add" beside Coffee is not the one beside Tea. */
  private placeTwins(twins: number[]): void {
    const rows = twins.map((at) => this.rows[at] ?? -1);
    const within = new Set(rows);
    this.nodes.forEach((node, i) => { if (within.has(node.parent)) within.add(i); });
    const texts = this.nodes.flatMap((node, i): Words[] => { const text = this.own(i) || (node.edit ? node.hint || (this.within(i)[0] ?? '') : ''); return text && node.bounds && !within.has(i) ? [{ row: i, box: node.bounds, text }] : []; });
    const around = rows.map((row) => { const up = new Set(this.path(row)); return beside(this.nodes[row]?.bounds ?? [0, 0, 0, 0], row, texts.filter(({ row: at }) => !up.has(at))); });
    // The line alone names each of them when it says more than an amount, and no words between two of them stand elsewhere.
    const labels = around.map(({ line }) => line.map(({ text }) => text.replace(AMOUNTS, ' ')).join(' ').trim());
    const lined = new Set(around.flatMap(({ line }) => line.map(({ row }) => row)));
    const told = labels.every(Boolean) && new Set(labels).size === labels.length
      && texts.every(({ row }) => lined.has(row) || row < Math.min(...rows) || row > Math.max(...rows));
    twins.forEach((at, k) => {
      const item = this.items[at];
      const { line, near } = around[k]!;
      if (!item) return;
      const say = (words: Words[]): string => words.map(({ text }) => text).join('\u0001');
      item.place = [this.words(rows[k] ?? -1, true).join('\u0001'), say(line), ...(told ? [] : near.map(say))].join('\u0002');
      if (told && !item.about) item.about = clip(line.filter(({ row }) => !this.kinds[row] && this.owner(row) < 0).map(({ text }) => text).join(' '), ABOUT_MAX);
    });
  }

  /** The row itself and all around it, from the inside out. */
  private path(i: number): number[] {
    const path: number[] = [];
    for (let at = i; at >= 0; at = this.nodes[at]?.parent ?? -1) path.push(at);
    return path;
  }

  /** What Enter would press: Android does not say which, so only a search is sure and the buttons beside it are told. A field for a
   *  message is no search, also when it is named as both. */
  private enterOf(i: number, item: EyesItem): unknown {
    const id = this.id(i);
    const message = this.writes(i);
    const search = !message && (SEARCHES.test(item.name) || SEARCHES.test(id));
    const beside = search ? [] : this.buttonsBy(i);
    item.floor = enterFloor({ secret: this.secrets.has(i), message, search, beside });
    if (search) return { name: item.name || id, how: 'search' };
    return beside.filter(({ floor }, at) => floor || at >= beside.length - BESIDE_MAX).map(({ name }) => name);
  }

  /** What can be pressed in the smallest place around a field that holds such a thing. */
  private buttonsBy(i: number): EyesItem[] {
    for (const up of this.path(i).slice(1)) {
      const beside = this.items.filter((_item, at) => { const row = this.rows[at] ?? -1; return this.kinds[row] === 'press' && this.path(row).includes(up); });
      if (beside.length) return beside;
    }
    return [];
  }

  // ---- its lines ----

  private walk(i: number): Piece[] {
    const node = this.nodes[i];
    if (!node) return [];
    const at = this.place.get(i);
    const box = node.bounds ?? [0, 0, 0, 0];
    const children = (this.inside[i] ?? []);
    if (at === undefined) {
      const own = this.own(i);
      const inner = children.flatMap((child) => this.walk(child));
      if (!own) return inner;
      const text = /^Image/.test(node.cls ?? '') && !node.text ? `(picture: ${own})` : node.heading ? `# ${own}` : own;
      const rest = inner.filter((piece) => !(piece.parts.length === 1 && typeof piece.parts[0] === 'string' && own.includes(piece.parts[0])));
      return [{ box: rest.length ? [box[0], box[1], box[2], Math.min(box[3], ...rest.map((piece) => piece.box[1]))] : box, parts: [text] }, ...rest];
    }
    const rest = this.kinds[i] === 'field' ? [] : this.words(i).slice(this.items[at]?.name.startsWith('(') ? 0 : 1);
    const inner = children.flatMap((child) => this.things(child));
    const parts: (string | number)[] = [at, ...rest.flatMap((text) => [' | ', text])];
    const count = inner.reduce((sum, piece) => sum + piece.parts.length, parts.length);
    if (count >= LINE_PARTS) return [{ box, parts }, ...inner];
    return [{ box, parts: [...parts, ...inner.flatMap((piece) => [' ', ...piece.parts])] }];
  }

  /** The things inside a thing; its words stand beside it already. */
  private things(i: number): Piece[] {
    return this.kinds[i] ? this.walk(i) : (this.inside[i] ?? []).flatMap((child) => this.things(child));
  }
}

/** What stands in the fields and boxes, as a stamp: a change between the check and the press is seen, the words stay here. */
const stamp = (items: EyesItem[]): string => createHash('sha256').update(JSON.stringify(items.filter((item) => item.kind).map((item) => [item.kind, item.name, item.about, item.state]))).digest('base64url');

/** The middle of each lies beside the other. */
const level = (a: Box, b: Box): boolean => { const [ma, mb] = [(a[1] + a[3]) / 2, (b[1] + b[3]) / 2]; return ma > b[1] && ma < b[3] && mb > a[1] && mb < a[3]; };

/** The words in the line of a box, and those closest to it: above, below, before and after it. A caption can stand on any side. */
function beside(box: Box, row: number, texts: Words[]): { line: Words[]; near: Words[][] } {
  const line = texts.filter((one) => level(one.box, box));
  const rest = texts.filter((one) => !line.includes(one));
  const middle = (at: Box): number => (at[1] + at[3]) / 2;
  const column = rest.filter((one) => one.box[0] < box[2] && one.box[2] > box[0]);
  const closest = (from: Words[]): Words[] => from.sort((a, b) => Math.abs(middle(a.box) - middle(box)) - Math.abs(middle(b.box) - middle(box))).slice(0, NEAR);
  return {
    line,
    near: [
      closest(column.filter((one) => middle(one.box) < middle(box))), closest(column.filter((one) => middle(one.box) >= middle(box))),
      texts.filter((one) => one.row < row).slice(-NEAR), texts.filter((one) => one.row > row).slice(0, NEAR),
    ],
  };
}

/** What stands beside each other on the screen stands in one line. */
function sideBySide(pieces: Piece[]): (string | number)[][] {
  const lines: Piece[] = [];
  for (const piece of pieces) {
    const last = lines.at(-1);
    const middle = (piece.box[1] + piece.box[3]) / 2;
    const beside = last && middle > last.box[1] && middle < last.box[3] && (last.box[1] + last.box[3]) / 2 > piece.box[1]
      && (last.box[1] + last.box[3]) / 2 < piece.box[3] && piece.box[0] >= last.box[2] - 2 && last.parts.length + piece.parts.length < LINE_PARTS;
    if (!last || !beside) { lines.push({ box: [...piece.box], parts: [...piece.parts] }); continue; }
    const bare = typeof last.parts.at(-1) === 'number' && typeof piece.parts[0] === 'number';
    last.parts.push(bare ? ' ' : ' | ', ...piece.parts);
    last.box = [last.box[0], Math.min(last.box[1], piece.box[1]), piece.box[2], Math.max(last.box[3], piece.box[3])];
  }
  return lines.map((line) => line.parts);
}

/** One reading of the phone as the page's eyes would give it, and the row behind each of its things. */
export function readScreen(screen: MoonScreen): ScreenRead {
  return new Reader(screen).run();
}
