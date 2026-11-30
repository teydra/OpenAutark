// <data>/theme.css – the app's look as one plain file. The person or any agent edits it with a normal file write;
// the RootWatcher hands the change here and every window gets the new text at once ('theme.updated'; the desktop
// window and phones put it in a <style> after the app's own styles, ui/main.tsx). Going back = editing or deleting
// the file. On the first start after the versioned overlay went, <data>/custom/theme.css moves here once.
// Owns: reading the file (bounded, with its last good state – root/open-file.ts), the event and that one move. Never:
// checks, rewrites or versions the CSS.

import { existsSync, renameSync } from 'node:fs';
import path from 'node:path';
import type { Bus } from '../bus.ts';
import type { Logger } from '../contracts.ts';
import { ROOT_THEME } from './layout.ts';
import { OpenFile } from './open-file.ts';
import type { RootWatcher } from './watcher.ts';

/** A larger theme.css is not applied (logged). */
export const THEME_MAX_BYTES = 512 * 1024;

/** The one open file of each data folder's theme.css (root/open-file.ts). */
const files = new Map<string, OpenFile<string>>();

/**
 * The CSS of <data>/theme.css ('' when there is none). Einfach-Runde 2 point 10: a file that cannot be used (too large, not
 * text) keeps the last good CSS in use and is named in STATUS.md until it is fixed.
 */
export function readTheme(dataDir: string, log?: Logger): string {
  let file = files.get(dataDir);
  if (!file) {
    file = new OpenFile({ file: path.join(dataDir, ROOT_THEME), label: ROOT_THEME, limits: { maxBytes: THEME_MAX_BYTES }, empty: '', parse: (text) => ({ value: text }), ...(log ? { log } : {}) });
    files.set(dataDir, file);
  }
  return file.read().value;
}

export interface ThemeDeps {
  dataDir: string;
  root: Pick<RootWatcher, 'register'>;
  bus: Pick<Bus, 'emit'>;
  log?: Logger;
}

/** Makes theme.css a watched entry: every change (also its removal) emits 'theme.updated'. Returns the stop function. */
export function watchTheme(deps: ThemeDeps): () => void {
  moveOldTheme(deps.dataDir, deps.log);
  return deps.root.register(ROOT_THEME, () => deps.bus.emit('theme.updated', { css: readTheme(deps.dataDir, deps.log) }));
}

/** <data>/custom/theme.css of the old overlay becomes <data>/theme.css (only while there is none). */
function moveOldTheme(dataDir: string, log?: Logger): void {
  const old = path.join(dataDir, 'custom', 'theme.css');
  const file = path.join(dataDir, ROOT_THEME);
  if (!existsSync(old) || existsSync(file)) return;
  try { renameSync(old, file); } catch (error) { log?.warn('old theme.css not moved', { error: String(error) }); }
}
