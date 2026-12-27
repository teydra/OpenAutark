// What a document in a frame of its own is answered with (shared/files/frame-headers.ts): a policy without connections closes
// every way out, one with the web none, and every place that sends such a document asks this one rule.
// Owns: these assertions only. Never: whether a browser keeps to it (test/ui/plugins-network-window.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { frameHeaders } from '../../../src/shared/files/frame-headers.ts';
import { PAGE_CSP, SANDBOX_CSP as MAIN_CSP, SANDBOX_LIB } from '../../../src/main/protocols/rules.ts';
import { SANDBOX_CSP } from '../../../src/runtime/http/static.ts';
import { PLUGIN_WEB_CSP } from '../../../src/runtime/plugins/service.ts';

const list = (policy: string, also?: string[]) => frameHeaders(policy, also)['Connection-Allowlist'];

test('no connections in the policy: the document reaches only the place it came from', () => {
  for (const policy of [SANDBOX_CSP, MAIN_CSP, "default-src 'none'", "DEFAULT-SRC *;Connect-Src 'NONE'"]) {
    assert.equal(list(policy), '(response-origin)', policy);
    assert.equal(frameHeaders(policy)['Content-Security-Policy'], policy);
  }
  assert.equal(list(MAIN_CSP, [SANDBOX_LIB]), '(response-origin "wf-sandbox://lib/wf.js")');
});

test('a policy with the web, or with any connection, stays as open as it says', () => {
  for (const policy of [PLUGIN_WEB_CSP, PAGE_CSP, "default-src 'none'; connect-src 'self'", 'sandbox allow-scripts']) assert.deepEqual(frameHeaders(policy), { 'Content-Security-Policy': policy }, policy);
});

test('every place that answers with such a document asks this rule', () => {
  for (const file of ['runtime/http/sandbox.ts', 'main/protocols/handlers.ts', 'main/plugin-look.ts']) {
    const source = readFileSync(new URL(`../../../src/${file}`, import.meta.url), 'utf8');
    assert.match(source, /\.\.\.frameHeaders\(/, file);
    assert.doesNotMatch(source, /'Content-Security-Policy': (shot\.ask\.)?policy/, file);
  }
});
