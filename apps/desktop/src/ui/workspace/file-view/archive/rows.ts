// One folder of an archive as rows: its folders first, then its files, each by name. A zip often names only its files, so a
// folder is there as soon as a file lies under it.
// Owns: that listing. Never: reads a file's bytes.

import type { ZipItem } from '../unzip.ts';

export type ArchiveItem = Pick<ZipItem, 'name' | 'size' | 'folder'>;

export interface Archive {
  items: ReadonlyMap<string, ArchiveItem>;
  read(path: string): Promise<Uint8Array<ArrayBuffer> | undefined>;
  skipped?: number;
}

export const sideFile = (name: string) => /(^|\/)(__MACOSX\/|\.DS_Store$|\._[^/]*$)/.test(name);
const collator = new Intl.Collator(undefined, { numeric: true });

export interface ArchiveRow {
  /** The whole path in the archive; a folder's ends with "/". */
  path: string;
  name: string;
  folder: boolean;
  size: number;
  /** How many files lie in the folder, at any depth. */
  files: number;
}

/** What lies directly in `folder` ('' for the top, else a path ending with "/"). macOS's own side files stay out. */
export function folderRows(items: Iterable<ArchiveItem>, folder: string): ArchiveRow[] {
  const folders = new Map<string, ArchiveRow>();
  const files: ArchiveRow[] = [];
  for (const item of items) {
    if (!item.name.startsWith(folder) || item.name === folder) continue;
    if (sideFile(item.name)) continue;
    const rest = item.name.slice(folder.length);
    const cut = rest.indexOf('/');
    if (cut < 0) { files.push({ path: item.name, name: rest, folder: false, size: item.size, files: 0 }); continue; }
    const path = folder + rest.slice(0, cut + 1);
    let row = folders.get(path);
    if (!row) folders.set(path, (row = { path, name: rest.slice(0, cut), folder: true, size: 0, files: 0 }));
    if (!item.folder) row.files++;
  }
  const byName = (a: ArchiveRow, b: ArchiveRow) => collator.compare(a.name, b.name);
  return [...[...folders.values()].sort(byName), ...files.sort(byName)];
}
