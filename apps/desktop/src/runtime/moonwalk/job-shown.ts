// Moonwalk's end of a job: does the page show what the model calls done?
// Owns: where the shown words stand, which press no page confirms, and why a press and its answer in one breath are not
// believed yet. Never: ends a job.

import { isTrouble } from './guard.ts';
import { isClear, isOpen } from './job-again.ts';
import type { Pressed } from './job-again.ts';
import { inside } from './job-press.ts';
import type { Read } from './job-press.ts';
import { quiet } from './job-text.ts';
import type { MoonPage } from './types.ts';
import { bare, changes } from './words.ts';

/** A page the job saw. `text`: its words only, to find a piece in it. */
export interface Seen { url: string; text: string; lines: string[] }

const pieces = (shown = ''): string[] => shown.split(/\]\s*\[|\n| [|/] /).map(bare).filter(Boolean);

/** The newest page these words stand on, whole or in pieces. */
export function place(seen: readonly Seen[], shown: string | undefined): Seen | null {
  const want = bare(shown ?? '');
  if (!shown || !want) return null;
  const all = pieces(shown);
  return seen.findLast((s) => s.text.includes(want)) ?? seen.findLast((s) => all.every((p) => s.text.includes(p))) ?? null;
}

/** Do these words stand on a page that came after the press, on a line that is new since and says that it worked? */
function proves(p: Pressed, seen: readonly Seen[], shown: string | undefined): boolean {
  const want = bare(shown ?? '');
  const parts = pieces(shown).filter((x) => x.length > 2);
  return seen.slice(p.since).some((page) => {
    if (!place([page], shown)) return false;
    const was = seen.slice(0, p.since).findLast((s) => s.url === page.url)?.lines ?? [];
    const old = new Set([...p.before, ...was].map(bare));
    const whole = page.lines.filter((l) => bare(l).includes(want));
    const lines = whole.length ? whole : page.lines.filter((l) => bare(l).length > 2 && (want.includes(bare(l)) || parts.some((x) => bare(l).includes(x))));
    return lines.some((l) => !old.has(bare(l)) && isClear(l));
  });
}

/** The first final press that no page since shows to have worked. One the page refused is made good by a later one. */
export function unproven(pressed: readonly Pressed[], seen: readonly Seen[], shown: string | undefined): Pressed | undefined {
  return pressed.find((p, i) => (p.refused ? !pressed.slice(i + 1).some((q) => q.row === p.row || !q.row || !p.row) : isOpen(p))
    && !proves(p, seen, shown));
}

export interface AfterPress {
  page: MoonPage;
  /** The page the model decided on, and the page now with its new lines. */
  before: Read;
  now: Read;
  fresh: readonly string[];
  changed: boolean;
  /** The last command pressed something, it did not only write. */
  dirty: boolean;
  /** The last command was Enter in a field. */
  entered: boolean;
  shown: string | undefined;
  /** Whether those words stand on a page. */
  stands: boolean;
  /** Trouble the page told earlier and still shows. */
  woes: ReadonlySet<string>;
}

/** The last press and the answer came together: why the page does not show yet that it took it, else null. */
export function notYet({ page, before, now, fresh, changed, dirty, entered, shown, stands, woes }: AfterPress): string | null {
  if (page.ask) return 'the page asks something first';
  if (page.pending) return 'the page is still working on it';
  if (inside(now) && !inside(before)) return 'a window opened';
  if (now.login && !before.login) return 'the site asks for a login now, so it may not have taken it';
  const bad = [...fresh.filter(isTrouble), ...now.lines.filter((l) => woes.has(l))];
  if (bad.length) return `the page says "${bad[0].slice(0, 120)}"`;
  const same = before.head === now.head && (dirty ? changes(quiet(before), quiet(now)) : changes(before, now)) === null;
  if (!changed || same) return 'nothing changed on the page, it does not show yet that this is done';
  if (shown && !stands) return 'the words you give do not stand on the page';
  return entered && !shown ? 'read first what Enter brought' : null;
}
