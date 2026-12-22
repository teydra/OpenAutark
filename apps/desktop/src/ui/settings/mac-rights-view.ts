// The words for the Mac's rights inside the app: Settings' row (MacRightsRow.tsx) and the status line (shell/mac-rights-notice.ts).
// The window that leads the person there has its own page (main/mac-rights/page.ts).
// Owns: those words and when they show. Never: reads signals or opens anything.

import { MAC_RIGHTS, type MacRight, type MacRightsStatus } from '../../shared/model/mac-rights.ts';

/** What a right is for, as agents' work: "Agents can't … yet", "Still off: …". */
const FOR: Record<MacRight, string> = {
  control: 'use the mouse and keyboard',
  screen: 'see the screen',
  files: 'open every file',
};

/** The row: null while nothing is known (another system, or the first answer is on its way). */
export function macRightsRow(status: MacRightsStatus | null): { hint: string; open: boolean } | null {
  if (!status) return null;
  const off = MAC_RIGHTS.filter(right => status.rights[right] !== 'on');
  if (off.length === 0) return { hint: 'All on – macOS doesn’t ask while agents work', open: false };
  if (off.every(right => status.rights[right] === 'restart')) return { hint: 'On after Autark restarts', open: true };
  return { hint: `Agents can’t ${listOf(off.map(right => FOR[right]))} without macOS asking or refusing`, open: true };
}

/** The status line once an agent's work stopped at a right and the person had closed the window before. */
export function macRightsLine(status: MacRightsStatus | null): string | null {
  return status?.needed ? `An agent can’t ${FOR[status.needed]} yet: macOS needs a switch for it` : null;
}

const listOf = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`);
