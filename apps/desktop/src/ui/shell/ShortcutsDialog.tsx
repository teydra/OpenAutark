// Keyboard shortcuts: a read-only list, opened from the command palette. Escape closes it and the keyboard goes back to
// where it was (the native dialog's own focus return).
// Owns: the dialog and reading where it is shown. Never: remaps or handles a key (shortcuts-model.ts holds the rows).

import { Dialog } from '../lib/ui.tsx';
import { canSendFeedback } from '../feedback/direct.ts';
import { bridge, os, platform } from '../lib/platform.ts';
import { can } from '../lib/session.ts';
import { shortcutsOpen } from '../lib/shell-state.ts';
import { isMobile, preferences } from '../lib/store.ts';
import { desktopBubble } from './DesktopBubbleHandle.tsx';
import { shortcutGroups } from './shortcuts-model.ts';

function ShortcutList() {
  const desktopApp = platform === 'desktop';
  const { groups, note } = shortcutGroups({
    mac: os === 'mac',
    desktopApp,
    enterSends: preferences.value.enterSends && !isMobile.value, // as chat/Composer.tsx reads it
    feedback: Boolean(bridge?.onFeedbackKey) && canSendFeedback(),
    bubble: desktopBubble.value.available,
    global: desktopApp && !desktopBubble.value.wayland,
    stopWork: can('work.stop'),
    browser: Boolean(bridge?.workspaceBrowser),
  });
  return (
    <div class="shortcuts">
      {groups.map((group) => (
        <section key={group.title}>
          <h3 class="menu-title">{group.title}</h3>
          <dl>
            {group.rows.map((row) => (
              <div key={row.label} class="shortcut-row">
                <dt>{row.label}</dt>
                <dd><kbd>{row.keys}</kbd></dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      {note && <p class="shortcuts-note">{note}</p>}
    </div>
  );
}

export function ShortcutsDialog() {
  const open = shortcutsOpen.value;
  return (
    <Dialog open={open} onClose={() => { shortcutsOpen.value = false; }} title="Keyboard shortcuts" width={440}>
      {open && <ShortcutList />}
    </Dialog>
  );
}
