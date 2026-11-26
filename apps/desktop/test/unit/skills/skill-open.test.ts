// skills.open: one concrete skill copy's text by its id (Settings › Skills on the phone, read-only) – against real synthetic
// files and the real RPC server: every copy of a name opens by its own id, a junction copy and a client path are refused,
// and only a secure Settings device reaches it.
// Owns: these assertions only. Never: production paths, accounts or connectors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { ManualClock } from '../fakes.ts';
import { TestClient, rpcFixture } from '../rpc/s1-helpers.ts';

const code = (value: string) => (error: unknown) => (error as { code?: string }).code === value;

function fixture(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-skill-open-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace'), resources = path.join(root, 'resources'), home = path.join(root, 'home');
  const put = (base: string, name: string, raw: string) => {
    const dir = path.join(base, name); mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'SKILL.md'); writeFileSync(file, raw); return file;
  };
  const skills = new SkillLibrary({ paths: { workspace, resources }, home, clock: new ManualClock() });
  return { root, workspace, resources, home, skills, put };
}

test('every copy of a name opens by its own id with the text after its front matter', t => {
  const f = fixture(t);
  f.put(path.join(f.workspace, 'skills'), 'duplicate', '---\nname: duplicate\ndescription: purpose\n---\nShared');
  f.put(path.join(f.workspace, 'agents/a/skills'), 'duplicate', '---\nname: duplicate\n---\nAgent');
  f.put(path.join(f.resources, 'skills'), 'duplicate', '---\nname: duplicate\n---\nBuiltin');
  const copies = f.skills.every();
  assert.equal(new Set(copies.map((copy) => copy.id)).size, 3);
  assert.deepEqual(copies.map((copy) => f.skills.open(copy.id!).body.trim()).sort(), ['Agent', 'Builtin', 'Shared']);
  assert.throws(() => f.skills.open('0'.repeat(64)), code('not_found'));
});

test('a junction copy is not read for another device', t => {
  const f = fixture(t), outside = f.put(f.root, 'outside', '---\nname: outside\n---\nPrivate');
  mkdirSync(path.join(f.workspace, 'skills'), { recursive: true });
  const link = path.join(f.workspace, 'skills/redirect');
  symlinkSync(path.dirname(outside), link, 'junction');
  const linked = f.skills.every().find((copy) => copy.path === link);
  const id = linked?.id ?? createHash('sha256').update(path.resolve(link, 'SKILL.md')).digest('hex'); // the id it would have
  assert.throws(() => f.skills.open(id), code('not_found'));
});

test('a copy whose skill folder lies behind a link is listed, and still not read for another device', t => {
  const f = fixture(t), elsewhere = path.join(f.root, 'elsewhere');
  f.put(elsewhere, 'linked', '---\nname: linked\n---\nPrivate');
  mkdirSync(f.workspace, { recursive: true });
  symlinkSync(elsewhere, path.join(f.workspace, 'skills'), 'junction'); // discovery follows a linked root (a linked copy folder it never lists)
  const copy = f.skills.every().find((entry) => entry.name === 'linked');
  assert.ok(copy?.id, 'discovery lists it');
  assert.throws(() => f.skills.open(copy.id!), code('not_found'));
});

test('skills.open over RPC: a secure Settings device reads; every other scope and a path as id are refused', async t => {
  const f = rpcFixture({ table: createHandlerTable() }); t.after(f.cleanup);
  const skills = new SkillLibrary({ paths: f.paths, home: '', clock: f.clock });
  Object.assign(f.services, { skills });
  const info = skills.save({ name: 'phone-skill', description: 'synthetic fixture', body: '# Original' });
  const id = skills.every().find((copy) => copy.path === info.path)!.id!;
  const phone = new TestClient(f.server, { kind: 'device', deviceId: 'phone', capabilities: ['settings'], secure: true });
  const opened = await phone.call<{ info: { id: string }; body: string }>('skills.open', { id });
  assert.equal(opened.info.id, id);
  assert.match(opened.body, /# Original/);
  for (const params of [{ id: '../outside' }, { id, path: '../outside' }]) await assert.rejects(phone.call('skills.open', params), code('bad_request'));
  const scopes: ClientScope[] = [
    { kind: 'device', deviceId: 'lan', capabilities: ['settings'], secure: false },
    { kind: 'device', deviceId: 'unknown', capabilities: ['settings'] },
    { kind: 'device', deviceId: 'limited', capabilities: ['chat', 'manage'], secure: true },
    { kind: 'person', personId: 'p', deviceId: 'd', tokenId: 't', secure: true },
    { kind: 'peer', deviceId: 'd' },
    { kind: 'external', memberId: 'm', conversationId: 'c', tokenId: 't' },
    { kind: 'agent', agentId: 'a', runId: 'r' },
  ];
  for (const scope of scopes) await assert.rejects(new TestClient(f.server, scope).call('skills.open', { id }), code('forbidden'), scope.kind);
});
