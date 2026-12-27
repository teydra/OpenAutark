// The Manager's task for the person's photo and the company's logo (CEO 17.12.2026; org/picture-task.ts): one real task
// naming exactly what is missing, once per company, after the first answer, starting in a short wait.
// Owns: these assertions only. Never: a real web search or image work.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { harness } from '../chat/harness.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { record } from '../devices/sync-net.ts';
import { Org } from '../../../src/runtime/org/service.ts';
import { FACE_START_MS } from '../../../src/runtime/org/own-face.ts';
import { givePictureTask, missingPictures, PICTURE_TASK_KEY } from '../../../src/runtime/org/picture-task.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import { RESOURCES } from '../store/helpers.ts';

const FILE = 'a'.repeat(64);

function rig(profile: Partial<Settings['profile']> = {}, options: { fresh?: boolean } = {}) {
  const h = harness();
  if (!options.fresh) new KvRepo(h.db).set('onboarding', 'first-answer', { at: h.clock.now() }, h.clock.now());
  const org = new Org({ db: h.db, bus: h.bus, clock: h.clock, templatesDir: path.join(RESOURCES, 'agents') });
  const settings = { profile: { name: 'Alex', company: 'Acme GmbH', ...profile } };
  Object.assign(h.services as unknown as Record<string, unknown>, { org, settings: { get: () => settings } });
  const manager = org.ensureSeed()!;
  const rows = () => h.db.all<{ id: string }>('SELECT id FROM tasks WHERE client_id = ?', [PICTURE_TASK_KEY]);
  return { h, manager, settings, rows };
}

test('picture task: both missing – one task for the Manager names the photo and the logo, in a short wait', () => {
  const { h, manager, rows } = rig();
  const id = givePictureTask(h.services)!;
  const view = h.tasks.get(id)!;
  assert.equal(view.title, 'Find a photo of Alex and the logo of Acme GmbH');
  assert.equal(view.assigneeId, manager.id);
  assert.match(view.notes, /profile\.avatarFileId/);
  assert.match(view.notes, /profile\.logoFileId/);
  // App methods, no tools (tools.call answers "Unknown tool"): the task names the way that runs them.
  for (const method of ['files.upload', 'settings.update']) assert.ok(view.notes.includes(`wf call ${method} -`), method);
  assert.match(view.doneWhen ?? '', /^wf call settings\.get shows profile\.avatarFileId and profile\.logoFileId set/);
  assert.equal(view.status, 'waiting');
  assert.equal(view.at, h.clock.now() + FACE_START_MS);
  assert.deepEqual(h.notified, [], 'the person hears nothing');
  assert.equal(rows().length, 1);
});

test('picture task: a seat asks only for the personal photo, never for a company logo', () => {
  for (const avatarFileId of [undefined, FILE]) {
    const { h, rows } = rig({ avatarFileId });
    const repo = new DevicesRepo(h.db);
    repo.upsert(record('dev_here', { self: true }));
    repo.upsert(record('dev_company', { joinedAs: 'employee', pairedAt: h.clock.now() }));
    const id = givePictureTask(h.services);
    if (avatarFileId) {
      assert.equal(id, undefined);
      assert.equal(rows().length, 0);
    } else {
      const view = h.tasks.get(id!)!;
      assert.equal(view.title, 'Find a photo of Alex');
      assert.doesNotMatch(view.notes, /logo/i);
      assert.doesNotMatch(view.doneWhen ?? '', /logo/i);
    }
  }
});

test('picture task: only what is missing is named', () => {
  const logo = rig({ avatarFileId: FILE });
  assert.equal(logo.h.tasks.get(givePictureTask(logo.h.services)!)!.title, 'Find the logo of Acme GmbH');
  const photo = rig({ logoFileId: FILE });
  assert.equal(photo.h.tasks.get(givePictureTask(photo.h.services)!)!.title, 'Find a photo of Alex');
  assert.deepEqual(missingPictures({ name: 'Alex', company: '' }), { photo: 'Alex' }, 'no company name: no logo asked');
});

test('picture task: none when both are set, without names, or before a new company\'s first answer', () => {
  for (const [profile, fresh] of [[{ avatarFileId: FILE, logoFileId: FILE }, false], [{ name: '', company: '' }, false], [{}, true]] as const) {
    const { h, rows } = rig(profile, { fresh });
    assert.equal(givePictureTask(h.services), undefined);
    assert.equal(rows().length, 0);
  }
});

test('picture task: once per company – a second open or a dropped task makes no new one', () => {
  const { h, rows } = rig();
  const first = givePictureTask(h.services)!;
  assert.equal(givePictureTask(h.services), first);
  h.tasks.finish(first, { status: 'dropped', summary: 'no pictures please', quiet: true }, 'human');
  givePictureTask(h.services);
  assert.equal(rows().length, 1);
  assert.equal(h.tasks.get(first)!.status, 'dropped');
});
