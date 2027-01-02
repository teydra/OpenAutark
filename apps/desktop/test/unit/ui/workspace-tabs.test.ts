// The pane's app tabs without a window: Notes (src/ui/workspace/notes-sync.ts – load, save after a
// pause, last write wins over a newer version (no refusal), someone else's change loaded only while nothing typed
// waits), Video (video-versions.ts – renders grouped by name, the newest shown unless one is picked)
// and Media (media-facts.ts – how a file is shown and its one-line facts).
// Owns: these assertions only. Never: RPC, the DOM or Electron.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ChatNotes } from '../../../src/shared/model/notes.ts';
import type { MediaInfo } from '../../../src/shared/model/media.ts';
import { NotesSync } from '../../../src/ui/workspace/notes-sync.ts';
import { pickAfter, playbackId, renderKey, shownVideo, videoRenders } from '../../../src/ui/workspace/video-versions.ts';
import { durationLabel, mediaFacts, viewKind } from '../../../src/ui/workspace/media-facts.ts';

/** A runtime's notes like runtime/notes/store.ts: every save replaces the text and bumps the version. */
function runtime(start: ChatNotes = { conversationId: 'c', text: 'start', version: 1, updatedBy: 'agent-a', updatedAt: 1 }) {
  let notes = { ...start };
  const saves: string[] = [];
  return {
    saves,
    now: () => notes,
    agentWrites: (text: string) => { notes = { ...notes, text, version: notes.version + 1, updatedBy: 'agent-b' }; },
    calls: {
      get: async () => ({ ...notes }),
      save: async (text: string) => {
        saves.push(text);
        notes = { ...notes, text, version: notes.version + 1, updatedBy: 'human' };
        return { ...notes };
      },
      errorText: (error: unknown) => (error as Error).message,
    },
  };
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

test('notes: loaded, then saved after the pause', async () => {
  const rt = runtime();
  const sync = new NotesSync(rt.calls, 1);
  await sync.load();
  assert.deepEqual([sync.state.value.text, sync.state.value.version, sync.state.value.updatedBy], ['start', 1, 'agent-a']);
  sync.edit('mine');
  assert.equal(sync.state.value.dirty, true);
  await tick();
  await sync.flush();
  assert.deepEqual(rt.saves, ['mine']);
  assert.deepEqual([sync.state.value.dirty, sync.state.value.version, sync.state.value.updatedBy], [false, 2, 'human']);
});

test('notes: the last write wins over a version someone saved meanwhile', async () => {
  const rt = runtime();
  const sync = new NotesSync(rt.calls, 60_000);
  await sync.load();
  sync.edit('mine');
  rt.agentWrites('theirs');
  sync.changed(2); // the event while the person's text waits: nothing is loaded over it
  await tick();
  assert.equal(sync.state.value.text, 'mine');
  await sync.flush();
  assert.deepEqual(rt.saves, ['mine'], 'one save, written over the version saved meanwhile');
  assert.deepEqual([rt.now().text, rt.now().version], ['mine', 3]);
  assert.equal(sync.state.value.dirty, false);
});

test('notes: someone else\'s change is loaded while nothing typed waits; a failing save says why', async () => {
  const rt = runtime();
  const sync = new NotesSync(rt.calls, 60_000);
  await sync.load();
  rt.agentWrites('agent text');
  sync.changed(1);
  await tick();
  assert.equal(sync.state.value.text, 'start', 'an older or the same version loads nothing');
  sync.changed(2);
  await tick();
  assert.deepEqual([sync.state.value.text, sync.state.value.updatedBy], ['agent text', 'agent-b']);

  const broken = new NotesSync({ ...rt.calls, save: async () => { throw new Error('Notes are too long.'); } }, 60_000);
  await broken.load();
  broken.edit('x'.repeat(10));
  await broken.flush();
  assert.equal(broken.state.value.error, 'Notes are too long.');
  assert.equal(broken.state.value.dirty, true, 'the text stays for the next try');
});

const row = (fileId: string, name: string, createdAt: number, patch: Partial<MediaInfo> = {}): MediaInfo => ({ fileId, name, kind: 'video', mime: 'video/mp4', createdAt, updatedAt: createdAt, ...patch });
