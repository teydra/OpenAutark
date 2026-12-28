// The reminder does not turn a question or talk about the feature into an order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moonOrder } from '../../../src/runtime/context/moon-order.ts';
import { lineText } from '../../../src/runtime/calls/live/delta-render.ts';

test('named screen orders keep their route, also in a live call; mentions do not', () => {
  for (const text of ['Moonwalk, click Next', 'Mit Moonwalk bitte öffne die Einstellungen', 'Use Moonwork to tap Details']) {
    assert.match(moonOrder(text), /browser\.moonwalk or phone\.moonwalk/);
    const line = lineText({ who: 'person', text, at: 1, name: 'A' }, { selfName: 'B', role: 'in', person: 'A', time: String });
    assert.ok(line.endsWith(moonOrder(text)));
  }
  for (const text of ['Do you use Moonwalk?', 'Nutzt du Moonwalk?', 'Moonwalk is slow', 'What is Moonwalk?', 'Moonwalk', 'Explain Moonwalk', 'Do not use Moonwalk to click Next']) {
    assert.equal(moonOrder(text), '');
  }
});
