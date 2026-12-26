// A plugin can go by a call here or at the request of another PC. Both meet in Plugins.remove, after the folder
// really went. An update, a pause and a folder missing on disk do not come here.
// Owns: clearing what the plugin kept on this PC. Never: the folder of the plugin itself, the form or its keys.

import path from 'node:path';
import type { Db } from '../db/database.ts';
import { KvRepo } from '../store/kv.ts';
import { forgetData } from './data-folder.ts';
import { forgetLog } from './host/log.ts';
import { STATE_NS } from './kept.ts';
import { forgetLooks, looksDir } from './look.ts';

export function afterRemove(db: Db, paths: { data: string; temp: string; logs?: string }) {
  const kv = new KvRepo(db);
  return async (id: string, kept: readonly string[]): Promise<void> => {
    kv.delete(STATE_NS, id);
    if (paths.logs) await forgetLog(path.join(paths.logs, 'plugins'), id);
    await forgetLooks(looksDir(paths.temp), id);
    await forgetData(paths.data, id, kept); // last: it may say that a file is still held
  };
}
