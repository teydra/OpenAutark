// How much memory a set of processes takes now, asked of the system itself (main cannot see another program's with Electron).
// Owns: that one reading. Never: decides what is too much or ends anything.

import { execFile } from './child-process.ts';

/** tasklist writes "1.234.567 K" in the PC's own way of writing numbers. */
export function tasklistKb(text: string, pids: ReadonlySet<number>): number {
  let sum = 0;
  for (const line of text.split(/\r?\n/)) {
    const cells = line.slice(1, -1).split('","');
    if (cells.length >= 5 && pids.has(Number(cells[1]))) sum += Number(cells[4]!.replace(/\D/g, ''));
  }
  return sum;
}

/** In MB; null: the system did not say. `image`: the program's file name, so that Windows lists no others. */
export function memoryOf(pids: readonly number[], image: string, platform: NodeJS.Platform = process.platform): Promise<number | null> {
  const windows = platform === 'win32';
  const args = windows ? ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${image}`] : ['-o', 'rss=', '-p', pids.join(',')];
  return new Promise((done) => {
    execFile(windows ? 'tasklist' : 'ps', args, { timeout: 10_000 }, (_error, out) => { // ps also ends with 1 when one of them is gone
      const text = String(out ?? '');
      const kb = windows ? tasklistKb(text, new Set(pids)) : text.split('\n').reduce((sum, line) => sum + (Number(line) || 0), 0);
      done(kb ? Math.round(kb / 1024) : null);
    });
  });
}
