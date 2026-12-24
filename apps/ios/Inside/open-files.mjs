// The device's files as git gets them inside the iPhone app (git.mjs): Node's own calls, each only for a path that really ends in a folder
// open to the shell. A cloned repository can hold a link to anywhere; without this, `git add link/file` would read what lies behind it.
// just-bash keeps the shell's other commands in by itself (ReadWriteFs follows no link).
// Owns: that check. Never: changes what a call does.

import { promises as fs, realpathSync } from 'node:fs';
import path from 'node:path';

/** Where a path really ends; what is not there yet ends in its nearest folder that is, or where a link without a target points. */
const real = async (at) => fs.realpath(at).catch(async (error) => {
  if (error.code !== 'ENOENT' || path.dirname(at) === at) throw error;
  const folder = await real(path.dirname(at)), link = await fs.readlink(at).catch(() => undefined);
  return link === undefined ? path.join(folder, path.basename(at)) : real(path.resolve(folder, link));
});

/** The calls isomorphic-git makes (its docs/fs.md), for the folders `mounts` opens. */
export function openFiles(mounts) {
  const roots = mounts.map(({ dir }) => realpathSync(dir));
  const open = (place, at) => {
    if (!roots.some((root) => place === root || place.startsWith(root + path.sep))) throw Object.assign(new Error(`${at} leads out of the folders open to the shell`), { code: 'EACCES', path: at });
  };
  /** The entry itself, also when it is a link. */
  const entry = async (at) => { open(path.join(await real(path.dirname(at)), path.basename(at)), at); };
  const through = (name) => async (at, ...rest) => { open(await real(at), at); return fs[name](at, ...rest); }; // the call follows a link at the end
  const itself = (name) => async (at, ...rest) => { await entry(at); return fs[name](at, ...rest); };
  return {
    readFile: through('readFile'), writeFile: through('writeFile'), stat: through('stat'), readdir: through('readdir'),
    lstat: itself('lstat'), readlink: itself('readlink'), unlink: itself('unlink'), mkdir: itself('mkdir'), rmdir: itself('rmdir'), rm: itself('rm'),
    symlink: async (target, at) => { await entry(at); return fs.symlink(target, at); },
  };
}
