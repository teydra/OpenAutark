// A plugin's folder coming in and going out. In: a copy of a folder somewhere on this PC, looked through first (is it a
// plugin at all, how large) and then copied beside its place under a name no list shows, so nobody ever sees half of it;
// node_modules, .git and links stay behind. Out: into this PC's Recycle Bin, or, on a computer without one (a runtime without
// the desktop app), to plugins/.removed, which no list shows; never for good.
// Owns: these two ways and their limits. Never: decides who may call them (rpc/handlers/plugins.ts), or touches the
// folder it copies from.

import { randomBytes } from 'node:crypto';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { copyFile, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { WorkforceError } from '../../shared/errors.ts';
import { ROOT_PLUGINS } from '../root/layout.ts';
import { within } from './files.ts';
import { passedOver } from './folder.ts';

export const ADD_LIMITS = { files: 5000, bytes: 100 * 1024 * 1024 };

const bad = (message: string): WorkforceError => new WorkforceError('bad_request', message);

/** Copies the folder `from` into <data>/plugins; the name it has there. */
export async function addFolder(from: string, dataDir: string, limits = ADD_LIMITS): Promise<string> {
  if (!path.isAbsolute(from)) throw bad('Choose a folder on this PC.');
  let source: string;
  try {
    source = realpathSync(from);
    if (!lstatSync(source).isDirectory()) throw bad('Choose a folder, not a file.');
  } catch (error) {
    if (error instanceof WorkforceError) throw error;
    throw new WorkforceError('not_found', 'This folder cannot be found or read.');
  }
  const plugins = path.join(dataDir, ROOT_PLUGINS);
  await mkdir(plugins, { recursive: true });
  const data = realpathSync(dataDir);
  if (within(source, data)) throw bad("This folder holds Autark's own data. Choose the plugin's folder.");
  if (within(realpathSync(plugins), source)) throw bad('This folder is one of your plugins already.');
  const names = await readdir(source);
  if (!names.some((name) => /^(plugin\.(json|ts|js)|dashboard\.html|index\.html)$/i.test(name))) {
    throw bad('There is no plugin in this folder: it needs a file named index.html, dashboard.html, plugin.json, plugin.ts or plugin.js.');
  }
  const { files, folders } = await contents(source, limits);
  const coming = path.join(plugins, `.adding-${randomBytes(6).toString('hex')}`);
  try {
    await mkdir(coming);
    for (const folder of folders) await mkdir(path.join(coming, folder));
    for (const file of files) await copyFile(path.join(source, file), path.join(coming, file), constants.COPYFILE_EXCL);
    return await settle(coming, plugins, plainName(path.basename(source)));
  } catch (error) {
    await rm(coming, { recursive: true, force: true }).catch(() => undefined); // only what was copied just now; no links in it
    throw error;
  }
}

/** Its files and folders as paths below `source`, each folder before what is in it. */
async function contents(source: string, limits: typeof ADD_LIMITS): Promise<{ files: string[]; folders: string[] }> {
  const files: string[] = [];
  const folders: string[] = [];
  let bytes = 0;
  const open = [''];
  for (let folder = open.shift(); folder !== undefined; folder = open.shift()) {
    for (const entry of await readdir(path.join(source, folder), { withFileTypes: true })) {
      if (passedOver(entry.name) || entry.isSymbolicLink()) continue;
      const name = path.join(folder, entry.name);
      if (entry.isDirectory()) { folders.push(name); open.push(name); } else if (entry.isFile()) {
        files.push(name);
        bytes += (await stat(path.join(source, name))).size;
      }
      if (files.length + folders.length > limits.files) throw bad(`This folder holds more than ${limits.files} files. Choose only the plugin's folder.`);
      if (bytes > limits.bytes) throw bad(`This folder is larger than ${Math.round(limits.bytes / 1024 / 1024)} MB. Choose only the plugin's folder.`);
    }
  }
  return { files, folders };
}

function plainName(name: string): string {
  const plain = name.replace(/^\.+/, '').replace(/[. ]+$/, '');
  return plain === '' || passedOver(plain) ? 'plugin' : plain;
}

/** Gives the finished copy its name; a taken one gets a number. */
export async function settle(coming: string, plugins: string, name: string): Promise<string> {
  return whenFree(async () => {
    const taken = new Set((await readdir(plugins)).map((item) => item.toLowerCase()));
    let id = name;
    for (let number = 2; taken.has(id.toLowerCase()); number++) id = `${name}-${number}`;
    await rename(coming, path.join(plugins, id));
    return id;
  });
}

/** Moves a folder, once whatever holds it for a moment has let go of it. */
export const moveFolder = (from: string, to: string): Promise<void> => whenFree(() => rename(from, to));

/** Windows holds a folder for a moment while a virus check reads the new files. */
async function whenFree<T>(move: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++) {
    try { return await move(); } catch (error) {
      if (tries >= 5 || !['EPERM', 'EACCES', 'EBUSY', 'EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * (tries + 1)));
    }
  }
}

/** Takes a listed plugin's folder away: into the Recycle Bin, without one to `removed`, which is <plugins>/.removed. */
export async function binFolder(folder: string, trash: ((path: string) => Promise<void>) | undefined, removed = path.join(path.dirname(folder), '.removed')): Promise<void> {
  if (!trash) {
    try {
      await mkdir(removed, { recursive: true });
      await settle(folder, removed, path.basename(folder));
      return;
    } catch {
      throw new WorkforceError('unavailable', `The plugin could not go to ${removed}. Close programs that use its folder and try again.`);
    }
  }
  const bin = process.platform === 'win32' ? 'Recycle Bin' : 'Trash';
  // Windows' own delete drops a dot or a blank at the end of a name and would take another folder.
  if (process.platform === 'win32' && /[. ]$/.test(folder)) throw bad(`Windows cannot delete a folder with this name. Rename it first: ${folder}`);
  try { await trash(folder); } catch {
    throw new WorkforceError('unavailable', `The plugin could not go to the ${bin}. Close programs that use its folder and try again.`);
  }
  if (lstatSync(folder, { throwIfNoEntry: false })) throw new WorkforceError('unavailable', `The plugin is still there: the ${bin} did not take its folder. Close programs that use it and try again.`);
}
