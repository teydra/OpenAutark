// identity-sync P5 end to end: the iPhone web app reaches a PC of its company that has never heard of it. On the real
// meeting server (rendezvous/rig.ts) Beta joins Alpha's company through it (remote.connect with the Company ID); then the
// phone joins through Alpha. With Alpha off and Beta not among the phone's pins, the phone registers with protocol 2,
// the server shows it Beta as a device of its company, the phone dials Beta with its signed row in the hello, and Beta
// takes it by that row (Alpha, in Beta's list, signed it – company/trust.ts) and serves the PC UI to it.
// Owns: these assertions. Never: a browser or a real iPhone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64url, fromUtf8 } from '../../../src/shared/bytes.ts';
import { fingerprint } from '../../../src/shared/link/index.ts';
import { Connection } from '../../../src/ui/hosted/connection.ts';
import { httpFetch } from '../../../src/ui/hosted/http.ts';
import { pairByCode, Pairing } from '../../../src/ui/hosted/pair.ts';
import { pcEntry } from '../../../src/ui/hosted/store.ts';
import { startRelay, until } from '../rendezvous/rig.ts';
import { desk, pcUi } from './desk.ts';

test('a PC that never heard of the phone takes it by the row in its hello, found through presence by company', async (t) => {
  const relay = await startRelay();
  t.after(() => relay.close());
  const uiPort = await pcUi(t);
  const alpha = await desk(() => relay.url, uiPort, 'Alpha');
  t.after(() => alpha.stop());
  const beta = await desk(() => relay.url, uiPort, 'Beta', { setUp: false });
  t.after(() => beta.stop());
  await until(() => [alpha.meeting.state().status, beta.meeting.state().status], (s) => s.every((v) => v === 'connected'), 'both PCs at the meeting server');
  const companyId = alpha.company.ids().companyId!;

  // ── Beta joins Alpha's company through the meeting server
  await beta.remote.connect({ code: companyId, name: 'Owner' });
  const join = await until(() => alpha.remote.state().incoming[0], Boolean, 'Beta\'s request on Alpha');
  assert.equal(join.deviceKind, 'pc');
  alpha.remote.decide(join.id, true, { user: 1 });
  await until(() => beta.company.ids().companyId, (id) => id === companyId, 'Beta holds the company key', 10_000);

  // ── the phone joins through Alpha (Beta stops accepting requests, so the meeting server lists only Alpha)
  beta.control.findable = false;
  beta.remote.refresh();
  beta.meeting.portChanged(); // the registration follows (as a settings change does)
  await new Promise((resolve) => setTimeout(resolve, 200));
  const paired = pairByCode({ relay: relay.url, code: companyId, name: 'iPhone', pairing: new Pairing(), shown: () => undefined });
  const request = await until(() => alpha.remote.state().incoming[0], Boolean, 'the phone\'s request on Alpha');
  alpha.remote.decide(request.id, true, { user: 1 });
  const result = await paired;
  const betaFp = beta.identity.fingerprint;
  assert.ok(result.pcs.some((pc) => pc.fingerprint === betaFp), 'the grant names the company\'s other PC too');
  const phoneFp = await fingerprint(result.key.pub);
  assert.equal(beta.repo.byFingerprint(phoneFp), undefined, 'Beta has not heard of the phone');

  // ── Alpha is off; the phone pins only Alpha (as if it had not heard of Beta): it finds Beta as a device of its company
  alpha.stop();
  const statuses: string[] = [];
  const connection = new Connection({
    saved: { key: result.key, deviceId: result.deviceId, relay: result.relay, token: result.token, pcs: result.pcs.filter((pc) => pc.fingerprint !== betaFp), company: result.company },
    status: (text) => statuses.push(text),
  });
  t.after(() => connection.stop());
  connection.start();
  const mux = await connection.awaitMux(15_000);
  assert.ok(mux, `a channel came up (${statuses.join(' | ')})`);
  assert.equal(connection.pc, betaFp, 'the channel goes to Beta');
  assert.deepEqual((beta.hellos[0] as { rows?: unknown[] }).rows, [result.company.row], 'the hello carried the row');
  assert.equal(beta.repo.byFingerprint(phoneFp)?.kind, 'phone', 'Beta took the phone by its row');
  assert.equal(beta.numbers.deviceByKey(b64url(result.key.pub))?.n, result.company.me.device, 'with the number Alpha gave it');
  const index = await httpFetch(mux, { method: 'GET', path: '/' });
  assert.deepEqual(pcEntry(fromUtf8(index.body)), { css: 'main.css', js: 'main.js' }, 'Beta serves the PC UI to the phone');
});
