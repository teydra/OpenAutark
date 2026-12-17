// Round 77 C+D: the outline's tap point stays inside its rectangle, and a hold-only control is not a tap.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { centreOf, parseDump, renderDump } from '../../../src/runtime/phone/uiautomator.ts';

const outline = (xml: string) => renderDump(parseDump(xml)).text;

test('C: the centre of a thin or clipped target lies inside it (right and bottom are exclusive)', () => {
  assert.deepEqual(centreOf([10, 20, 11, 21]), { x: 10, y: 20 });
  assert.deepEqual(centreOf([-1, -1, 0, 0]), { x: -1, y: -1 });
  assert.equal(outline('<node text="Edge" clickable="true" bounds="[10,20][11,21]"/>'), '- View "Edge" (tap) @10,20');
});

test('C: ordinary centres are unchanged', () => {
  assert.deepEqual(centreOf([0, 0, 40, 60]), { x: 20, y: 30 });
  assert.deepEqual(centreOf([0, 0, 41, 61]), { x: 21, y: 31 });
  assert.equal(outline('<node text="Go" clickable="true" bounds="[0,0][40,60]"/>'), '- View "Go" (tap) @20,30');
});

test('D: a hold-only control keeps its row and label but is not advertised as a tap', () => {
  const text = outline('<node text="Details" clickable="false" long-clickable="true"/>');
  assert.match(text, /"Details"/);
  assert.doesNotMatch(text, /\(tap\)/);
  assert.match(text, /\(hold\)/);
});

test('D: controls that support both gestures, or only a tap, still say tap', () => {
  assert.equal(outline('<node text="Both" clickable="true" long-clickable="true"/>'), '- View "Both" (tap)');
  assert.equal(outline('<node text="Tap" clickable="true" long-clickable="false"/>'), '- View "Tap" (tap)');
  assert.equal(parseDump('<node text="Hold" long-clickable="true"/>')[0].clickable, undefined);
});
