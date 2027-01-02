// 3.1.184: the meeting screen's rules (ui/meeting/meeting-model.ts, meeting-sound.ts): who has a tile and in which order –
// on the PC holding the call and on one that joined it –, which shared screen takes the stage, how the grid lays out, the
// Meetings page's line of a room, and when the join and leave tones are due.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CallMember } from '../../../src/shared/model/call.ts';
import type { CallLiveState } from '../../../src/shared/model/call-live.ts';
import { gridColumns, gridLayout, invitedLine, meetingScene, notInLine, outsideLine, roomLine, shareKey, trackShares, whoIsIn, PHONE_MIN_HEIGHT, type MeetingInput } from '../../../src/ui/meeting/meeting-model.ts';
import { cueGate, meetingCue } from '../../../src/ui/meeting/meeting-sound.ts';

const NOW = 1_800_000_000_000;
const person = (name: string, device = 'PC'): CallMember => ({ kind: 'person', name, device });
const agent = (id: string, name: string): CallMember => ({ kind: 'agent', id, name });
const MEMBERS: CallMember[] = [agent('ag_ben', 'Ben'), agent('ag_ava', 'Ava'), person('Cleo'), person('Mia'), person('Mia', 'Pixel')];
const keyOf = (member: CallMember) => `leg:${member.name}`;
const STATE: Pick<CallLiveState, 'agents' | 'floor'> = {
  agents: [
    { agentId: 'ag_ben', name: 'Ben', role: 'listening', by: 'start', since: NOW },
    { agentId: 'ag_ava', name: 'Ava', role: 'in', by: 'start', since: NOW, speaking: true, working: true, doing: 'reading the calendar' },
  ],
};

const input = (over: Partial<MeetingInput<string>> = {}): MeetingInput<string> => ({
  members: MEMBERS, keyOf, state: STATE, joined: true, selfName: 'Mia', pictures: [], shareOrder: [], speakingPeople: new Set(), selfSpeaking: false, selfMuted: false, ...over,
});
const keys = (scene: ReturnType<typeof meetingScene>) => scene.tiles.map((tile) => tile.key);

test('this device\'s person first as "You" (its devices are one tile), then the people, then the agents in before those listening', () => {
  const scene = meetingScene(input());
  assert.deepEqual(keys(scene), ['person:human', 'person:leg:Cleo', 'agent:ag_ava', 'agent:ag_ben']);
  assert.deepEqual(scene.tiles.map((tile) => tile.name), ['You', 'Cleo', 'Ava', 'Ben']);
  assert.equal(scene.count, 4);
  assert.equal(scene.stage, undefined);
});

test('whom this device has no connection to is marked, never the person here', () => {
  const links = new Map([['leg:Cleo', 'failed' as const], ['human', 'connecting' as const]]);
  assert.deepEqual(meetingScene(input({ links })).tiles.map((tile) => tile.link), [undefined, 'failed', undefined, undefined]);
});

test('on the holder the live state adds speaking, listening and what an agent does', () => {
  const [, , ava, ben] = meetingScene(input()).tiles;
  assert.equal(ava.speaking, true);
  assert.equal(ava.listening, false);
  assert.match(ava.doing!, /reading the calendar/);
  assert.equal(ben.listening, true);
  assert.equal(ben.speaking, false);
  assert.equal(ben.doing, undefined);
});

test('a PC that joined has no live state: the same tiles from the roster, without the agents\' extras', () => {
  const scene = meetingScene(input({ state: undefined, speakingPeople: new Set(['leg:Cleo']) }));
  assert.deepEqual(keys(scene), ['person:human', 'person:leg:Cleo', 'agent:ag_ben', 'agent:ag_ava']);
  assert.ok(scene.tiles.filter((tile) => tile.kind === 'agent').every((tile) => !tile.speaking && !tile.listening && !tile.doing));
  assert.equal(scene.tiles[1].speaking, true, 'people are heard through peopleSpeaking on every PC');
});

test('not joined: nobody is "You"; the own name\'s tile stays a person tile', () => {
  const scene = meetingScene(input({ joined: false }));
  assert.deepEqual(keys(scene), ['person:leg:Cleo', 'person:leg:Mia', 'agent:ag_ava', 'agent:ag_ben']);
  assert.ok(scene.tiles.every((tile) => !tile.self));
});

test('joined before the roster names this device: its tile is there already, and only once after', () => {
  assert.deepEqual(keys(meetingScene(input({ members: [], state: undefined }))), ['person:human']);
  // the holder's own leg is keyed 'human' by tileKey
  const own = meetingScene(input({ selfName: 'You', keyOf: (member) => (member.name === 'Mia' ? 'human' : keyOf(member)) }));
  assert.deepEqual(keys(own).filter((key) => key.startsWith('person:')), ['person:human', 'person:leg:Cleo']);
});

test('whoever is heard here has a tile, also when the roster does not name them – joined or not', () => {
  const heard = [{ personId: 'leg:Cleo', name: 'Cleo' }, { personId: 'leg:laptop', name: 'laptop' }, { personId: 'leg:', name: '' }, { personId: 'guest:7', name: 'Kim', guest: true as const }];
  for (const joined of [true, false]) {
    const scene = meetingScene(input({ joined, heard, speakingPeople: new Set(['leg:laptop']) }));
    const people = scene.tiles.filter((tile) => tile.kind === 'person' && tile.name !== 'You' && tile.name !== 'Mia');
    assert.deepEqual(people.map((tile) => [tile.name, tile.speaking, tile.guest === true]), [['Cleo', false, false], ['laptop', true, false], ['Someone', false, false], ['Kim', false, true]]);
    assert.equal(scene.count, scene.tiles.length);
  }
});

test('this person\'s own other device, heard in the meeting, stays inside "You"', () => {
  const own = (name: string) => keys(meetingScene(input({ heard: [{ personId: `leg:${name}`, name }] }))).filter((key) => key.startsWith('person:'));
  assert.deepEqual(own('Mia'), ['person:human', 'person:leg:Cleo']);
  assert.deepEqual(own('Pixel'), ['person:human', 'person:leg:Cleo'], 'named by its device, on a PC without a profile name');
});

test('not in the meeting: the line beside Join says whom this device hears', () => {
  assert.equal(notInLine(0, [], []), undefined, 'an empty room needs no word');
  assert.equal(notInLine(3, [], []), 'You hear nobody here until you join');
  const sales = (...names: string[]) => names.map((name) => ({ name, chat: 'Sales' }));
  assert.equal(notInLine(3, [], sales('Cleo')), 'You hear Cleo from Sales, nobody from here');
  assert.equal(notInLine(0, [], sales('Cleo', 'Dan', 'Cleo')), 'You hear Cleo and Dan from Sales, nobody from here');
  assert.equal(notInLine(3, [], [...sales('Cleo', 'Dan', 'Kim'), { name: '', chat: 'Ops' }]), 'You hear Cleo, Dan and 2 more from other calls, nobody from here');
  assert.equal(notInLine(3, ['Cleo'], sales('Dan')), 'You still hear Cleo', 'never "nobody" while a sound of this meeting plays');
});

test('own mute marks only the own tile and silences its speaking ring', () => {
  const [self, cleo] = meetingScene(input({ selfMuted: true, selfSpeaking: true })).tiles;
  assert.equal(self.muted, true);
  assert.equal(self.speaking, false);
  assert.equal(cleo.muted, false);
  assert.equal(meetingScene(input({ selfSpeaking: true })).tiles[0].speaking, true);
});

test('a camera picture goes into its person\'s tile; the newest shared screen takes the stage, an older one is a tile', () => {
  const pictures = [
    { personId: 'leg:Cleo', kind: 'camera' as const, stream: 'cleo-cam' },
    { personId: 'leg:Cleo', kind: 'screen' as const, stream: 'cleo-screen' },
    { personId: 'human', kind: 'screen' as const, stream: 'my-screen' },
  ];
  const order = trackShares(trackShares([], [shareKey('leg:Cleo')]), [shareKey('human'), shareKey('leg:Cleo')]);
  assert.deepEqual(order, ['screen:leg:Cleo', 'screen:human'], 'a share keeps its place, a new one goes last');
  const scene = meetingScene(input({ pictures, shareOrder: order }));
  assert.equal(scene.stage?.key, 'screen:human');
  assert.equal(scene.stage?.name, 'Your screen');
  assert.deepEqual(keys(scene), ['person:human', 'person:leg:Cleo', 'screen:leg:Cleo', 'agent:ag_ava', 'agent:ag_ben']);
  assert.equal(scene.tiles[1].stream, 'cleo-cam');
  assert.equal(scene.tiles[2].name, 'Cleo\'s screen');
  assert.equal(scene.count, 4, 'screens are not people');
  assert.deepEqual(trackShares(order, [shareKey('human')]), ['screen:human'], 'a stopped share leaves');
});

test('cameras stay on the tiles of their people while a shared screen takes the stage', () => {
  const pictures = [
    { personId: 'leg:Cleo', kind: 'camera' as const, stream: 'cleo-cam' },
    { personId: 'human', kind: 'camera' as const, stream: 'my-cam' },
    { personId: 'leg:Cleo', kind: 'screen' as const, stream: 'cleo-screen' },
  ];
  const scene = meetingScene(input({ pictures, shareOrder: [shareKey('leg:Cleo')] }));
  assert.deepEqual(scene.tiles.flatMap((tile) => tile.stream ?? []).sort(), ['cleo-cam', 'my-cam']);
  assert.equal(scene.stage?.stream, 'cleo-screen');
});

test('columns by tile count: PC 1 · 2 · 3 · 4, a phone 1 or 2', () => {
  assert.deepEqual([1, 2, 4, 5, 9, 10, 20].map((n) => gridColumns(n, false)), [1, 2, 2, 3, 3, 4, 4]);
  assert.deepEqual([1, 2, 3, 6].map((n) => gridColumns(n, true)), [1, 1, 2, 2]);
});

test('the grid is as large as the stage lets all tiles be: 16:9 on a PC, never past either side', () => {
  for (const count of [1, 2, 3, 4, 5, 9, 10, 17]) {
    for (const [width, height] of [[1200, 600], [500, 700], [900, 200]]) {
      const grid = gridLayout(count, width, height, false);
      const rows = Math.ceil(count / grid.columns);
      assert.ok(grid.columns * grid.width + 8 * (grid.columns - 1) <= width, `width ${count} ${width}x${height}`);
      assert.ok(rows * grid.height + 8 * (rows - 1) <= height, `height ${count} ${width}x${height}`);
      assert.ok(Math.abs(grid.width * 9 / 16 - grid.height) <= 1);
    }
  }
  assert.deepEqual(gridLayout(1, 1600, 900, false), { columns: 1, width: 1600, height: 900 });
  assert.deepEqual(gridLayout(4, 1608, 908, false), { columns: 2, width: 800, height: 450 });
});

test('on a phone tiles fill the width, at most 4:5 tall, squat to fit and the stage scrolls below the smallest height', () => {
  assert.deepEqual(gridLayout(2, 400, 1200, true), { columns: 1, width: 400, height: 500 });
  assert.deepEqual(gridLayout(4, 408, 408, true), { columns: 2, width: 200, height: 200 });
  assert.equal(gridLayout(10, 408, 400, true).height, PHONE_MIN_HEIGHT);
});

test('a room\'s line: how many are in, each once, or nobody', () => {
  const who = whoIsIn(MEMBERS, keyOf);
  assert.deepEqual(who.map((one) => one.name), ['Ben', 'Ava', 'Cleo', 'Mia']);
  assert.equal(roomLine(who.length), '4 here', 'Mia on two devices counts once');
  assert.equal(roomLine(1), '1 here');
  assert.equal(roomLine(0), 'Nobody here');
  assert.equal(invitedLine(['You', 'Ben', 'Ava']), 'Invited: You, Ben, Ava');
  assert.equal(invitedLine(['You', 'Ben', 'Ava', 'Cleo', 'Mia']), 'Invited: You, Ben, Ava, Cleo, Mia');
  assert.equal(invitedLine(['You', 'Ben', 'Ava', 'Cleo', 'Mia', 'Tom']), 'Invited: You, Ben, Ava, Cleo and 2 more');
  assert.equal(invitedLine([]), 'Only invited');
});

test('the tones: none at first sight or for the own person, join wins over leave', () => {
  const set = (...ids: string[]) => new Set(ids);
  assert.equal(meetingCue(null, set('a'), 'human'), null);
  assert.equal(meetingCue(set('a'), set('a', 'human'), 'human'), null);
  assert.equal(meetingCue(set('a'), set('a', 'b'), 'human'), 'join');
  assert.equal(meetingCue(set('a', 'b'), set('a'), 'human'), 'leave');
  assert.equal(meetingCue(set('a'), set('b'), 'human'), 'join');
  assert.equal(meetingCue(set('a'), set('a'), 'human'), null);
});

test('at most one tone a second', () => {
  const gate = cueGate();
  assert.deepEqual([0, 100, 999, 1000, 1500, 2100].map((at) => gate(at)), [true, false, false, true, false, true]);
});

test('guests are tiles like everybody, marked, after the people; who is muted shows; a guest\'s screen takes the stage', () => {
  const guest = { id: 'guest:jo', name: 'Mia' }; // the name of a member: still a tile of its own
  const scene = meetingScene(input({ guests: [guest], mutedPeople: new Set(['guest:jo']), speakingPeople: new Set(['leg:Cleo']), pictures: [{ personId: 'guest:jo', kind: 'camera', stream: 'cam' }] }));
  assert.deepEqual(keys(scene).slice(0, 3), ['person:human', 'person:leg:Cleo', 'person:guest:jo']);
  assert.deepEqual(scene.tiles.slice(0, 3).map((tile) => [tile.guest, tile.muted, tile.speaking, tile.stream]), [[undefined, false, false, undefined], [undefined, false, true, undefined], [true, true, false, 'cam']]);
  assert.equal(scene.count, 5);
  const shared = meetingScene(input({ guests: [guest], shareOrder: [shareKey('guest:jo')], pictures: [{ personId: 'guest:jo', kind: 'screen', stream: 'scr' }] }));
  assert.equal(shared.stage?.stream, 'scr');
  assert.deepEqual([shared.stage?.name, shared.stage?.guest], ['Mia\'s screen', true], 'and is not taken for the member\'s');
  const two = meetingScene(input({ guests: [guest], shareOrder: [shareKey('guest:jo'), shareKey('leg:Cleo')], pictures: [{ personId: 'guest:jo', kind: 'screen', stream: 'scr' }, { personId: 'leg:Cleo', kind: 'screen', stream: 'hers' }] }));
  assert.equal(two.stage?.guest, undefined);
  assert.equal(two.tiles.find((tile) => tile.kind === 'screen')?.guest, true);
});

test('the picture of an outside meeting takes the stage only while no member shares', () => {
  const teams = { personId: 'leg:Teams', kind: 'screen' as const, stream: 'teams', outside: 'Microsoft Teams' };
  assert.equal(meetingScene(input({ shareOrder: [shareKey('leg:Teams')], pictures: [teams] })).stage?.stream, 'teams');
  const both = meetingScene(input({ shareOrder: [shareKey('leg:Cleo'), shareKey('leg:Teams')], pictures: [teams, { personId: 'leg:Cleo', kind: 'screen', stream: 'hers' }] }));
  assert.equal(both.stage?.stream, 'hers', 'also when the meeting came later');
});

test('a call whose seat is not in the outside meeting offers the link; one waiting at the door does not', () => {
  const line = (outside: string, service?: string) => ({ meta: { status: { type: 'note' as const, text: outside, details: { callId: 'c1', outside, service } } } });
  assert.deepEqual(outsideLine([line('refused')], 'c1'), { text: 'refused', open: true, act: 'Try again' });
  for (const phase of ['signin', 'passcode', 'robot', 'person']) assert.equal(outsideLine([line(phase)], 'c1')?.act, 'Finish joining', phase);
  assert.deepEqual(outsideLine([line('refused'), line('joining')], 'c1'), { text: 'joining', open: false });
  assert.deepEqual(outsideLine([line('refused'), line('waiting')], 'c1'), { text: 'waiting', open: false });
  assert.equal(outsideLine([line('refused')], 'c2'), undefined);
  assert.equal(outsideLine([line('refused', 'zoom')], 'c1', 'meet'), undefined);
  assert.equal(outsideLine([line('refused', 'zoom')], 'c1', 'zoom')?.open, true);
  // A person's own seat: its line is theirs alone, and stays although another PC's seat brought the call in later.
  const own = { meta: { status: { type: 'note', text: 'Ben: signin', details: { callId: 'c1', outside: 'signin', service: 'meet', pc: 'dev_ben' } } } } as never;
  const inside = (pc?: string) => ({ meta: { status: { type: 'note', text: 'in', details: { callId: 'c1', device: { participant: 'device:outside', ...(pc ? { pc } : {}) } } } } }) as never;
  assert.equal(outsideLine([own], 'c1', 'meet', 'dev_ben')?.act, 'Finish joining');
  assert.equal(outsideLine([own], 'c1', 'meet', 'dev_anna'), undefined, 'nobody else gets the button for his seat');
  assert.equal(outsideLine([own, inside()], 'c1', 'meet', 'dev_ben')?.act, 'Finish joining');
  assert.equal(outsideLine([own, inside('dev_ben')], 'c1', 'meet', 'dev_ben'), undefined);
  assert.equal(outsideLine([line('refused'), inside()], 'c1', undefined, 'dev_ben'), undefined, 'the call is in after all');
});
