// Older versions wrote last-prompt.md and last-run.md into every agent's folder; the Context view replaced them and nothing
// reads them. db/upgrade.ts takes the copies left behind away after it updated older data – no mark of its own: a later
// update finds nothing to do.
// Owns: those two names directly in <data>/agents/<id>/. Never: removes anything else, looks into a subfolder, follows a
// link (a symlink or junction, at any level), or stops the start.

import { lstatSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { coreRoot, isCoreFolderName } from '../agent-core/layout.ts';
import type { Logger } from '../contracts.ts';

const LEFT = ['last-prompt.md', 'last-run.md'];

export function removeOldTurnFiles(dataDir: string, log?: Logger): void {
  const failed: string[] = [];
  const attempt = (step: () => void): void => {
    try { step(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failed.push(String(error)); }
  };
  attempt(() => {
    const root = coreRoot(dataDir);
    if (!lstatSync(root).isDirectory()) return;
    for (const name of readdirSync(root)) {
      const folder = path.join(root, name);
      attempt(() => {
        if (!isCoreFolderName(name) || !lstatSync(folder).isDirectory()) return;
        for (const file of LEFT) attempt(() => { const at = path.join(folder, file); if (lstatSync(at).isFile()) unlinkSync(at); });
      });
    }
  });
  if (failed.length) log?.warn('old last-turn files not all removed', { failed });
}
