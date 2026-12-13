// Run against a fresh desktop build with node --test test/native/calendar/calendar-reconnect-window.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright-core';
import { testNetworkEnv } from '../../../scripts/test-network-env.mjs';
import { connect } from '../../e2e/lib/runtime-client.mjs';
import { runtimeInfo } from '../../ui/lib/runtime-info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron');

const OLD = 'Quartz orchard 731';
const FRESH = 'Indigo meadow 842';

// Install before runtime-port.ts captures its intrinsics. The claimed connector,
// native ports, request IDs, disconnect handling and reconnect remain production code.
function calendarProbe(old, fresh) {
  const state = window.__calendarProbe = {
    armed: false, oldPort: 0, freshPort: 0, held: false, delivered: false, stale: [],
  };
  const ids = new WeakMap();
  const post = MessagePort.prototype.postMessage;
  let serial = 0;

  MessagePort.prototype.postMessage = function (frame, ...rest) {
    if (state.armed && frame?.method === 'calendar.list') {
      const { from, to } = frame.params;
      if (from <= state.at && state.at < to) {
        const port = this;
        if (!ids.has(port)) ids.set(port, ++serial);
        const portId = ids.get(port);
        state.oldPort ||= portId;

        const receive = (event) => {
          const answer = event.data;
          if (answer?.id !== frame.id || !('result' in answer || 'error' in answer)) return;
          port.removeEventListener('message', receive, true);
          const rows = answer.result?.events;
          if (!Array.isArray(rows)) return;

          if (portId === state.oldPort) {
            // A second mounted range or refresh must not paint the replacement early.
            if (state.held) {
              event.stopImmediatePropagation();
              return;
            }
            const row = rows.find((e) => e.kind === 'event' && e.title === old);
            if (!row) return;
            event.stopImmediatePropagation();
            state.held = true;
            state.oldId = row.id;
            state.oldRequest = frame.id;
            state.owner = row.ownerId;

            // The day store replays changes over pending lists. Keep just the two
            // fixture writes off this port so they cannot erase OLD or supply FRESH.
            const isolate = (message) => {
              const { event, data } = message.data ?? {};
              if (data?.ownerId !== state.owner) return;
              if ((event === 'calendar.removed' && data.id === state.oldId) ||
                  (event === 'calendar.upserted' && data.title === fresh)) {
                message.stopImmediatePropagation();
              }
            };
            port.addEventListener('message', isolate, true);

            // Retain the genuine native response privately, including its original ID.
            window.addEventListener('release-calendar-response', () => {
              port.removeEventListener('message', isolate, true);
              const witness = (e) => {
                if (e === event) state.delivered = true;
              };
              port.addEventListener('message', witness);
              try { port.dispatchEvent(event); }
              finally { port.removeEventListener('message', witness); }
            }, { once: true });
          } else {
            const row = rows.find((e) => e.kind === 'event' && e.title === fresh);
            if (!row || row.ownerId !== state.owner || row.id === state.oldId) return;

            state.freshHasOld = rows.some((e) => e.id === state.oldId || e.title === old);
            state.freshPort = portId;
            state.freshRequest = frame.id;
            state.freshId = row.id;
          }
        };
        port.addEventListener('message', receive, true);
      }
    }
    return post.call(this, frame, ...rest);
  };

  // Inspect mutation records too, including text replaced within one DOM turn.
  const inspect = (value) => {
    if (value?.includes(old)) state.stale.push(value);
    if (!state.freshPort && value?.includes(fresh)) state.earlyFresh = true;
  };
  new MutationObserver((records) => {
    if (!state.armed) return;
    for (const record of records) {
      inspect(record.oldValue);
      if (record.type === 'characterData') inspect(record.target.data);
      if (record.type === 'attributes') inspect(record.target.getAttribute('title'));
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        inspect(node.textContent);
        inspect(node.getAttribute?.('title'));
      }
    }
  }).observe(document, {
    subtree: true, childList: true, characterData: true, characterDataOldValue: true,
    attributes: true, attributeFilter: ['title'], attributeOldValue: true,
  });
}

test('Tasks calendar rejects a delayed same-owner response after native runtime restart',
  { timeout: 240_000 }, async (t) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'workforce-calendar-reconnect-'));
    const profile = path.join(dir, 'profile');
    const hook = path.join(dir, 'calendar-probe.cjs');
    let app, rpc;

    t.after(async () => {
      rpc?.close();
      try { await app?.close(); }
      finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); }
    });

    // Register the test preload before the first navigation. No setup reload.
    await writeFile(hook, `
      const electron = require('electron');
      if (process.type === 'browser') {
        electron.app.once('ready', () => {
          electron.session.defaultSession.registerPreloadScript({
            type: 'frame', filePath: __filename
          });
        });
      } else if (process.isMainFrame) {
        electron.contextBridge.executeInMainWorld({
          func: ${calendarProbe.toString()},
          args: ${JSON.stringify([OLD, FRESH])}
        });
      }
    `);

    const offset = 12 - new Date().getUTCHours();
    const TZ = offset ? `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}` : 'Etc/GMT';
    app = await electron.launch({
      executablePath: electronPath, args: ['-r', hook, root], cwd: root, timeout: 60_000,
      env: testNetworkEnv(profile, { TZ, WORKFORCE_FAKE_ENGINE: '1', ELECTRON_ENABLE_LOGGING: '0' }),
    });

    const page = await app.firstWindow();
    await page.waitForSelector('.shell', { timeout: 60_000 });
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 820));
    const info = await runtimeInfo(profile);
    rpc = await connect(info.port, info.token, 'cli');
    await rpc.call('settings.update', { onboarding: { completed: true, step: 'done' } });

    await page.evaluate(() => { location.hash = '#/chats'; });
    await page.locator('.rail [aria-label="Chats"][aria-current="page"]').waitFor();

    const at = Math.floor(Date.now() / 900_000) * 900_000;
    const add = (text, startAt) => rpc.call('calendar.add', {
      kind: 'event', text, startAt, endAt: startAt + 1_800_000,
    });
    const { event: old } = await add(OLD, at);

    const original = await page.evaluateHandle(() => document);
    let loads = 0;
    page.on('load', () => { loads++; });
    await page.evaluate((at) => {
      Object.assign(window.__calendarProbe, { at, armed: true });
      location.hash = '#/tasks';
    }, at);

    const grid = page.locator('.main-slot .tasks-page .tasks-side .task-cal .cal-grid');
    const titles = grid.locator('.cal-block.event .cal-block-title');
    await grid.waitFor();
    await page.waitForFunction(() => window.__calendarProbe.held);
    const before = await page.evaluate(() => window.__calendarProbe);
    assert.ok(before.oldPort > 0);
    assert.equal(before.owner, 'human');
    assert.ok(old.id);
    assert.equal(before.oldId, old.id);
    assert.deepEqual(await titles.allTextContents(), []);

    await rpc.call('calendar.remove', { id: old.id });
    const { event: fresh } = await add(FRESH, at + 3_600_000);
    assert.equal(fresh.ownerId, before.owner);
    assert.deepEqual(await titles.allTextContents(), []);
    assert.deepEqual(await rpc.call('system.restartRuntime', {}), { ok: true });
    await runtimeInfo(profile, 90_000, Date.parse(info.at) + 1);

    await page.waitForFunction(() => window.__calendarProbe.freshPort > 0, null, { timeout: 90_000 });
    await titles.filter({ hasText: FRESH }).waitFor({ timeout: 30_000 });
    assert.deepEqual(await titles.allTextContents(), [FRESH]);

    const result = await page.evaluate(async () => {
      const blocks = document.querySelector('.tasks-page .task-cal .cal-grid .cal-blocks');
      const changes = [];
      const observer = new MutationObserver((records) => changes.push(...records.map((r) => r.type)));
      observer.observe(blocks, { subtree: true, childList: true, characterData: true });

      window.dispatchEvent(new Event('release-calendar-response'));
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      observer.disconnect();
      return { ...window.__calendarProbe, changes };
    });

    assert.equal(result.delivered, true, 'the retired port received the delayed response');
    assert.equal(result.oldPort, before.oldPort);
    assert.notEqual(result.freshPort, result.oldPort);
    assert.notEqual(result.freshRequest, result.oldRequest);
    assert.equal(result.freshHasOld, false, 'the new runtime omitted the removed appointment');
    assert.equal(result.freshId, fresh.id);
    assert.notEqual(result.freshId, result.oldId);
    assert.ok(!result.earlyFresh, 'FRESH first appeared after the new port returned it');
    assert.deepEqual(result.stale, [], 'no transient retired appointment');
    assert.deepEqual(result.changes, [], 'the fresh blocks survived late delivery unchanged');
    assert.deepEqual(await titles.allTextContents(), [FRESH]);
    assert.equal(await page.evaluate((doc) => doc === document, original), true);
    assert.equal(loads, 0, 'the original BrowserWindow document survived');
  });
