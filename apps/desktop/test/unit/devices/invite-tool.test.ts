// 2.1.87, review of PR 911 (finding B): devices.invite makes a code that lets a device in without anyone accepting – with
// role 'own' a device of this company's CEO. Trust AI opens that step to this company's own agents only (PR 838), so an
// agent of another company on this PC, or of a linked PC, is refused before the tool runs, in Trust AI too.
// Owns: these assertions only. Never: a real company, pairing or another runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { runRemoteTool } from '../../../src/runtime/devices/tools.ts';
import { runCompanyTool } from '../../../src/runtime/tools/builtin/companies.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { devicesInvite } from '../../../src/runtime/devices/invite-tool.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { setup, WORKSPACE } from '../tools/helpers.ts';

test('devices.invite in Trust AI: an agent of another company or of a linked PC gets no join code', async () => {
  const h = setup();
  h.settings.update({ profile: { name: 'Mia' }, security: securityDefaults('trust') } as never);
  const services = h.services as RuntimeServices;
  services.paths = { data: path.join(WORKSPACE, '..', 'invite-tool-data'), workspace: WORKSPACE, resources: path.join(WORKSPACE, '..', 'res'), temp: path.join(WORKSPACE, '..', 'invite-tool-data', 'tmp') } as RuntimeServices['paths'];
  services.security = new Security({ services: () => services, waitMs: 20 });
  services.devices = { self: () => ({ id: 'dev_self' }), list: () => [{ id: 'dev_tower', name: 'Tower' }] } as unknown as RuntimeServices['devices'];
  let made = 0;
  const link = {
    remote: {
      invite: async () => { made += 1; return { code: 'AJ1-123456789-x', invite: { id: 'ai_x', name: 'Cloud PC', role: 'own', expiresAt: 0 } }; },
      invites: () => [], revokeInvite: () => 0,
    },
  };
  const registry = new Registry({ services: () => services });
  registry.register(devicesInvite(link as never));
  services.tools = registry;
  assert.equal(registry.get('devices.invite')?.localAgentOnly, true);

  const call = { name: 'devices.invite', args: { role: 'own' }, agentId: 'ag_other', agentName: 'Jonas', runId: 'run_b' };
  const refused = (error: Error & { code?: string }) => error.code === 'forbidden' && /verified agent of this company/.test(error.message);
  await assert.rejects(runCompanyTool(services, { ...call, from: 'Company B' }, new AbortController().signal), refused, 'another company on this PC');
  await assert.rejects(runRemoteTool(services, { ...call, mode: 'general' }, 'dev_tower', new AbortController().signal), 'a linked PC');
  assert.equal(made, 0, 'no code was made');
});
