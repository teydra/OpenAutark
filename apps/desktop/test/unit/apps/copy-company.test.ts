import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { copyPlan, sourceCompany } from '../../../src/runtime/apps/copy-company.ts';
import { companyNames, type CompanyEntry } from '../../../src/shared/model/companies.ts';

const company = (label: string, folder: string, current = false): CompanyEntry => ({ id: folder === 'first' ? null : folder, label, folder, current } as CompanyEntry);

test('copy-company: the source is the company named like this one, or the one asked for', () => {
  const list = [company('Teydra', 'first'), company('Teydra', 'company-2', true), company('Other', 'company-3')];
  assert.equal((sourceCompany(list) as CompanyEntry).folder, 'first');
  assert.equal((sourceCompany(list, 'other') as CompanyEntry).folder, 'company-3');
  assert.equal((sourceCompany(list, 'company-3') as CompanyEntry).folder, 'company-3');
  assert.match(sourceCompany(list, 'company-2') as string, /this company/);
  assert.match(sourceCompany(list, 'Nope') as string, /No other company "Nope"/);
  assert.match(sourceCompany([company('A', 'first', true)]) as string, /no other company/);
  assert.match(sourceCompany([company('A', 'first', true), company('B', 'company-2'), company('B', 'company-3')], 'B') as string, /Several companies/);
});

// CEO 21.12.2026: two of the same name are told apart by when each was made, never by folder.
test('copy-company: several of one name are named as companies.list does, without folders', () => {
  const made = (label: string, folder: string, created: number, current = false): CompanyEntry => ({ ...company(label, folder, current), created });
  const list = [made('A', 'first', Date.UTC(2026, 11, 1), true), made('B', 'company-2', Date.UTC(2026, 11, 18, 9)), made('B', 'company-3', Date.UTC(2026, 11, 20, 9))];
  const several = sourceCompany(list, 'B') as string;
  assert.match(several, /^Several companies are named "B"; name one as companies\.list does: B \(created \d+ Dec( 2026)?\) or B \(created \d+ Dec( 2026)?\)\.$/);
  assert.doesNotMatch(several, /company-\d|first/);
  const late = companyNames(list)[2];
  assert.equal((sourceCompany(list, late) as CompanyEntry).folder, 'company-3', late);
  assert.doesNotMatch(sourceCompany(list, 'Nope') as string, /company-\d/);
});

test('copy-company: copies allowed fields, skips names already here, names missing secret handles', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'copy-company-'));
  try {
    mkdirSync(path.join(dir, 'connectors'));
    writeFileSync(path.join(dir, 'connectors', 'mcp.json'), JSON.stringify({ mcpServers: {
      github: { url: 'https://api.example.test/mcp', headers: { Authorization: 'Bearer secret://gh_token' }, disabled: true, tools: {} },
      local: { command: 'npx', args: ['srv'], env: { API_KEY: 'secret://known' } },
      here: { url: 'https://here.example.test' },
      broken: { args: [] },
    } }));
    const plan = copyPlan(dir, ['here'], ['known']);
    assert.deepEqual(plan.entries.map((item) => item.name), ['github', 'local']);
    assert.deepEqual(plan.entries[0].entry, { url: 'https://api.example.test/mcp', headers: { Authorization: 'Bearer secret://gh_token' } });
    assert.deepEqual(plan.skipped, ['here']);
    assert.equal(plan.problems.length, 1);
    assert.deepEqual(plan.missingSecrets, [{ id: 'gh_token', servers: ['github'] }]);
    const only = copyPlan(dir, [], [], ['local', 'gone']);
    assert.deepEqual(only.entries.map((item) => item.name), ['local']);
    assert.match(only.problems.join(' '), /"gone" is not among/);
    assert.deepEqual(copyPlan(path.join(dir, 'none'), [], []).entries, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
