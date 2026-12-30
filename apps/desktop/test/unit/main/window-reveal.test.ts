// A window made hidden gets its first show on Linux even when 'ready-to-show' never comes (Wayland,
// electron/electron#48859); Windows and macOS wait for 'ready-to-show', but not for ever (src/main/window-reveal.ts).
// Owns: these assertions only. Never: real windows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PAINT_LIMIT_MS, REVEAL_LIMIT_MS, revealWhenReady } from '../../../src/main/window-reveal.ts';

class FakeWindow extends EventEmitter {
  readonly webContents = new EventEmitter();
  destroyed = false;
  shows = 0;
  isDestroyed(): boolean { return this.destroyed; }
  show(): void { this.shows += 1; }
}

test('Linux: a loaded page shows the window without ready-to-show, and only once', () => {
  const window = new FakeWindow();
  revealWhenReady(window, 'linux', () => window.show());
  assert.equal(window.shows, 0, 'still loading');
  window.webContents.emit('did-finish-load');
  assert.equal(window.shows, 1);
  window.emit('ready-to-show'); // late: a window hidden meanwhile stays hidden
  window.webContents.emit('did-finish-load'); // a reload
  assert.equal(window.shows, 1);
});

test('Linux: ready-to-show first shows it, the load after it does not show again', () => {
  const window = new FakeWindow();
  revealWhenReady(window, 'linux', () => window.show());
  window.emit('ready-to-show');
  window.webContents.emit('did-finish-load');
  assert.equal(window.shows, 1);
});

test('Linux: a failed load and a load that never ends still show the window', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const failed = new FakeWindow();
  revealWhenReady(failed, 'linux', () => failed.show());
  failed.webContents.emit('did-fail-load');
  assert.equal(failed.shows, 1);

  const silent = new FakeWindow();
  revealWhenReady(silent, 'linux', () => silent.show());
  t.mock.timers.tick(REVEAL_LIMIT_MS - 1);
  assert.equal(silent.shows, 0);
  t.mock.timers.tick(1);
  assert.equal(silent.shows, 1);
});

test('Linux: a window closed before it was shown is left alone', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const window = new FakeWindow();
  revealWhenReady(window, 'linux', () => window.show());
  window.destroyed = true;
  window.emit('closed');
  t.mock.timers.tick(REVEAL_LIMIT_MS);
  window.webContents.emit('did-finish-load');
  assert.equal(window.shows, 0);
});

test('Windows and macOS: a loaded page is not enough, ready-to-show shows the window, at last a long limit', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const platform of ['win32', 'darwin']) {
    const window = new FakeWindow();
    revealWhenReady(window, platform, () => window.show());
    window.webContents.emit('did-finish-load');
    window.webContents.emit('did-fail-load');
    t.mock.timers.tick(REVEAL_LIMIT_MS);
    assert.equal(window.shows, 0, platform);
    window.emit('ready-to-show');
    assert.equal(window.shows, 1, platform);
    t.mock.timers.tick(PAINT_LIMIT_MS);
    assert.equal(window.shows, 1, `${platform}: once`);

    const silent = new FakeWindow();
    revealWhenReady(silent, platform, () => silent.show());
    t.mock.timers.tick(PAINT_LIMIT_MS);
    assert.equal(silent.shows, 1, `${platform}: never painted`);
  }
});
