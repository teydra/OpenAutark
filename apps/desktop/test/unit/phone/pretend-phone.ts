// A pretend phone for Moonwalk's tests: it answers the step `moon` by the rules the Autark app follows on a real one
// (apps/android MoonScreen.java and UseService.java): the thing named has to be the same and still there, right before the touch.
import type { MoonPhoneStep } from '../../../src/runtime/phone/moon-run.ts';
import { pageOn } from '../../../src/runtime/phone/moon-site.ts';
import { coverAt, touched, type MoonNode, type MoonScreen } from '../../../src/runtime/phone/moon-touch.ts';

export type Row = Partial<MoonNode> & { in?: number };

export const rowsOf = (rows: Row[]): MoonNode[] =>
  rows.map(({ in: parent = -1, ...row }, index) => ({ index, depth: 0, parent, bounds: [0, 0, 1000, 2000], ...row }));

const within = (nodes: MoonNode[], row: number): Set<number> => {
  const inside = new Set([row]);
  nodes.forEach((node, i) => { if (inside.has(node.parent)) inside.add(i); });
  return inside;
};

/** A row with everything inside it, as the app compares it, and in short the words closest to it. */
function mark(nodes: MoonNode[], row: number, placed = true): string {
  const inside = within(nodes, row);
  const said = nodes.flatMap(({ text, desc, hint }, i) => (inside.has(i) || !(text ?? desc ?? hint) ? [] : [{ i, words: text ?? desc ?? hint }]));
  return JSON.stringify([[...inside].map((i) => {
    const { cls, id, text, desc, checked, enabled, bounds } = nodes[i]!;
    return [cls, id, text, desc, checked, enabled, placed && bounds];
  }), said.filter(({ i }) => i < row).slice(-2).map(({ words }) => words), said.find(({ i }) => i > row)?.words]);
}

export class PretendPhone {
  now: MoonScreen;
  /** Every step that reached the phone, a plain reading as "read" or "still". */
  readonly asked: string[] = [];
  /** What was really done: "tap Send", "text To=anna". */
  readonly did: string[] = [];
  /** What a touch at a row changes. */
  onAct: (act: string, node: MoonNode | undefined, step: MoonPhoneStep) => void = () => {};
  /** Something happens on the phone between the reading and the step. */
  before: (() => void) | null = null;
  /** With these words the phone refuses its next steps, one after the other. */
  readonly refuse: string[] = [];
  late = false;
  /** What a login put into the password field. */
  filled = '';
  /** An Autark app from before saved logins refuses every password field. */
  old = false;
  private last: MoonScreen | null = null;
  private count = 0;

  constructor(rows: Row[], more: Partial<MoonScreen> = {}) {
    this.now = { nodes: rowsOf(rows), pkg: 'com.mail', title: 'Inbox', window: 7, width: 1000, height: 2000, ...more };
  }

  show(rows: Row[], more: Partial<MoonScreen> = {}): void { this.now = { ...this.now, ...more, nodes: rowsOf(rows) }; }

  readonly step = async (step: MoonPhoneStep): Promise<unknown> => {
    const { act } = step;
    this.asked.push(act ?? (step.still ? 'still' : 'read'));
    const old = this.last;
    if (!act) {
      const screen = this.read();
      return { changed: !!old && JSON.stringify(old.nodes) !== JSON.stringify(screen.nodes), screen };
    }
    if (act === 'open') return { done: true, changed: true, screen: this.read() };
    this.before?.();
    this.before = null;
    const word = this.refuse.shift();
    const why = word ? { why: word } : this.whyNot(step, old);
    if (why) return { done: false, ...why, screen: this.read() };
    const node = step.row === undefined ? undefined : this.now.nodes[step.row];
    this.did.push([act, node && (node.text ?? node.desc ?? node.hint ?? node.cls), step.up && 'up'].filter(Boolean).join(' ') + (act === 'text' ? `=${step.mode} ${step.text ?? ''}` : ''));
    if (act === 'text' && node?.password) {
      this.filled = step.text ?? '';
      this.now = { ...this.now, nodes: this.now.nodes.map((at) => ({ ...at, focused: at === node, ...(at === node ? { text: '•'.repeat(this.filled.length) } : {}) })) };
    } else if (act === 'text' && node) {
      const text = step.mode === 'set' ? step.text : step.mode === 'add' ? (node.text ?? '') + (step.text ?? '') : (node.text ?? '').replace(step.old ?? '', step.text ?? '');
      this.now = { ...this.now, nodes: this.now.nodes.map((at) => ({ ...at, focused: at === node, ...(at === node ? { text } : {}) })) };
    }
    this.onAct(act, node, step);
    if (this.late) return { done: true, late: true };
    const screen = this.read();
    return { done: true, changed: !!old && JSON.stringify([old.nodes, old.window]) !== JSON.stringify([screen.nodes, screen.window]), screen };
  };

  private read(): MoonScreen {
    this.count += 1;
    this.last = { ...structuredClone(this.now), id: this.count };
    return structuredClone(this.last);
  }

  private whyNot(step: MoonPhoneStep, old: MoonScreen | null): { why: string; over?: string } | null {
    const { now } = this;
    if (now.locked) return { why: 'locked' };
    if (!old || old.id !== step.seen || old.pkg !== now.pkg || old.window !== now.window) return { why: 'changed' };
    if (step.act === 'back') return null;
    if (step.act === 'text' && now.nodes[step.row ?? -1]?.password && (this.old || !step.secret || step.mode !== 'set')) return { why: 'text' };
    if (step.bar !== undefined && (now.nodes[step.bar]?.text !== old.nodes[step.bar]?.text || pageOn(now.nodes) === undefined || pageOn(now.nodes) !== pageOn(old.nodes))) return { why: 'changed' };
    const same = (row: number, x?: number, y?: number): { why: string; over?: string } | null => {
      if (x !== undefined && y !== undefined) {
        const over = coverAt(now, x, y, row);
        if (over) return { why: 'over', over };
        if (touched(now.nodes, x, y) !== row) return moved(row);
      }
      return now.nodes[row] && mark(now.nodes, row) === mark(old.nodes, row) ? null : moved(row);
    };
    // Only on a page that slid is it "gone"; where a thing came, went or changed places, or has a twin, it has to be decided anew.
    const moved = (row: number): { why: string } => {
      const twins = old.nodes[row] ? old.nodes.filter((_node, i) => mark(old.nodes, i, false) === mark(old.nodes, row, false)).length : 0;
      const states = (nodes: MoonNode[]): string => JSON.stringify(nodes.map(({ cls, id, text, desc, hint, checked, enabled }) => [cls, id, text, desc, hint, checked, enabled]));
      return { why: twins === 1 && states(old.nodes) === states(now.nodes) ? 'gone' : 'changed' };
    };
    if (step.act === 'scroll') return now.nodes[step.row ?? -1] ? null : { why: 'gone' };
    return same(step.row ?? -1, step.x, step.y) ?? (step.toRow === undefined ? null : same(step.toRow, step.toX, step.toY));
  }
}
