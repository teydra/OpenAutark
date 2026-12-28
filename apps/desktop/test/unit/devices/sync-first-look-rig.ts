// Isolated PCs for interrupted first scans (sync-first-look.test.ts).
// Owns: the watcher and the pause while hashing a path. Never: real company files or switches.

import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { WatcherTap } from '../../../src/runtime/devices/sync/kinds/files.ts';
import { makePc, type Net, quietWatch } from './sync-net.ts';
import { settled, withFolders, withSettings } from './sync-kinds-rig.ts';

export const [FIRST, MIDDLE, LAST] = ['theme.css', 'prompts/x.md', 'skills/s/SKILL.md'];
export const ALL = [FIRST, MIDDLE, 'prompts/y.md', LAST];
export const MARK = 'sync.looked';
export function filesPc(t: TestContext, net: Net, id: string, tap?: WatcherTap) {
  const pc = makePc(net, id);
  const folders = withFolders(pc);
  withSettings(pc, { profile: { name: id } });
  t.after(() => { pc.detach(); folders.done(); pc.h.db.close(); });
  const fileIn = (rel: string) => path.join(rel.startsWith('skills/') ? folders.workspace : folders.data, ...rel.split('/'));
  const save = (rel: string, text: string) => { mkdirSync(path.dirname(fileIn(rel)), { recursive: true }); writeFileSync(fileIn(rel), text); };
  const restart = () => { pc.restart({ files: { tap }, logins: { homeDir: path.join(folders.root, 'user'), env: {}, watch: quietWatch } }); };
  return {
    pc, save, restart, fileIn, data: folders.data,
    start: async () => { restart(); await pc.sync.core.looked; await settled(); },
    text: (rel: string) => readFileSync(fileIn(rel), 'utf8'),
    version: (rel: string) => pc.sync.core.feed.get('file', `data:${rel}`)?.l,
    kv: new KvRepo(pc.h.db),
  };
}

/** The watcher names files once, before the first full scan starts. RootWatcher sends [] for an exact top-level save. */
export function early(t: TestContext, notify: (say: Parameters<WatcherTap>[0]) => void = (say) => say(FIRST, [])): WatcherTap {
  let named = false;
  return (listener) => {
    if (!named) {
      named = true;
      t.mock.timers.enable({ apis: ['setTimeout'] });
      try { notify(listener); t.mock.timers.tick(1000); } finally { t.mock.timers.reset(); }
    }
    return () => {};
  };
}

/** Close while the first file under `at` is being read, before the manifest is listed. */
export async function interrupt(b: ReturnType<typeof filesPc>, at: string, beforeStop?: () => void) {
  let stopped = false;
  const { db } = b.pc.h;
  const get = db.get;
  db.get = ((sql: string, params: unknown[] = []) => {
    const row = get.call(db, sql, params as never);
    if (!stopped && params[0] === 'sync.files' && String(params[1]).startsWith(at)) {
      stopped = true;
      beforeStop?.();
      b.pc.detach();
    }
    return row;
  }) as typeof get;
  try { b.restart(); await b.pc.sync.core.looked; } finally { db.get = get; }
  assert.ok(stopped);
  assert.equal(b.version(LAST), undefined);
}
