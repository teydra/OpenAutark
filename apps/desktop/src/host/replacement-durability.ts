// Owns: syncing replacement files first, then directory entries from the leaves up.
// Only visit explicitly changed trees. Never follow links into unrelated data.
import { closeSync, fsyncSync, lstatSync, openSync, readdirSync } from 'node:fs';
import path from 'node:path';

function sync(target: string): void {
  const fd = openSync(target, 'r');
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export function persistChanges(trees: string[], directories: string[] = []): void {
  const parents = new Set(directories.map(dir => path.resolve(dir)));
  function visit(target: string): void {
    const stat = lstatSync(target);
    if (stat.isDirectory()) {
      parents.add(target);
      for (const name of readdirSync(target)) visit(path.join(target, name));
    } else if (stat.isFile()) sync(target);
    else if (!stat.isSymbolicLink()) throw new Error('Unsupported replacement entry');
  }
  for (const tree of trees) {
    const target = path.resolve(tree);
    visit(target);
    parents.add(path.dirname(target));
  }
  for (const dir of [...parents].sort((a, b) => b.length - a.length)) sync(dir);
}
