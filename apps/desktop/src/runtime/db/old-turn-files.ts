// Older versions wrote last-prompt.md and last-run.md into every agent's folder; the Context view replaced them and nothing
// reads them. db/upgrade.ts removes the copies on startup, regardless of schema upgrades. No marker: removed files
// stay absent and a start after a temporary filesystem error can try again.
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
    try { step(); } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') failed.push(code ?? 'unknown');
    }
  };
  attempt(() => {
    if (!lstatSync(dataDir).isDirectory()) return;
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
