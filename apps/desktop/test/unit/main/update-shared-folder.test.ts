// Why Update had to be pressed again and again with several companies on one PC (0.3.67 and older): each company's
// electron-updater downloads into the one cache folder of the install, under one fixed temp name, and a failed download
// empties the whole folder. This file shows that with the real library – the reason for one update owner per PC.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { cacheFolder, feed, realUpdater } from './update-real.ts';

const outcome = (download: Promise<unknown>) => download.then(() => 'downloaded', (error: NodeJS.ErrnoException) => `failed ${error.code ?? error.message}`);

test('two updaters on one cache folder: the second download takes the first one\'s file away', async () => {
  const cache = cacheFolder();
  const server = await feed({ hold: true });
  try {
    const [one, two] = [realUpdater(server.url, cache.base), realUpdater(server.url, cache.base)];
    await one.checkForUpdates();
    await two.checkForUpdates();
    const first = outcome(one.downloadUpdate());
    await server.asked(1);
    server.transfers[0].send(200_000);
    const second = outcome(two.downloadUpdate());
    await server.asked(2);
    server.transfers[1].send(50_000);
    server.transfers[0].finish();
    const firstSays = await first;
    const file = path.join(cache.pending, server.name);
    const whole = existsSync(file) && createHash('sha512').update(readFileSync(file)).digest('base64') === server.sha512;
    server.transfers[1].finish();
    const secondSays = await second;
    const left = existsSync(cache.pending) ? readdirSync(cache.pending) : [];
    console.log(JSON.stringify({ firstSays, firstFileWhole: whole, secondSays, left }));
    assert.ok(!whole || secondSays !== 'downloaded' || !left.includes(server.name), 'the library shares one folder safely now: the owner rule may go');
  } finally { server.close(); cache.remove(); }
});
