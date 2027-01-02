// Where a message's picture or recording shows from (ui/chat/shown-url.ts, 25.12.2026): up to PREVIEW_MAX from the loaded
// file, a larger one from its own address, and what its chip says where it has none. The choice and the words run plain; the
// hook runs over a state array and stood-in reads, no DOM.
// Owns: these assertions only. Never: plays or draws anything (test/ui/large-media-window.test.mjs does).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import { chipWhy, ownAddress, PICTURE_MAX, type ShownKind } from '../../../src/ui/chat/shown-url.ts';
import { notShownWhy, PREVIEW_MAX } from '../../../src/ui/lib/files.ts';
import { LEVELS_WITHIN } from '../../../src/ui/lib/ogg-opus.ts';

const ID = 'a'.repeat(64);
const KINDS: ShownKind[] = ['picture', 'voice', 'sound'];
const wf = (fileId: string) => `wf-file://${fileId}`;
const web = (fileId: string) => `https://pc.example/files/${fileId}?token=t`;
const none = () => null;

test('in a browser a recording plays from its address, a picture gets none: its menu would hand out the device token', () => {
  const size = PREVIEW_MAX + 1;
  assert.equal(ownAddress({ fileId: ID, size }, 'voice', false, web), web(ID));
  assert.equal(ownAddress({ fileId: ID, size }, 'sound', false, web), web(ID));
  assert.equal(ownAddress({ fileId: ID, size }, 'picture', false, web), null);
  for (const kind of KINDS) assert.equal(ownAddress({ fileId: ID, size }, kind, false, none), null, `${kind} in a phone app`);
});

/** The hook over a state array: `draw()` is one render, its effects run behind it as they do in the page. */
function shown(pieceAt: (id: string, offset: number) => Promise<{ bytes: Uint8Array; size: number }>) {
  const state: unknown[] = [];
  const deps: string[] = [];
  let [slot, effect] = [0, 0];
  let after: Array<() => unknown> = [];
  const useState = (first: unknown) => {
    const at = slot++;
    if (!(at in state)) state[at] = first;
    return [state[at], (next: unknown) => { state[at] = typeof next === 'function' ? (next as (old: unknown) => unknown)(state[at]) : next; }];
  };
  const useEffect = (run: () => unknown, on: unknown[]) => {
    const at = effect++;
    if (deps[at] !== JSON.stringify(on)) { deps[at] = JSON.stringify(on); after.push(run); }
  };
  const loads: Array<string | null | undefined> = [];
  const useFileUrl = (id?: string | null) => { loads.push(id); return id ? `blob:${id}` : null; };
  const code = stripTypeScriptTypes(readFileSync(resolve(import.meta.dirname, '../../../src/ui/chat/shown-url.ts'), 'utf8'))
    .replace(/^import .*$/gm, '').replaceAll('export ', '');
  const given = { useState, useEffect, pieceAt, useFileUrl, notShownWhy, PREVIEW_MAX, LEVELS_WITHIN, streamUrl: wf, platform: 'desktop' };
  interface Seen { url: string | null; start?: Blob; why?: string }
  const { useShown, usePlayed } = Function(...Object.keys(given), `${code}\nreturn { useShown, usePlayed };`)(...Object.values(given)) as {
    useShown(file: { fileId: string; size: number } | null, kind: ShownKind): Seen;
    usePlayed(file: { fileId: string; size: number }, voice: boolean): Seen & { failed: (event: { currentTarget: { readyState: number } }) => void };
  };
  const render = async <T>(hook: () => T): Promise<T> => {
    [slot, effect, after] = [0, 0, []];
    const seen = hook();
    for (const run of after) run();
    await new Promise((done) => { setImmediate(done); });
    return seen;
  };
  const draw = (file: { fileId: string; size: number } | null, kind: ShownKind) => render(() => useShown(file, kind));
  const play = (file: { fileId: string; size: number }, voice: boolean) => render(() => usePlayed(file, voice));
  return { draw, play, loads };
}

test('a long voice message shows once its first bytes are there, and gives them to its player', async () => {
  const asked: Array<[string, number]> = [];
  const { draw, loads } = shown(async (id, offset) => { asked.push([id, offset]); return { bytes: new Uint8Array(1024 * 1024).fill(7), size: 60_000_000 }; });
  const file = { fileId: ID, size: 60_000_000 };
  assert.deepEqual(await draw(file, 'voice'), { url: null }, 'a chip without a reason while they load');
  const there = await draw(file, 'voice');
  assert.equal(there.url, wf(ID));
  assert.equal(there.start?.size, LEVELS_WITHIN, 'only as many as hold its bars');
  await draw(file, 'voice');
  assert.deepEqual(asked, [[ID, 0]], 'asked for once');
  assert.ok(loads.every((id) => !id), 'the page never loads it whole');
});

test('a recording that gives no sound says so on its chip, small or large; one that breaks off midway keeps its player', async () => {
  const pieces = async () => ({ bytes: new Uint8Array(1024), size: 60_000_000 });
  for (const [size, voice, address] of [[1000, false, `blob:${ID}`], [1000, true, `blob:${ID}`], [60_000_000, false, wf(ID)], [60_000_000, true, wf(ID)]] as const) {
    const { play } = shown(pieces);
    await play({ fileId: ID, size }, voice);
    const player = await play({ fileId: ID, size }, voice);
    assert.equal(player.url, address);
    player.failed({ currentTarget: { readyState: 1 } });
    assert.equal((await play({ fileId: ID, size }, voice)).url, address, 'it had played: nothing changes its look');
    player.failed({ currentTarget: { readyState: 0 } });
    const { url, why } = await play({ fileId: ID, size }, voice);
    assert.deepEqual({ url, why }, { url: null, why: "This recording can't be played here – click to open" });
  }
});
