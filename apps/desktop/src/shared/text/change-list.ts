// The change list both browser drivers answer with (the agent's own browser, runtime/browser/service.ts, and the person's
// side tabs, main/side-driver/driver.ts): after a step or a wait the agent reads what changed against its last look at
// that tab – lines added and removed, a new dialog, the new address or title – instead of the whole snapshot again.
// The whole snapshot comes (`full`; the caller appends it after `text`) when there is no earlier look, the document
// changed (another doc count, or without one another address apart from its #hash), most lines changed, only their
// order changed, or a change lies past the clip of a line. Lines are compared as a multiset of trimmed lines.
// Owns: the comparison and its text. Never: reads pages.

/** Share of changed lines from which the whole snapshot is sent instead. */
export const MOST = 0.6;
const MAX_ADDED = 60;
const MAX_REMOVED = 25;
const LINE_MAX = 240;
const DIALOG = /^(alertdialog|dialog)\b/;

/** One look at a tab: its snapshot lines, address, title and – where the driver counts them – its document. */
export interface Look { lines: readonly string[]; url: string; title?: string; doc?: number }
export interface ChangeList { text: string; full: boolean; added: number; removed: number }

const clean = (line: string) => line.trim().replace(/^- /, '');
const clip = (line: string) => (line.length > LINE_MAX ? `${line.slice(0, LINE_MAX - 1)}…` : line);
const noHash = (url: string) => url.replace(/#.*$/s, '');

/** Multiset difference of trimmed lines. */
export function lineDiff(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  const minus = (a: readonly string[], b: readonly string[]) => {
    const left = new Map<string, number>();
    for (const line of b) left.set(line, (left.get(line) ?? 0) + 1);
    return a.filter((line) => { const n = left.get(line) ?? 0; if (n > 0) left.set(line, n - 1); return n === 0; });
  };
  return { added: minus(after, before), removed: minus(before, after) };
}

/** `show` turns an address into what the agent may read (secret values hidden). */
export function changeList(before: Look | undefined, after: Look, show: (url: string) => string = (url) => url): ChangeList {
  const now = after.lines.map(clean).filter(Boolean);
  const whole = (why = ''): ChangeList => ({ text: why, full: true, added: now.length, removed: 0 });
  if (!before) return whole();
  const sameDoc = before.doc !== undefined && after.doc !== undefined ? before.doc === after.doc : noHash(before.url) === noHash(after.url);
  if (!sameDoc) return whole(before.url !== after.url ? `New page (was ${show(before.url)}):` : '');
  const was = before.lines.map(clean).filter(Boolean);
  const { added, removed } = lineDiff(was, now);
  if ((added.length + removed.length) / 2 / Math.max(was.length, now.length, 1) >= MOST && added.length + removed.length > 6) return whole('Most of the page changed:');
  // The same lines in another order (a sorted list) are no change to a multiset, but the agent must see the order.
  if (!added.length && !removed.length && was.join('\n') !== now.join('\n')) return whole('The order of the lines changed:');
  // Lines that differ only past the clip would read as the same line twice: send the new content whole.
  const shown = new Set(removed.map(clip));
  if (added.some((line) => line.length > LINE_MAX && shown.has(clip(line)))) return whole('Changed lines are too long to compare here:');
  const lines: string[] = [];
  if (before.title !== undefined && after.title !== undefined && before.title !== after.title) lines.push(`Title now "${after.title}".`);
  if (before.url !== after.url) lines.push(`Address now ${show(after.url)}.`);
  for (const dialog of added.filter((line) => DIALOG.test(line)).slice(0, 3)) lines.push(`New dialog: ${clip(dialog)}`);
  if (!added.length && !removed.length) lines.push('No change in the page since my last snapshot of this tab.');
  else {
    lines.push(`Changes since my last snapshot of this tab (+${added.length} −${removed.length} lines; browser.snapshot shows all):`);
    for (const line of added.slice(0, MAX_ADDED)) lines.push(`+ ${clip(line)}`);
    if (added.length > MAX_ADDED) lines.push(`+ … ${added.length - MAX_ADDED} more`);
    for (const line of removed.slice(0, MAX_REMOVED)) lines.push(`− ${clip(line)}`);
    if (removed.length > MAX_REMOVED) lines.push(`− … ${removed.length - MAX_REMOVED} more`);
  }
  return { text: lines.join('\n'), full: false, added: added.length, removed: removed.length };
}
