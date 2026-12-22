// The status line's line for the Mac's rights (22.12.2026): an agent's work stopped at one the person had left off, so
// Autark's window does not come by itself again (main/mac-rights/rights.ts) – this line says it, with the button that opens it.
// Owns: the state main reports (also read by settings/MacRightsRow.tsx), this notice and its registration (StatusLine.tsx
// registerShellNotices). Never: opens the window without a click.

import { signal } from '@preact/signals';
import type { MacRight, MacRightsStatus } from '../../shared/model/mac-rights.ts';
import { bridge } from '../lib/platform.ts';
import { macRightsLine } from '../settings/mac-rights-view.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice } from './notices.ts';

/** What macOS gives Autark; null elsewhere and until main answered. */
export const macRights = signal<MacRightsStatus | null>(null);
/** The rights whose line the person dismissed; until the next start. */
const dismissed = signal<readonly MacRight[]>([]);

export function macRightsNotice(status: MacRightsStatus | null, away: readonly MacRight[], open: () => unknown, dismiss: (right: MacRight) => void): Notice | null {
  const text = macRightsLine(status), needed = status?.needed;
  if (!text || !needed || away.includes(needed)) return null;
  return { id: 'mac-rights', tone: 'warn', text, priority: NOTICE_PRIORITY.setup, actions: [{ label: 'Turn on', run: open, primary: true }], onDismiss: () => dismiss(needed) };
}

/** Reads and follows the state and registers the line (once per app start); returns the function that removes both. */
export function registerMacRightsNotice(): () => void {
  const source = bridge?.macRights;
  if (!source) return () => {};
  const off = source.onState(next => { macRights.value = next; });
  void source.state().then(first => { macRights.value ??= first; }).catch(() => {}); // a newer push wins over the answer
  const remove = registerNotice(() => macRightsNotice(macRights.value, dismissed.value, () => source.show(), right => { dismissed.value = [...dismissed.value, right]; }));
  return () => { off(); remove(); };
}
