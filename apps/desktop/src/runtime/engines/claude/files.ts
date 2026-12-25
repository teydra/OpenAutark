// The Claude Code engine's file operations (on this PC's disk; tests give in-memory ones) and where Claude Code keeps a
// session's transcript: <home>/projects/<folder>/<id>.jsonl, found by listing folder names.
// Owns: the file operations and finding a transcript. Never: reads a file of a home to find a transcript (folder names and file sizes only).

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';

export interface FileOps {
  writeFile(file: string, data: string): Promise<void>;
  readFile(file: string): Promise<Uint8Array>;
  mkdir(dir: string): Promise<void>;
  rm(file: string): Promise<void>;
  /** Names of the files of `dir`, the oldest first (none when it is missing). */
  files(dir: string): Promise<string[]>;
  /** Deletes `dir` with everything in it. */
  rmDir(dir: string): Promise<void>;
  /** Size in bytes, undefined when the file is missing. */
  size(file: string, mode?: 'sweep'): Promise<number | undefined>;
  /** When the file was last written (epoch ms), undefined when it is missing. */
  changedAt(file: string, mode?: 'sweep'): Promise<number | undefined>;
  /** Names of the sub-folders of `dir` (none when it is missing). */
  folders(dir: string, mode?: 'sweep'): Promise<string[]>;
}

/** Resume and fork just need a readable file. Only a sweep would forget the mark, so only ENOENT counts as absent there. */
function onReadError<T>(mode: 'sweep' | undefined, fallback: T) {
  return (error: NodeJS.ErrnoException): T => {
    if (mode === 'sweep' && error.code !== 'ENOENT') throw error;
    return fallback;
  };
}

/** FileOps on this PC's disk (a written file and a made folder readable by their owner only). */
export const nodeFiles: FileOps = {
  writeFile: (file, data) => fsp.writeFile(file, data, { mode: 0o600 }),
  readFile: (file) => fsp.readFile(file),
  mkdir: async (dir) => { await fsp.mkdir(dir, { recursive: true, mode: 0o700 }); },
  rm: (file) => fsp.rm(file, { force: true }),
  files: async (dir) => {
    const names = await fsp.readdir(dir).catch(() => [] as string[]);
    const stats = await Promise.all(names.map((name) => fsp.stat(path.join(dir, name)).then((stat) => ({ name, file: stat.isFile(), at: stat.mtimeMs }), () => undefined)));
    return stats.filter((stat) => stat !== undefined).filter((stat) => stat.file).sort((a, b) => a.at - b.at).map((stat) => stat.name);
  },
  rmDir: (dir) => fsp.rm(dir, { recursive: true, force: true }),
  size: (file, mode) => fsp.stat(file).then((stat) => (stat.isFile() ? stat.size : undefined), onReadError(mode, undefined)),
  changedAt: (file, mode) => fsp.stat(file).then((stat) => stat.mtimeMs, onReadError(mode, undefined)),
  folders: async (dir, mode) => {
    try {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
    } catch (error) {
      if (mode !== 'sweep') return [];
      // A disconnected projects link can give ENOENT even though the transcripts still exist.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && await fsp.lstat(dir).then(() => false, (err) => err.code === 'ENOENT')
        && await fsp.stat(path.dirname(dir)).then((stat) => stat.isDirectory(), () => false)) return [];
      throw error;
    }
  },
};

/**
 * The transcript of session `id` in `home`; undefined when there is none – also for a ref that is no session id (a path or
 * `project:` ref an earlier version's rebuild bound): such a session does not resume, the next turn starts fresh.
 */
export async function findTranscript(files: Pick<FileOps, 'folders' | 'size'>, home: string, id: string, mode?: 'sweep'): Promise<string | undefined> {
  if (/[\\/:]/.test(id)) return undefined;
  const projects = path.join(home, 'projects');
  for (const folder of await files.folders(projects, mode)) {
    const file = path.join(projects, folder, `${id}.jsonl`);
    if ((await files.size(file, mode)) !== undefined) return file;
  }
  return undefined;
}
