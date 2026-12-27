// What the files of a version can access, read out of the very bytes that would be installed, with the code that also shows an
// installed plugin (folder.ts). The store's list says the same about it; files that ask for more than the list says are refused.
// Owns: this reading and that comparison. Never: words the access (shared/model/plugin-access.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import type { PluginParts } from '../../../shared/model/plugin-access.ts';
import { PluginFiles } from '../files.ts';
import { dashboardOf, NO_MANIFEST, parseManifest } from '../folder.ts';
import type { StoreFile } from './files-list.ts';

const PARTS = ['dashboard', 'program', 'internet'] as const;

/** Windows and macOS take `Plugin.JS` for the program too, so its case is no way around the question. */
export const hasProgram = (files: ReadonlyArray<Pick<StoreFile, 'path'>>): boolean => files.some((file) => /^plugin\.(?:ts|js)$/i.test(file.path));

export function accessIn(folder: string, files: ReadonlyArray<Pick<StoreFile, 'path'>>): PluginParts {
  const inside = new PluginFiles(folder);
  const read = inside.bytes('plugin.json');
  const parsed = 'bytes' in read ? parseManifest(read.bytes.toString('utf8').replace(/^\ufeff/, '')) : undefined;
  const manifest = parsed && 'value' in parsed ? parsed.value : NO_MANIFEST;
  return { dashboard: !('problem' in dashboardOf(manifest, inside)), program: hasProgram(files), internet: manifest.internet };
}

/** What `now` has and `before` had not. */
export const grown = (now: PluginParts, before: PluginParts): Array<(typeof PARTS)[number]> => PARTS.filter((part) => now[part] && !before[part]);

export function checkAccess(read: PluginParts, listed: PluginParts): void {
  if (!grown(read, listed).length) return;
  throw new WorkforceError('conflict', 'The files of this plugin can access more than the store says about it, so nothing was installed.');
}
