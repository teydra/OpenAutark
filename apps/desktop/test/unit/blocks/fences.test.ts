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

test('a sentence that names the fence keeps its rest', () => {
  const inline = `An agent writes ${F}app at the start of a line, and an app stands there.\n\nMy question: does it also work in a task?`;
  assert.equal(elideApps(inline), inline);
  const quoted = `The mark \`${F}app\` opens it and ${F} closes it.\nSecond line.`;
  assert.equal(elideApps(quoted), quoted);
  const oneLine = `${F}app stands here, closed by ${F} in the same line.\nSecond line.`;
  assert.equal(elideApps(oneLine), oneLine);
});

test('a real mini-app is still shortened to its title, and the text around it stays', () => {
  assert.equal(elideApps(APP), '[mini-app "Plan"]');
  assert.equal(elideApps(`Before.\n${APP}\nAfter.`), 'Before.\n[mini-app "Plan"]\nAfter.');
  assert.equal(elideApps(`I name ${F}app first.\n\n${APP}\n\nThen ${F}app again.\nEnd.`), `I name ${F}app first.\n\n[mini-app "Plan"]\n\nThen ${F}app again.\nEnd.`);
  assert.equal(elideApps(`One\r\n${APP.replaceAll('\n', '\r\n')}\r\nTwo`), 'One\r\n[mini-app "Plan"]\r\nTwo');
  assert.equal(elideApps(`${F}app\n<b>cut off while it was written`), '[mini-app]', 'never closed: to the end, as before');
  assert.equal(elideApps(`~~~~wf-app title="T"\n<b>${F}</b>\n${F}\n~~~~\nrest`), '[mini-app "T"]\nrest', 'another mark inside does not close it');
});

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

test('a very long line costs its length, not its square', () => {
  const long = 400_000;
  const started = performance.now();
  for (const body of [`app${F}app\n${F}${' '.repeat(long)}`, `${'~'.repeat(long)}app`, `${F}app ${' '.repeat(long)}`]) {
    appFences(body);
    parseMessage(body);
  }
  assert.ok(performance.now() - started < 5000, `took ${Math.round(performance.now() - started)} ms`);
});

test('the key finder takes the same: only a closed mini-app keeps its own', () => {
  const key = ['AIza', 'x1Q9'.repeat(8)].join(''); // Google-shaped, assembled at run time
  assert.deepEqual(findKeys(`${F}app\n${key}\n${F}`), []);
  assert.deepEqual(findKeys(`${F}app\n${key}`).map((found) => found.value), [key]);
  const named = `Write ${F}app at the start.\n${key}\nand ${F} at the end.`;
  assert.deepEqual(appRanges(named), []);
  assert.deepEqual(findKeys(named).map((found) => found.value), [key]);
});
