// What the Keyboard shortcuts list holds: the app's own hotkeys from their registry (lib/hotkeys.ts), then the few keys
// handled elsewhere, each from the constant its handler uses and only where it works for this window and person.
// Owns: the list's rows and where each applies. Never: handles a key.

import { FLOAT_KEYS, MOON_KEYS } from '../../shared/api/desktop.ts';
import { WORK_STOP_KEYS } from '../../shared/model/work-stop.ts';
import { comboLabel, listHotkeys } from '../lib/hotkeys.ts';

/** Where the list is read. */
export interface ShortcutsHere {
  mac: boolean;
  /** The desktop window, not a web browser. */
  desktopApp: boolean;
  /** The message field: Enter sends (the preference), else Ctrl/Cmd+Enter. */
  enterSends: boolean;
  /** This PC shows the floating bubble. */
  bubble: boolean;
  moonKeys: boolean;
  /** Keys that work from any app: the desktop window on a session that has global shortcuts (not Wayland). */
  global: boolean;
  /** This window may stop agent work. */
  stopWork: boolean;
  /** The app's own browser tabs are here. */
  browser: boolean;
}

export interface ShortcutGroup { title: string; rows: Array<{ label: string; keys: string }> }

export function shortcutGroups(here: ShortcutsHere): { groups: ShortcutGroup[]; note?: string } {
  const label = (combo: string) => comboLabel(combo, here.mac);
  const app: ShortcutGroup = { title: 'Autark', rows: listHotkeys().map((key) => ({ label: key.label, keys: label(key.combo) })) };
  // lib/text-size.ts zoomKey; a web browser has its own zoom
  if (here.desktopApp) app.rows.push({ label: 'Text bigger, smaller, normal', keys: `${here.mac ? '⌘' : 'Ctrl'} + / − / 0` });
  const message: ShortcutGroup = { title: 'Message field', rows: [
    { label: 'Send', keys: here.enterSends ? 'Enter' : label('mod+Enter') },
    { label: 'New line', keys: here.enterSends ? label('shift+Enter') : 'Enter' },
  ] };
  const global: ShortcutGroup = { title: 'From any app on this computer', rows: [] };
  if (here.global && here.bubble) global.rows.push({ label: 'Open or close the bubble', keys: label(FLOAT_KEYS.replace('CommandOrControl', 'mod').toLowerCase()) });
  if (here.global && here.moonKeys) global.rows.push({ label: 'Open Moonwalk', keys: here.mac ? '⌃⌥M' : MOON_KEYS.replace('Control', 'Ctrl') });
  // Control on macOS too (main/work-stop.ts)
  if (here.global && here.stopWork) global.rows.push({ label: 'Stop all agent work, while agents work', keys: here.mac ? '⌃⌥⇧X' : WORK_STOP_KEYS });
  return {
    groups: [app, message, global].filter((group) => group.rows.length > 0),
    ...(here.browser ? { note: 'Browser tabs use the same keys as Chrome.' } : {}),
  };
}
