// The files of cloud jobs on this PC. What goes along is copied when the job is given, so what was checked for secrets is what
// is sent, also hours later; the copies go when the job ended. What comes back is a stranger's data: it is written only into
// the job's own folder of the workspace (cloud/<job>/<name>), under a plain name that was fixed before the job ran.
// Owns: those two folders and which names are allowed. Never: opens or runs a file that came back.

import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The files of jobs on this PC. */
export interface JobFiles {
  /** A copy of what goes along, made when the job was given: what was checked is what is sent. */
  kept(job: string, name: string): Promise<Buffer>;
  drop(job: string): Promise<void>;
  /** Writes a result below the job's own folder and answers with its path. */
  save(job: string, name: string, bytes: Buffer): Promise<string>;
}

/** A plain file name that every system takes: no folder, no hidden file, nothing Windows reserves. */
export function plainName(name: string): boolean {
  return name.length <= 120 && /^[^\u0000-\u001f<>:"/\\|?*]+$/.test(name) && !/^[. -]|[. ]$/.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name);
}

/** A plain file, no link, with exactly these bytes. */
async function holds(file: string, bytes: Buffer): Promise<boolean> {
  const facts = await lstat(file);
  return facts.isFile() && facts.size === bytes.length && (await readFile(file)).equals(bytes);
}

export class CloudFiles implements JobFiles {
  private readonly dirs: { data: string; workspace: string };
  /** `data`: Autark's own folder for cloud jobs, `workspace`: where agents find what came back. */
  constructor(dirs: { data: string; workspace: string }) { this.dirs = dirs; }

  async keep(job: string, name: string, bytes: Buffer): Promise<void> { await this.put(path.join(this.dirs.data, 'jobs'), job, name, bytes); }
  kept(job: string, name: string): Promise<Buffer> { return readFile(this.at(path.join(this.dirs.data, 'jobs'), job, name)); }
  async drop(job: string): Promise<void> { await rm(path.dirname(this.at(path.join(this.dirs.data, 'jobs'), job, 'x')), { recursive: true, force: true }); }
  /** The app may have ended between this file and the job's end: then the very same file lies there already, and it is the result. */
  async save(job: string, name: string, bytes: Buffer): Promise<string> {
    const root = path.join(this.dirs.workspace, 'cloud');
    try { return await this.put(root, job, name, bytes); } catch (error) {
      const file = this.at(root, job, name);
      if ((error as NodeJS.ErrnoException).code === 'EEXIST' && await holds(file, bytes)) return file;
      throw error;
    }
  }

  private at(root: string, job: string, name: string): string {
    if (!/^cj_[0-9a-z]{8,40}$/.test(job) || !plainName(name)) throw new Error('not a plain file name');
    return path.join(root, job, name);
  }
  private async put(root: string, job: string, name: string, bytes: Buffer): Promise<string> {
    const file = this.at(root, job, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes, { flag: 'wx' }); // a new file: nothing that lies there, and no link, is written through
    return file;
  }
}
