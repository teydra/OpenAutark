// The speaker affects only playback in this tab, including voices which arrive after the button was pressed.
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { browserMedia } from '../../../src/ui/meeting/guest-browser.ts';
import { GuestRoom } from '../../../src/ui/meeting/guest-room.ts';

function guest(t: TestContext, volume: 'works' | 'ignored' | 'throws' = 'works') {
  const players: Player[] = [];
  class Player {
    muted = false;
    level = 1;
    plays = 0;
    paused = false;
    source: MediaStream | null = null;
    attached: number[] = [];
    get volume() { return this.level; }
    set volume(next: number) {
      if (volume === 'throws') throw new Error('device only');
      if (volume === 'works') this.level = next;
    }
    get srcObject() { return this.source; }
    set srcObject(next: MediaStream | null) {
      this.source = next;
      if (next) {
        this.attached.push(this.muted ? 0 : this.level);
        if (!players.includes(this)) players.push(this);
      }
    }
    async play() { this.plays++; this.paused = false; }
  }
  const before = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  Object.defineProperty(globalThis, 'Audio', { value: Player, configurable: true });
  const media = browserMedia();
  const room = new GuestRoom(media, () => undefined, () => assert.fail('nobody joins here'));
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'Audio', before); else Reflect.deleteProperty(globalThis, 'Audio');
    room.leave();
  });
  const play = (key: string) => media.play(key, {} as MediaStream);
  return { players, room, play, media };
}

test('speaker volume follows people, agent sound and replacements without changing the microphone', async (t) => {
  const { room, play, players, media } = guest(t);
  assert.equal(room.adjustable, true);
  play('Kim');
  room.setVolume(35);
  play('Kim voice');
  assert.deepEqual(players.map(p => p.level), [0.35, 0.35]);
  assert.deepEqual(players[1].attached, [0.35], 'no first burst at full volume');
  room.toggleSpeaker();
  assert.equal(room.state.volume, 0);
  assert.equal(room.state.muted, false);
  await room.toggleMute();
  play('Kim');
  media.play('Kim voice', null);
  play('Kim voice');
  play('Jo');
  assert.equal(players[1].source, null);
  assert.deepEqual(players.map(p => p.attached), [[1, 0], [0.35], [0], [0]]);
  assert.ok(players.every(p => p.muted));
  players[0].paused = true;
  room.toggleSpeaker();
  assert.equal(room.state.muted, true);
  assert.equal(players[0].paused, false, 'a tap starts a blocked player again');
  assert.deepEqual(players.map(p => p.muted ? 0 : p.volume), [0.35, 0, 0.35, 0.35]);
  room.setVolume(0);
  room.leave();
  assert.ok(players.every(p => !p.source));
  play('after rejoin');
  assert.deepEqual(players.at(-1)?.attached, [0]);
  room.toggleSpeaker();
  assert.equal(players.at(-1)?.volume, 0.35);
  media.close();
});

for (const mode of ['ignored', 'throws'] as const) {
  test(`device-only volume (${mode}): mute still works before joining and after another voice arrives`, (t) => {
    const { room, players, play } = guest(t, mode);
    assert.equal(room.adjustable, false);
    room.toggleSpeaker();
    play('Sam');
    play('Sam voice');
    assert.deepEqual(players.map(p => p.attached), [[0], [0]]);
    room.toggleSpeaker();
    assert.ok(players.every(p => !p.muted && p.volume === 1));
  });
}
