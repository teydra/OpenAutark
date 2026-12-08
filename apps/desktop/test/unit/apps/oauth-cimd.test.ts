// MCP authorization with a Client ID Metadata Document (CIMD, MCP 2025-11-25; draft-ietf-oauth-client-id-metadata-
// document): a server without Dynamic Client Registration that accepts URL client ids (Home Assistant, ElevenLabs) gets
// Autark's published document address as client_id – nothing is registered or stored per issuer – and the document on
// the website lists exactly the loopback redirects a sign-in can use. A server that offers registration keeps it.
// Owns: checks of the CIMD path of runtime/apps/oauth/index.ts and of apps/website/public/oauth/client.json only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as apps from '../../../src/runtime/apps/index.ts';
import { PORT_FIRST, PORT_LAST } from '../../../src/runtime/apps/oauth/index.ts';
import { OAuthUnsupported } from '../../../src/runtime/apps/types.ts';
import { world } from './oauth-fixture.ts';

const DOC = 'https://openautark.com/oauth/client.json';

test('a server without registration that accepts a Client ID Metadata Document: the sign-in uses the published client_id and registers nothing', async (t) => {
  const w = await world({ registration: false, cimd: true }, { clientMetadataUrl: DOC });
  t.after(() => w.as.close());
  const { params } = await w.signIn('home');
  assert.equal(params.get('client_id'), DOC, 'the document address is the client_id');
  assert.match(params.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal(w.as.registrations.length, 0, 'no Dynamic Client Registration');
  assert.equal(w.as.tokenRequests[0]!.params.get('client_id'), DOC, 'the code exchange names the same public client');
  assert.equal(w.as.tokenRequests[0]!.params.get('client_secret'), null);
  assert.equal(w.oauth.hasGrant('home'), true);
  assert.deepEqual(await w.oauth.authHeaders('home'), { authorization: 'Bearer at-2' });
  assert.deepEqual(w.kv.keys('oauth:client:'), [], 'nothing is stored per issuer');

  await w.oauth.forget('home');
  assert.equal(w.oauth.hasGrant('home'), false);
});

test('CIMD needs both sides: without the server flag, or without a published document, a server with no registration stays OAuthUnsupported', async (t) => {
  const noFlag = await world({ registration: false }, { clientMetadataUrl: DOC });
  t.after(() => noFlag.as.close());
  await assert.rejects(noFlag.oauth.begin({ appId: 'a', appName: 'A', resourceUrl: noFlag.as.mcpUrl, challenge: noFlag.challenge() }), OAuthUnsupported);
  assert.deepEqual(noFlag.loopback.tried, [], 'no listener opened');

  const noDoc = await world({ registration: false, cimd: true });
  t.after(() => noDoc.as.close());
  await assert.rejects(noDoc.oauth.begin({ appId: 'a', appName: 'A', resourceUrl: noDoc.as.mcpUrl, challenge: noDoc.challenge() }), OAuthUnsupported);
});

test('a server that offers registration and also accepts CIMD keeps the registration (sign-ins that work today stay as they are)', async (t) => {
  const w = await world({ cimd: true }, { clientMetadataUrl: DOC });
  t.after(() => w.as.close());
  const { params } = await w.signIn('notion');
  assert.equal(w.as.registrations.length, 1);
  assert.equal(params.get('client_id'), 'client-1');
});

test('the client metadata document on the website names its own address and every loopback redirect a sign-in can use', async () => {
  const { OAUTH_CLIENT_METADATA_URL, OAUTH_CLIENT_NAME } = apps as Record<string, unknown>;
  assert.equal(OAUTH_CLIENT_METADATA_URL, DOC, 'the app signs in with the address the website serves');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
  const text = await readFile(path.join(root, 'website', 'public', 'oauth', 'client.json'), 'utf8');
  assert.ok(Buffer.byteLength(text) < 10_240, 'servers read at most 10 kB of it (Home Assistant)');
  const doc = JSON.parse(text) as Record<string, unknown>;
  assert.equal(doc.client_id, OAUTH_CLIENT_METADATA_URL, 'client_id is the address it is served at');
  assert.equal(doc.client_name, OAUTH_CLIENT_NAME);
  assert.equal(doc.token_endpoint_auth_method, 'none', 'a public client: no secret can ship in an open-source app');
  assert.deepEqual(doc.grant_types, ['authorization_code', 'refresh_token']);
  assert.deepEqual(doc.response_types, ['code']);
  const ports = Array.from({ length: PORT_LAST - PORT_FIRST + 1 }, (_, index) => PORT_FIRST + index);
  assert.deepEqual(doc.redirect_uris, ports.map((port) => `http://127.0.0.1:${port}/callback`), 'exact redirects: most servers compare them exactly');
});
