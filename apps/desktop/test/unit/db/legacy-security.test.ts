import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { migrateLegacySecurity } from '../../../src/runtime/settings/legacy-security.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';

test('legacy Careful settings preserve the agreed rules and released folders, once', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-legacy-security-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const resources = path.join(dir, 'resources');
  const settings = path.join(dir, 'settings.json');
  const trust = path.join(dir, 'security', 'trust', 'general.md');
  const secure = path.join(dir, 'security', 'secure', 'general.md');
  const agent = path.join(dir, 'agents', 'ag_mira', 'SYSTEM.md');
  const defaultSecure = path.join(resources, 'security', 'secure', 'general.md');
  for (const file of [trust, agent, defaultSecure]) mkdirSync(path.dirname(file), { recursive: true });
  const rule = 'Ask Mira before moving any plant.';
  const instructions = 'Released folders: C:\\Garden notes and D:\\Sage.\n';
  writeFileSync(agent, instructions);
  writeFileSync(trust, 'An already personalized topic.\n');
  writeFileSync(defaultSecure, 'Default topic.\n');
  writeFileSync(settings, JSON.stringify({
    profile: { name: 'Mira', pcAccess: 'careful',
      forEveryAgent: `I don't solve "I'm not a robot" checks (CAPTCHAs).\n${rule}` },
    theme: { mode: 'dark' },
  }));
  const previous = readFileSync(settings);
  migrateLegacySecurity(dir, resources);
  const backup = path.join(dir, 'backups', 'pre-upgrade', 'legacy-security-settings.jsonc');
  assert.deepEqual(readFileSync(backup), previous);
  const bytes = [settings, trust, secure, agent].map((file) => readFileSync(file, 'utf8'));
  const config = JSON.parse(bytes[0]);
  assert.deepEqual(config.profile, { name: 'Mira' });
  assert.deepEqual(config.theme, { mode: 'dark' });
  assert.equal(config.security.mode, 'trust', 'preserve the shipped bridge’s mode and its Careful guidance');
  assert.equal(config.security.write, 'chosen');
  assert.deepEqual(config.security.writeFolders, ['C:\\Garden notes', 'D:\\Sage']);
  assert.ok(bytes[1].startsWith('An already personalized topic.'));
  assert.ok(bytes[1].includes(rule) && bytes[1].includes('For other changes I ask first.'));
  assert.equal(bytes[2], `Default topic.\n\n${rule}\n`);
  assert.equal(bytes[3], instructions);
  migrateLegacySecurity(dir, resources);
  assert.deepEqual([settings, trust, secure, agent].map((file) => readFileSync(file, 'utf8')), bytes);
  assert.deepEqual(readFileSync(backup), previous);
});

test('a current security section is never replaced by legacy profile values', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'autark-legacy-security-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const settings = path.join(dir, 'settings.json');
  const security = securityDefaults('secure');
  writeFileSync(settings, JSON.stringify({ profile: { pcAccess: 'whole' }, security }));
  migrateLegacySecurity(dir, dir);
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), { profile: {}, security });
});
