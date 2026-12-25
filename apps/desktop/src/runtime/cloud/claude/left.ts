// 2.1.272 (25.12.2026, owner: the three gigabytes cleared by hand on one PC have to go on every customer's PC with the next
// update): a look at a cloud machine that was cut off leaves its copy of the session under the plan's sessions, 38 MB each
// (cli.ts readText). The next look at a machine of that plan deletes them – on a PC whose cloud machines are gone, or whose
// plan was removed, none ever comes. So they also go by themselves: twice soon after each start and then once a day.
// The logins are shared by the companies of this PC, and each company's calls run in a folder of its own, so one company
// clears the copies of all of them: also of one that does not run any more or was removed from this PC.
// Owns: when this happens, in which homes and for which folders. Never: decides which session goes (stale.ts deleteLeft: only
// those of the folders named here, only by a session id, only older than any look), starts a program or asks a machine.

import path from 'node:path';
import type { AppInfo } from '../../../shared/api/host-bridge.ts';
import type { Logger } from '../../contracts.ts';
import { nodeFiles } from '../../engines/claude/files.ts';
import { real } from '../../engines/claude/stale.ts';
import type { CloudClock } from '../machines.ts';
import { clearLeft } from './cli.ts';

/** First when the start is through and somebody who opens Autark for a moment only is still there. Then for a look that this
 *  very restart cut off, too young at first (cli.ts LEFT_MS), and before a company may rest (shared/model/company-rest.ts). */
const SOON_MS = [2 * 60_000, 20 * 60_000];
/** On a PC that runs for weeks. */
const AGAIN_MS = 24 * 60 * 60_000;
/** The project folder of another company's cloud calls (cloudCwd of <companies.dir>/company-3). */
const OTHERS = /-(company-\d+)-cloud-cwd$/i;

/** The empty folder a company's cloud calls run in, by its data folder. */
export const cloudCwd = (data: string): string => path.join(data, 'cloud', 'cwd');

export interface LeftCopiesDeps {
  clock: Pick<CloudClock, 'sleep'>;
  /** This company's data folder, and where the companies of this PC lie (none in a test profile). */
  data: string;
  companies?: AppInfo['companies'];
  /** The Claude Code homes on this PC, as they are now. */
  homes(): string[];
  log: Pick<Logger, 'info' | 'warn'>;
}

/** Starts it; the result ends it. */
export function clearLeftCopies(deps: LeftCopiesDeps): () => void {
  const end = new AbortController();
  void run(deps, end.signal);
  return () => end.abort();
}

async function run(deps: LeftCopiesDeps, signal: AbortSignal): Promise<void> {
  for (let pass = 0; ; pass += 1) {
    try { await deps.clock.sleep(SOON_MS[pass] ?? AGAIN_MS, signal); } catch { return; }
    try {
      let gone = 0, held = 0;
      for (const home of new Set(deps.homes())) {
        for (const data of await dataFolders(deps, home)) {
          if (signal.aborted) return;
          const done = await clearLeft(home, cloudCwd(data));
          gone += done.gone; held += done.held;
        }
      }
      if (gone) deps.log.info('copies of cloud sessions that earlier looks left behind deleted', { sessions: gone });
      if (held) deps.log.warn('copies of cloud sessions could not be deleted', { sessions: held }); // else a disk fills without a trace
    } catch (error) { deps.log.warn('copies of cloud sessions not cleared', { error: String(error) }); }
  }
}

/** `dir` without links in it, also when it is gone: then by the part of it that is still there. */
function realPlace(dir: string): string {
  const at = real(dir), up = path.dirname(dir);
  return at !== dir || up === dir ? at : path.join(realPlace(up), path.basename(dir));
}

/** Whose cloud calls may have left something in `home`: this company, the first one, and each whose folder name stands there.
 *  Claude Code names it by the real path. That of a removed company is known only through the folder it lay in. */
async function dataFolders({ data, companies }: LeftCopiesDeps, home: string): Promise<Set<string>> {
  if (!companies) return new Set([data]);
  const ids = (await nodeFiles.folders(path.join(home, 'projects'))).flatMap((name) => OTHERS.exec(name)?.[1].toLowerCase() ?? []);
  return new Set([data, companies.first, realPlace(companies.first), ...[companies.dir, realPlace(companies.dir)].flatMap((dir) => ids.map((id) => path.join(dir, id)))]);
}
