// Task 3.1.215: the Add dialog stops a public http:// address before it adds a failed row. The dialog's verdict
// (shared/home-address.ts addressKind) and the runtime's check (client/http.ts checkHttpUrl, oauth/http.ts endpointUrl) come
// from the same functions; this test pins that they never disagree.
// Owns: these assertions. Never: a real network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkHttpUrl } from '../../../src/runtime/apps/client/http.ts';
import { endpointUrl } from '../../../src/runtime/apps/oauth/http.ts';
import { addressKind, homeOrigin, isLoopbackHost, type AddressKind } from '../../../src/shared/home-address.ts';
import { addressBlock, NEEDS_HTTPS, UNENCRYPTED } from '../../../src/ui/settings/apps-files.ts';

const CASES: Array<[string, AddressKind]> = [
  ['http://192.168.1.5:8123', 'home'],
  ['http://192.168.1.5:8123/api/mcp/assist', 'home'],
  [' http://homeassistant.local:8123 ', 'home'],
  ['http://10.0.0.7/mcp', 'home'],
  ['http://172.18.9.90:8123/api/mcp/assist', 'home'],
  ['http://127.0.0.1:8123', 'thisPc'],
  ['http://localhost:3000/mcp', 'thisPc'],
  ['http://[::1]:3000/mcp', 'thisPc'],
  ['http://example.com', 'needsHttps'],
  ['http://example.com:8123/api/mcp/assist', 'needsHttps'],
  ['http://8.8.8.8/mcp', 'needsHttps'],
  ['http://169.254.1.1', 'needsHttps'], // link-local stays refused (Konrad 11.12.2026)
  ['http://169.254.169.254/', 'needsHttps'],
  ['http://homeassistant:8123', 'needsHttps'], // a bare host name is no home address
  ['https://example.com', 'ok'],
  ['https://192.168.1.5:8123/mcp', 'ok'],
  ['http://who@192.168.1.5/', 'ok'], // a user name: the runtime says its own reason
  ['example.com', 'ok'], // not an address yet: the dialog's own check speaks
  ['', 'ok'],
];

test('the dialog tells home, this PC, needs https and ok apart', () => {
  for (const [address, kind] of CASES) assert.equal(addressKind(address), kind, address);
});

test('the dialog and the runtime never disagree: needsHttps is exactly what the client refuses for an address the person typed', () => {
  for (const [address, kind] of CASES) {
    if (kind === 'ok' && !address.startsWith('https:')) continue; // not an address, or a user name: refused or checked elsewhere
    const home = homeOrigin(address);
    const accepted = (() => { try { checkHttpUrl(address.trim(), home); return true; } catch { return false; } })();
    assert.equal(accepted, kind !== 'needsHttps', `client: ${address}`);
    const origin = (() => { try { return new URL(address.trim()).origin; } catch { return ''; } })();
    const signIn = endpointUrl(`${origin}/auth/token`, home ?? true) !== undefined;
    assert.equal(signIn, kind !== 'needsHttps', `sign-in: ${address}`);
  }
});

test('the one loopback rule: 127.0.0.1, localhost and [::1] only', () => {
  for (const host of ['127.0.0.1', 'localhost', '[::1]']) assert.equal(isLoopbackHost(host), true, host);
  for (const host of ['127.0.0.2', 'localhost.example.com', '::1', '192.168.1.5', '']) assert.equal(isLoopbackHost(host), false, host);
});

test('the words: a public http:// address says it needs https:// and blocks Connect; home keeps its warning', () => {
  assert.equal(NEEDS_HTTPS, 'This address needs https://. Plain http:// works only in your home network.');
  for (const [address, kind] of CASES) assert.equal(addressBlock(address), kind === 'needsHttps' ? NEEDS_HTTPS : '', address);
  assert.equal(UNENCRYPTED, 'Not encrypted: for your home network only');
});
