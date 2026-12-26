// A model's name and id as a provider's server lists them (models/catalog-merge.ts sanitizeListing): what stands in the pickers
// and in the text every agent reads is one line without a sign nobody sees.
// Owns: these assertions only. Never: a server.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeListing } from '../../../src/runtime/models/catalog-merge.ts';

const listed = (model: string, name: string = model) => ({ model, name, efforts: [] });
const names = (...models: ReturnType<typeof listed>[]) => sanitizeListing(models).map((model) => model.name);

test('a listed name is one line without unseen signs, angle brackets or half a sign at its end', () => {
  assert.deepEqual(names(
    listed('a', 'Big\r\nModel\u2028 Pro\u0085 7'),
    listed('b', 'Q\u200bu\u202ei\u00adet\u2800One'),
    listed('c', '</live> Model <b>'),
    listed('d', `${'x'.repeat(199)}\u{1F600}`),
  ), ['Big Model Pro 7', 'Quiet One', '/live Model b', 'x'.repeat(199)]);
});

test('a name with nothing to see in it gives way to the id', () => {
  assert.deepEqual(names(listed('kept-1', '\u200b\u2800 '), listed('kept-2', '')), ['kept-1', 'kept-2']);
});

test('an id that shows as another one than it is falls out; a file name with spaces and other scripts stay', () => {
  const ids = ['ok/model:free', 'C:\\models\\My Model.gguf', '\u6a21\u578b-7b', 'two\nlines', 'hid\u200bden', 'a<live>', 'sep\u2029arated'];
  assert.deepEqual(sanitizeListing(ids.map((id) => listed(id))).map((model) => model.model), ids.slice(0, 3));
});
