// distinctLooks: agents of one org get different looks – free colors by creation order, a
// second letter when initials still collide; chosen colors, images and emoji are kept.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { avatarInitials, avatarPaletteIndex, distinctLooks } from '../../../src/shared/text/avatar-looks.ts';
import type { LookInput } from '../../../src/shared/text/avatar-looks.ts';

function agent(id: string, name: string, createdAt: number, avatar?: LookInput['avatar']): LookInput {
  return { id, name, createdAt, avatar: avatar ?? { kind: 'initials', value: avatarInitials(name), color: avatarPaletteIndex(id) } };
}

/** Ids whose hash colors are all the same (the collision the review found). */
function collidingIds(count: number): string[] {
  const target = avatarPaletteIndex('ag_seed');
  const ids: string[] = [];
  for (let i = 0; ids.length < count; i++) if (avatarPaletteIndex(`ag_${i}`) === target) ids.push(`ag_${i}`);
  return ids;
}

test('agents with the same initial get different colors even when their hash colors collide', () => {
  const [a, b, c] = collidingIds(3);
  const looks = distinctLooks([agent(a, 'Mira', 1), agent(b, 'Max', 2), agent(c, 'Mona', 3)]);
  const colors = [a, b, c].map((id) => looks.get(id)!.color);
  assert.equal(new Set(colors).size, 3);
  assert.equal(colors[0], avatarPaletteIndex(a), 'the first agent keeps its own color');
});

test('stable: earlier agents keep their look when later ones are hired; input order does not matter', () => {
  const [a, b, c] = collidingIds(3);
  const first = distinctLooks([agent(a, 'Mira', 1), agent(b, 'Max', 2)]);
  const later = distinctLooks([agent(c, 'Mona', 3), agent(b, 'Max', 2), agent(a, 'Mira', 1)]);
  assert.deepEqual(later.get(a), first.get(a));
  assert.deepEqual(later.get(b), first.get(b));
});
