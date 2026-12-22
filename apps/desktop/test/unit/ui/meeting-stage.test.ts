// What the app's meeting screen and the guest page in the browser draw together (ui/meeting/stage.ts): the live chat says
// who wrote a line – a guest is never taken for the member of the same name –, its log follows the newest line, and a
// guest's shared screen is marked. The real components, over a small DOM stand-in.
// Owns: these assertions. Never: who is here (meeting-model.test.ts), the layout, the session.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { BigScreen, LiveChat, Tile, type LiveLine, type StageTile } from '../../../src/ui/meeting/stage.ts';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';

Object.assign(globalThis, { document: tinyDocument });

/** Draws into `root`, its effects included. */
function draw(what: ComponentChild, root = new Node('main')): Node {
  void act(() => { render(what, root as never); });
  return root;
}
const texts = (root: Node, localName: string) => root.all(localName).map((node) => node.textContent);
const chat = (lines: LiveLine[]) => h(LiveChat, { lines, empty: 'Nobody wrote', max: 100, send: () => true });
const line = (key: number, from: string, name: string, over: Partial<LiveLine> = {}): LiveLine => ({ key: String(key), from, name, text: `line ${key}`, own: false, ...over });

test('the live chat groups lines by who sent them, not by name: a guest called like a member is a guest', () => {
  const root = draw(chat([
    line(1, 'host-person', 'Ada'), line(2, 'host-person', 'Ada'),
    line(3, 'guest-one', 'Ada', { guest: true }), line(4, 'guest-one', 'Ada', { guest: true }),
    line(5, 'guest-two', 'Ada', { guest: true }), line(6, 'host-person', 'Ada'),
  ]));
  assert.deepEqual(texts(root, 'p'), ['Adaline 1', 'line 2', 'Ada · Guestline 3', 'line 4', 'Ada · Guestline 5', 'Adaline 6']);
});

test('lines of an older host carry no sender: a new name starts a new group, and own lines have none', () => {
  const root = draw(chat([line(1, '', 'Host'), line(2, '', 'Host'), line(3, '', 'Guest · Jo'), line(4, 'me', 'Kim', { own: true })]));
  assert.deepEqual(texts(root, 'p'), ['Hostline 1', 'line 2', 'Guest · Joline 3', 'line 4']);
});

test('the log follows the newest line, also once it is full and every new line drops an old one', () => {
  const lines = Array.from({ length: 201 }, (_, n) => line(n, 'host-person', 'Ada'));
  const root = draw(chat(lines.slice(0, 200)));
  const log = root.all('div').find((node) => node.attributes.role === 'log')!;
  log.scrollHeight = 9_000;
  draw(chat(lines.slice(1)), root);
  assert.equal(log.scrollTop, 9_000);
  log.scrollTop = 4_000; // reading further up: drawing the same lines again moves nothing
  draw(chat(lines.slice(1)), root);
  assert.equal(log.scrollTop, 4_000);
});

const screen = (over: Partial<StageTile> = {}): StageTile => ({ key: 'screen:guest:jo', kind: 'screen', id: 'guest:jo', name: 'Ada\'s screen', self: false, speaking: false, muted: false, listening: false, ...over });
const look = { icon: () => null, face: () => null };

test('a guest\'s shared screen says so, large and in the strip; a member\'s does not', () => {
  const words = (root: Node) => root.all('span').filter((node) => node.attributes.class === 'meeting-ai').map((node) => node.textContent);
  assert.deepEqual(words(draw(h(BigScreen, { tile: screen({ guest: true }) }))), ['Guest']);
  assert.deepEqual(words(draw(h(BigScreen, { tile: screen() }))), []);
  assert.deepEqual(words(draw(h(Tile, { tile: screen({ guest: true }), face: 48, look }))), ['Guest']);
});

test('a tile without a connection says so, also over the last picture', () => {
  const person = (over: Partial<StageTile>) => draw(h(Tile, { tile: screen({ kind: 'person', name: 'Jo', guest: true, ...over }), face: 48, look }));
  const said = (root: Node) => root.all('span').filter((node) => String(node.attributes.class).includes('meeting-link')).map((node) => node.textContent);
  assert.deepEqual(said(person({ link: 'connecting' })), ['Connecting…']);
  const failed = person({ link: 'failed' });
  assert.deepEqual(said(failed), ['No connection. Trying again…']);
  assert.match(String(failed.all('li')[0]!.attributes['aria-label']), /No connection/);
  assert.deepEqual(said(person({})), []);
});

test('Remove is on a guest\'s own tile, not on their screen', () => {
  const removable = (tile: StageTile) => texts(draw(h(Tile, { tile, face: 48, look, onRemove() {} })), 'button').length;
  assert.equal(removable(screen({ key: 'person:guest:jo', kind: 'person', name: 'Ada', guest: true })), 1);
  assert.equal(removable(screen({ guest: true })), 0);
});
