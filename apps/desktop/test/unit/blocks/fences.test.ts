// 25.12.2026: a line that named the mini-app fence inside a sentence reached the reading agent cut off there, while the
// screen showed all of it (shared/blocks/fences.ts; read by runtime/context/render.ts and shared/secrets/token-patterns.ts).
// Owns: these assertions – the screen, the agents' lines and the key finder see the same mini-apps. Never: real keys.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appFences, elideApps } from '../../../src/shared/blocks/fences.ts';
import { parseMessage } from '../../../src/shared/blocks/parse.ts';
import { appRanges, findKeys } from '../../../src/shared/secrets/token-patterns.ts';

const F = '```';
const APP = `${F}app title="Plan" expand\n<b>${'x'.repeat(40)}</b>\n${F}`;

test('it finds the mini-apps the screen shows, no other', () => {
  const bodies = [
    APP, `a ${APP}`, `a\n${APP}\n${APP}\nb`, `  ${APP}`, `${F}App\nx\n${F}`, `${F}application\nx\n${F}`, `${F}md\n${APP}`, `${F}${F}md\n${APP}\n${F}${F}\nz`,
    `${F}app\nx`, `${F}app`, `${F}app x${F}`, `~~~app\n${F}\n~~~`, `${F}js\nconst a = 1;\n${F}\n${APP}`, `x ${F}app\ny\n${F}\nz`, `a\r${F}app\rb\r${F}\rc`, 'an app', '', `${F}\u00a0app title="T"\n<b>x</b>\n${F}\nrest`,
  ];
  for (const body of bodies) {
    const shown = parseMessage(body).flatMap((part) => (part.kind === 'app' ? [part.closed] : []));
    assert.deepEqual(appFences(body).map((fence) => fence.closed), shown, JSON.stringify(body));
    for (const { from, to } of appFences(body)) assert.match(body.slice(from, to), /^(```|~~~)/);
  }
});
