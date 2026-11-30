// docs/EXTERNAL_PROTOCOL.md's method table says what rpc.methods says (Einfach-Runde 2, point 20: one statement per method,
// the docs checked against it): every row names a method of the table; "devices" = every paired phone or browser (not a
// method for people only), "over https" = a `secure` method, "connector" = one with a connector variant.
// Owns: these assertions only. Never: writes the document.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { methodList } from '../../../src/runtime/rpc/handlers/rpc-methods.ts';

const DOC = readFileSync(new URL('../../../../../docs/EXTERNAL_PROTOCOL.md', import.meta.url), 'utf8');

/** The rows of the "Methods for chats" table: each named method with its Who cell. */
function rows(): Array<{ method: string; params: string; who: string }> {
  const section = DOC.slice(DOC.indexOf('## Methods for chats'), DOC.indexOf('## Levels'));
  return section.split('\n').filter((line) => line.startsWith('| `')).flatMap((line) => {
    const cells = line.split('|').map((cell) => cell.trim());
    return [...cells[1].matchAll(/`([a-zA-Z]+\.[a-zA-Z]+)`/g)].map((match) => ({ method: match[1], params: cells[2], who: cells[3] }));
  });
}

test('every key the table\'s Params column names is one the method\'s schema takes (point 21)', () => {
  const list = methodList(createHandlerTable()).methods;
  for (const { method, params } of rows()) {
    const shape = /`\{([^}`]*)\}`/.exec(params)?.[1];
    if (!shape) continue;
    const keys = shape.split(',').map((key) => key.trim().replace(/\?$/, '')).filter(Boolean);
    const properties = (list.find((entry) => entry.name === method)?.params.properties ?? {}) as Record<string, unknown>;
    for (const key of keys) assert.ok(key in properties, `${method}: ${key} is in its schema`);
  }
});

test('the method table of EXTERNAL_PROTOCOL.md matches rpc.methods', () => {
  const list = methodList(createHandlerTable()).methods;
  const found = rows();
  assert.ok(found.length >= 8, `the table was read (${found.length} rows)`);
  for (const { method, who } of found) {
    const info = list.find((entry) => entry.name === method);
    assert.ok(info, `${method} exists`);
    if (who.startsWith('Everyone')) continue;
    assert.equal(/\bdevices\b/.test(who), info!.agent !== 'none', `${method}: devices`);
    assert.equal(/over https/.test(who), info!.secure === true, `${method}: over https`);
    assert.equal(/connector/.test(who), info!.connector === true, `${method}: connector`);
  }
});
