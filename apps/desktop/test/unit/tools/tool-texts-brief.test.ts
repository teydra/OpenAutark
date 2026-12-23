// KI-Runde 17.11.2026 (package T, contract 6.4): what the tool texts carry for a brief and for the one-line list –
// phone.say opens with the ask, phone.key names the app phone's keys with notifications, a note from a part wakes its
// origin for a whole turn, a part's brief names what it carries and its model the piece, tasks take an effort and no
// model (Quests round 20.11.2026: with for; tasks.save now, which tasks.add and tasks.update reach), `at` is the person's
// time – work among agents starts now –, what only the person can answer goes to them as an ask on the work, one
// tasks.save carries words, owner, wait and the end; caps: a brief 12,000, a result 4,000.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import { splitTools } from '../../../src/runtime/tools/builtin/agents-split.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { purpose as brief } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { validate } from '../../../src/runtime/tools/validate.ts';
import { SPLIT_LIMITS } from '../../../src/shared/model/splits.ts';
import type { ToolDef } from '../../../src/runtime/tools/types.ts';

const byName = new Map<string, ToolDef>([...phoneTools({} as never), ...splitTools, ...taskTools].map((tool) => [tool.name, tool]));
const def = (name: string) => byName.get(name)!;
const prop = (name: string, key: string) => (def(name).inputSchema as { properties: Record<string, Record<string, unknown>> }).properties[key];
const props = (name: string) => Object.keys((def(name).inputSchema as { properties: Record<string, unknown> }).properties);

test('phone: the one-line list carries the ask and the notification key', () => {
  assert.match(brief(def('phone.say').description), /^Asks the person on their phone, or shows them a line there, in the Autark app's bubble/); // the ask opens the one-liner
  assert.match(brief(def('phone.act').description), /^Acts on the phone's screen: tap, swipe, type into the focused field or press a key\./);
  assert.match(def('phone.act').description, /press takes back, home, recents, enter, wakeup \(.*\) and lock \(.*\); on the phone with the Autark app also wake \(.*\), show \(.*\), notifications \(the shade with fresh messages and codes, which phone\.ui_tree then reads\) and quick_settings/);
  const key = String(prop('phone.act', 'key').description); // 3.1.58: why the cover is there, and the two ways it ends
  assert.match(key, /The phone may lie in public/);
  assert.match(key, /the person at the phone and wants it, show takes the cover off.*nobody there, I press lock once my work is done/);
  assert.match(brief(def('phone.ui_tree').description), /^Reads the phone's screen/);
});

test('splits: a note from a part wakes the origin for a whole turn; the brief names what it carries; a part runs on my model; 12,000 characters', () => {
  assert.match(def('agents.split_tell').description, /Without end it is a note that wakes my origin for a whole turn, or ends its wait/);
  assert.match(def('agents.split_tell').description, /"wake" wakes my origin now, .* "quiet" leaves it for its next step or turn/); // 22.12.2026: the part chooses
  assert.match(def('agents.split').description, /twelve pieces are twelve parts, not three with four each/);
  assert.match(def('agents.split').description, /Each comes back on its own when done: it wakes me or is there at my next step/);
  const part = (prop('agents.split', 'parts') as { items: { properties: Record<string, { description?: string; maxLength?: number }> } }).items.properties;
  assert.match(String(part.brief.description), /for whom and why, what good looks like, what is known and decided, how it checks its result itself/);
  assert.equal(part.needs, undefined);
  assert.equal(part.model.description, "A model by name or family; default mine. As little as does this part's hardest step well.");
  assert.equal(SPLIT_LIMITS.briefChars, 12_000);
  assert.equal(part.brief.maxLength, 12_000);
});

test('tasks: an effort and no model on tasks.save; at is when it happens; one save carries words, owner, wait and the end', () => {
  const name = 'tasks.save'; // tasks.add and tasks.update reach it (its replaces)
  assert.ok(!props(name).includes('model') && props(name).includes('effort'), name);
  assert.match(String(prop(name, 'at').description), /^When it happens: a person gets one notice then and does it, an agent is woken for it then; work that starts now has none/, name); // FIXREAL 1
  assert.match(String(prop(name, 'at').description), /A time I set on my own to-do comes back to me then as a note I wrote myself\./, name); // 20.12.2026: no second timer system (tasks/due.ts wakeNote)
  assert.ok(!props(name).includes('dueAt'), name);
  assert.match(String(prop(name, 'quest').description), /"new": this item is itself the quest, its title the goal, and its to-dos follow with quest: <its id>/); // FIXREAL 2
  assert.match(def(name).description, /What only the person can answer I put to them here too \(ask\), so the question and its answer stay with the work\./); // FIXREAL2 4 (REAL-2: six questions, nothing stored)
  assert.ok(validate({ title: 'x', model: 'cheap' }, def(name).inputSchema).length > 0, 'a model is refused');
  for (const key of ['for', 'status', 'waiting', 'result', 'quest', 'after']) assert.ok(props(name).includes(key), key);
  assert.match(def(name).description, /I change it the moment it stops being true/);
  assert.equal(prop(name, 'result').maxLength, 4_000);
});
