// Use the runtime's bounded in-memory ZIP reader; no archive path ever goes to disk here.
// Owns: listing and reading a skill ZIP in memory within its budget. Never: writes an entry to disk or trusts an entry path unchecked.
import { readEntry, zipBudget, zipEntries } from '../files/zip.ts';
import { checkSkillFilePath } from './install-path.ts';

export const ROOT_FILE = 'SKILL.md';
export const MAX_FILES = 32;
export type AddFile = (file: string, dir: boolean, bytes: number, read?: (limit: number) => Promise<Buffer>) => void;

export function zipFiles(data: Buffer, add: AddFile): void {
  const files = [...zipEntries(data, { maxEntries: MAX_FILES, rejectDuplicates: true }).values()].map(entry => {
    const dir = entry.name.endsWith('/');
    const file = dir ? entry.name.slice(0, -1) : entry.name;
    checkSkillFilePath(file);
    const kind = (entry.externalAttributes >>> 16) & 0o170000;
    if (kind && kind !== (dir ? 0o040000 : 0o100000)) throw new Error('Skill archives may not contain links or special files.');
    return { file, dir, entry };
  });
  const root = files.some(item => !item.dir && item.file === ROOT_FILE);
  const candidates = files.filter(item => !item.dir && /^[^/]+\/SKILL\.md$/.test(item.file));
  if (!root && candidates.length !== 1) throw new Error('ZIP needs one SKILL.md at its root or inside one top-level folder.');
  const prefix = root ? '' : candidates[0].file.split('/')[0] + '/';
  for (const { file, dir, entry } of files) {
    if (prefix && !file.startsWith(prefix)) {
      if (!dir) throw new Error('ZIP contains files outside its skill folder.');
      continue;
    }
    add(file.slice(prefix.length), dir, entry.size, async limit => {
      const out = await readEntry(data, entry, zipBudget(limit));
      if (out.length !== entry.size || out.length > limit) throw new Error('Skill archive entry has an invalid size.');
      return out;
    });
  }
}
