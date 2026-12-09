// 09.12.2026 (task 24.1.16, Sara's Gerda case on public 0.3.42, dev/ux/linux-0.3.42/secure42b-REPORT.md): after the person
// clicked "Allow once" the Manager told them the command "ran straight away and never waited" – false, and the tool result
// it had read said nothing of the wait. The fact sits at its source: the result a held and then allowed step hands back
// begins with one line that says it waited and which button the person pressed. A decline stays the refusal it is.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import { ctxFor, setup, tool, WORKSPACE } from '../tools/helpers.ts';

function secured(waitMs: number) {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults('secure') } as never);
  const services = h.services as RuntimeServices;
  services.paths = { data: path.join(WORKSPACE, '..', 'gate-data'), workspace: WORKSPACE, resources: path.join(WORKSPACE, '..', 'res'), temp: path.join(WORKSPACE, '..', 'gate-data', 'tmp') } as RuntimeServices['paths'];
  services.security = new Security({ services: () => services, waitMs });
  let ran = 0;
  const registry = new Registry({ services: () => services });
  registry.register(tool('shell.exec', 'write_system', { needs: { gate: 'commands' }, describe: () => ({ summary: 'Run: ls ~', external: false }), run: async () => { ran++; return { content: [{ type: 'text', text: 'Documents' }] }; } }));
  const { services: _s, ...base } = ctxFor(h);
  const call = (id: string): Promise<ToolOutput> => registry.call('shell.exec', { command: 'ls', cwd: os.homedir() }, base, id);
  return { h, security: services.security as Security, call, ran: () => ran };
}

const lines = (output: ToolOutput): string[] => output.content.flatMap((part) => (part.type === 'text' ? [part.text] : []));
const waitFor = async (check: () => boolean): Promise<void> => { for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setImmediate(resolve)); assert.ok(check(), 'the request is there'); };

test('a step that waited and was allowed once: its result begins with the line that says so, the real output follows', async () => {
  const s = secured(5_000);
  const pending = s.call('call_1');
  await waitFor(() => s.security.requests().length === 1);
  s.security.answer(s.security.requests()[0].id, 'once');
  const output = await pending;
  assert.equal(output.isError, undefined);
  assert.deepEqual(lines(output), ['This step waited for Mia\'s permission and ran after Mia clicked "Allow once".', 'Documents']);
  assert.equal(s.ran(), 1);
});

test('a step allowed with "Always: …" says which button the person pressed', async () => {
  const s = secured(5_000);
  const pending = s.call('call_1');
  await waitFor(() => s.security.requests().length === 1);
  s.security.answer(s.security.requests()[0].id, 'setting');
  const [first] = lines(await pending);
  assert.equal(first, 'This step waited for Mia\'s permission and ran after Mia clicked "Always: Running commands".');
});

test('a step that Trust AI released while it waited says the settings allowed it, not a click', async () => {
  const s = secured(5_000);
  const pending = s.call('call_1');
  await waitFor(() => s.security.requests().length === 1);
  s.h.settings.update({ security: securityDefaults('trust') } as never);
  s.security.releaseOpened();
  const [first] = lines(await pending);
  assert.equal(first, 'This step waited for Mia\'s permission and ran after Mia\'s security settings allowed it.');
});

test('a step that was declined stays a refusal that says so, and does not run', async () => {
  const s = secured(5_000);
  const pending = s.call('call_1');
  await waitFor(() => s.security.requests().length === 1);
  s.security.answer(s.security.requests()[0].id, 'decline');
  const output = await pending;
  assert.equal(output.isError, true);
  assert.match(lines(output)[0], /^BLOCKED – not executed\. Mia declined "Run: ls ~"/);
  assert.equal(s.ran(), 0);
});

test('a step that needed no permission has no such line; the retry after a late "once" says it was held earlier', async () => {
  const open = secured(5_000);
  open.h.settings.update({ security: securityDefaults('trust') } as never);
  assert.deepEqual(lines(await open.call('call_1')), ['Documents']);

  const late = secured(10); // the call gives up waiting; the person answers afterwards; the agent's retry goes through
  const first = await late.call('call_1');
  assert.equal(first.isError, true);
  late.security.answer(late.security.requests()[0].id, 'once');
  const retry = await late.call('call_2');
  assert.deepEqual(lines(retry), ['This step was held for Mia\'s permission earlier; Mia clicked "Allow once", so it ran now.', 'Documents']);
});
