// The terms (runtime/root/terms.ts, rpc/handlers/terms.ts): asked until the person accepts them at this PC, once for all
// its companies, again for a newer terms version but never for a newer app, and never accepted by an agent or a phone.
// Owns: these assertions only. Never: the card (test/ui/terms-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { HandlerTable, scopeDenial, type HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { register } from '../../../src/runtime/rpc/handlers/terms.ts';
import { acceptTerms, TERMS_FILE, termsState } from '../../../src/runtime/root/terms.ts';
import { TERMS_VERSION } from '../../../src/shared/model/terms.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { tempDir } from '../store/helpers.ts';

const app = (dir: string, company = 'one'): Parameters<typeof termsState>[0] => ({ dataDir: path.join(dir, company), companies: { first: path.join(dir, 'one'), dir } });

test('asked until accepted; the second company of the PC does not ask again', () => {
  const temp = tempDir('wf-terms-');
  try {
    assert.deepEqual(termsState(app(temp.dir), {}), { accepted: false });
    acceptTerms(app(temp.dir), 7);
    assert.deepEqual(termsState(app(temp.dir, 'two'), {}), { accepted: true, at: 7 });
  } finally { temp.cleanup(); }
});

test('an older version or a broken file asks', () => {
  const temp = tempDir('wf-terms-');
  try {
    for (const text of [JSON.stringify({ version: TERMS_VERSION - 1, at: 1 }), '{', 'null']) {
      writeFileSync(path.join(temp.dir, TERMS_FILE), text);
      assert.equal(termsState(app(temp.dir), {}).accepted, false, text);
    }
  } finally { temp.cleanup(); }
});

// Stanislaus 22.12.2026: "es braucht nicht bei jedem Update einen, dass man den Autark-Nutzungsrichtlinien zustimmt".
test('an app update does not ask again: the answer holds the terms version only', async () => {
  const temp = tempDir('wf-terms-');
  const table = new HandlerTable();
  register(table);
  const call = (method: string, version: string, params: object = {}): unknown => {
    const services = { host: { app: { ...app(temp.dir), version } }, clock: { now: () => 1797793732538 } };
    return table.get(method)!.handler(params as never, { services, scope: { kind: 'owner', person: true }, topics: new Set() } as unknown as HandlerContext);
  };
  try {
    assert.deepEqual(await call('terms.accept', '0.3.71', { version: TERMS_VERSION }), { accepted: true, at: 1797793732538 });
    const stored: unknown = JSON.parse(readFileSync(path.join(temp.dir, TERMS_FILE), 'utf8'));
    assert.deepEqual(stored, { version: TERMS_VERSION, at: 1797793732538 }, 'no app version or build in the file');
    for (const version of ['0.3.72', '0.3.74', '1.0.0']) assert.equal((await call('terms.state', version) as { accepted: boolean }).accepted, true, version);
    assert.equal(termsState({ ...app(temp.dir), version: '1.0.0' } as Parameters<typeof termsState>[0], {}).accepted, true);
    // The file as 0.3.70 to 0.3.74 wrote it on the CEO's PC (20.12.2026) still counts for every later app.
    writeFileSync(path.join(temp.dir, TERMS_FILE), `{"version":${TERMS_VERSION},"at":1797793732538}\n`);
    assert.deepEqual(termsState(app(temp.dir, 'two'), {}), { accepted: true, at: 1797793732538 });
    // Only a raised TERMS_VERSION asks again: the same file one version below the terms in force.
    writeFileSync(path.join(temp.dir, TERMS_FILE), `{"version":${TERMS_VERSION - 1},"at":1797793732538}\n`);
    assert.equal(termsState(app(temp.dir), {}).accepted, false);
  } finally { temp.cleanup(); }
});

test('a test profile does not ask unless its test wants the card', () => {
  const temp = tempDir('wf-terms-');
  try {
    assert.equal(termsState(app(temp.dir), { WORKFORCE_TEST_DATA: 'x' }).accepted, true);
    assert.equal(termsState(app(temp.dir), { WORKFORCE_TEST_DATA: 'x', WORKFORCE_TEST_TERMS: '1' }).accepted, false);
  } finally { temp.cleanup(); }
});

test('only the person at this PC accepts, and only the version in force', async () => {
  const temp = tempDir('wf-terms-');
  const table = new HandlerTable();
  register(table);
  const accept = async (scope: ClientScope, version = TERMS_VERSION): Promise<unknown> => {
    const entry = table.get('terms.accept')!;
    const denied = scopeDenial(entry.rule, scope);
    if (denied) throw new Error(`scope: ${denied}`);
    const services = { host: { app: app(temp.dir) }, clock: { now: () => 9 } };
    return entry.handler({ version }, { services, scope, topics: new Set() } as unknown as HandlerContext);
  };
  try {
    await assert.rejects(accept({ kind: 'owner', person: true, agentId: 'ag_head' }));
    await assert.rejects(accept({ kind: 'owner' } as ClientScope));
    await assert.rejects(accept({ kind: 'device', deviceId: 'd1', secure: true }));
    await assert.rejects(accept({ kind: 'owner', person: true }, TERMS_VERSION + 1), /changed/);
    assert.equal(termsState(app(temp.dir), {}).accepted, false, 'no refused call stored anything');
    assert.deepEqual(await accept({ kind: 'owner', person: true }), { accepted: true, at: 9 });
    assert.equal(termsState(app(temp.dir), {}).accepted, true);
  } finally { temp.cleanup(); }
});
