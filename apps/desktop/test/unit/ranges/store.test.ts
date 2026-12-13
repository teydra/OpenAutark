// The standalone synthetic tables of the tagged history: what is written comes back.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { applyRangeSchema } from './schema.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { RangeRepo } from '../../../src/runtime/store/ranges.ts';
import type { Range } from '../../../src/shared/model/ranges.ts';

test('production migrations do not create the held range index', () => {
  const db = new Db(':memory:');
  migrate(db);
  assert.deepEqual(db.all("SELECT name FROM sqlite_schema WHERE name IN ('ranges', 'tags', 'tag_examples')"), []);
});

test('a range, its tags and its examples come back as they were written, and go together', () => {
  const db = new Db(':memory:');
  migrate(db);
  applyRangeSchema(db);
  const repo = new RangeRepo(db);
  const range: Range = {
    id: 'ep_1', stream: 'agent:ag_alpha', fromItem: 'ri_1', toItem: 'ri_2', tFrom: 10, tTo: 20, by: 'Alpha', agentId: 'ag_alpha',
    kind: 'result', tags: ['mosaics'], keywords: ['grout'], gist: 'Shaped the clay pawns', scope: 'company', origins: [], closed: false, size: 2,
  };
  assert.deepEqual(repo.save(range), range);
  assert.deepEqual(repo.list('agent:ag_alpha'), [range]);
  assert.equal(repo.save({ ...range, gist: '' }).gist, 'Shaped the clay pawns', 'an empty gist keeps the stored one');
  assert.deepEqual(repo.open('agent:ag_alpha', {}), range);
  assert.equal(repo.open('agent:ag_alpha', { before: 20 }), undefined);
  assert.equal(repo.open('agent:ag_alpha', { since: 21 }), undefined);
  repo.close('ep_1');
  assert.equal(repo.open('agent:ag_alpha', {}), undefined);

  const tag = { name: 'mosaics', kind: 'topic' as const, aliases: ['tilework'], uses: 2, scope: 'company' as const };
  repo.saveTag('mosaics', tag, 5);
  assert.deepEqual(repo.tags('company'), [tag]);

  repo.addExample('ep_1', 'mosaic grout sample', 30, 2);
  repo.addExample('ep_1', 'blue ceramic wedge', 31, 2);
  repo.addExample('ep_1', 'paper pear pattern', 32, 2);
  assert.deepEqual(repo.examples('company', 8).map((one) => one.words), ['paper pear pattern', 'blue ceramic wedge'], 'only the newest are kept');

  repo.save({ ...range, id: 'ep_private', stream: 'agent:ag_beta', scope: 'user:1' });
  repo.addExample('ep_private', 'closed drawer glaze sample', 33, 2);
  assert.deepEqual(repo.examples('company', 8).map((one) => one.words), ['paper pear pattern', 'blue ceramic wedge']);
  assert.ok(repo.examples('user:1', 8).some((one) => one.words === 'closed drawer glaze sample'));

  assert.equal(repo.removeStream('agent:ag_alpha'), 1);
  assert.equal(repo.get('ep_1'), undefined);
  assert.deepEqual(repo.examples('company', 8), []);
});

test('Forget takes the ranges, tags and examples whose words match', () => {
  const db = new Db(':memory:');
  migrate(db);
  applyRangeSchema(db);
  const repo = new RangeRepo(db);
  const range = (id: string, gist: string): Range => ({
    id, stream: 'agent:ag_alpha', fromItem: 'ri_1', toItem: 'ri_1', tFrom: 1, tTo: 1, by: 'Alpha', kind: 'fact', tags: [], keywords: [],
    gist, scope: 'company', origins: [], closed: true, size: 1,
  });
  repo.save(range('ep_1', 'the puzzle has a missing tile'));
  repo.save(range('ep_2', 'the board is folded'));
  repo.saveTag('puzzle', { name: 'puzzle', kind: 'topic', aliases: [], uses: 1, scope: 'company' }, 1);
  assert.equal(repo.forget((words) => words.includes('puzzle')), 1);
  assert.deepEqual(repo.list('agent:ag_alpha').map((one) => one.id), ['ep_2']);
  assert.deepEqual(repo.tags('company'), []);
});
