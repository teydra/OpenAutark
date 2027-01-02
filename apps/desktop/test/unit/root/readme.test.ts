// B-044 open file system maps (root/readme.ts) and system.root (rpc/handlers/system.ts):
// - <data>/README.md names every documented entry and what editing does (settings.json: every setting with a comment
//   above each key, settings.schema.json beside it), the app-managed entries, the workspace
//   and how a program or agent calls the running app (wf call / POST /rpc with runtime.json) – never a token value;
// - <data>/agents/README.md: name → folder, role, reports to (archived last, table cells escaped);
// - RootMaps writes both at start, only when the text changes, and the agents map again after team changes
//   (gathered) and when the person's name changes (settings.updated); system.root answers {path, readme} (the
//   map written when missing) plus the settings file's notice.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { agentsReadme, GATHER_MS, RootMaps, rootReadme } from '../../../src/runtime/root/readme.ts';
import { ROOT_ENTRIES } from '../../../src/runtime/root/layout.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { recordingBus, tempDir } from '../store/helpers.ts';

const agent = (id: string, name: string, extra: Partial<Agent> = {}): Agent => ({
  id, name, role: '', avatar: { kind: 'initials', text: name[0], palette: 0 }, mode: 'general', skills: [], modelPolicy: {},
  status: 'idle', createdBy: HUMAN_ID, createdAt: 0, updatedAt: 0, instructions: '', ...extra,
} as Agent);
const log = { debug() {}, info() {}, warn() {}, error() {} };

test('RootMaps writes both maps at start, only on a change, and the agents map again after team changes', async (t) => {
  const temp = tempDir('wf-maps-');
  t.after(temp.cleanup);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const team = [agent('ag_m', 'Manager')];
  let person = 'Ada';
  const recorder = recordingBus();
  const writes: string[] = [];
  const maps = new RootMaps({
    paths: { data: temp.dir, workspace: path.join(temp.dir, 'workspace') }, bus: recorder.bus, log,
    agents: () => team, personName: () => person, writes: { wrote: (file) => { writes.push(path.relative(temp.dir, file)); } },
  });
  maps.start();
  t.after(() => maps.stop());
  assert.deepEqual(writes.sort(), ['README.md', path.join('agents', 'README.md')]);
  const agentsFile = path.join(temp.dir, 'agents', 'README.md');
  assert.match(readFileSync(agentsFile, 'utf8'), /\| Manager \|/);
  assert.equal(maps.writeRoot(), false, 'the same text is not written again');
  team.push(agent('ag_w', 'Writer', { managerId: 'ag_m' }));
  recorder.bus.emit('agent.upserted', team[1]);
  recorder.bus.emit('agent.upserted', team[0]);
  t.mock.timers.tick(GATHER_MS);
  assert.match(readFileSync(agentsFile, 'utf8'), /\| Writer \| ag_w\/ \| – \| Manager \|/);
  assert.equal(writes.length, 3, 'two events, one write');
  const before = statSync(agentsFile).mtimeMs;
  recorder.bus.emit('agent.upserted', team[0]);
  t.mock.timers.tick(GATHER_MS);
  assert.equal(statSync(agentsFile).mtimeMs, before, 'nothing changed: not written');
  // The person's name heads "Reports to": a settings change follows it (written only when the text changes).
  person = 'Grace';
  recorder.bus.emit('settings.updated', {} as never);
  t.mock.timers.tick(GATHER_MS);
  assert.match(readFileSync(agentsFile, 'utf8'), /\| Manager \| ag_m\/ \| – \| Grace \|/);
  assert.equal(writes.length, 4);
});
