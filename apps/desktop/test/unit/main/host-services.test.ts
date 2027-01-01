import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NavigateRequest } from '../../../src/shared/api/desktop.ts';
import type { HostOp, HostRequest } from '../../../src/shared/api/host-bridge.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { HostServices, navigateTarget } from '../../../src/main/host-services.ts';
import type { HostServicesDeps, NotificationLike } from '../../../src/main/host-services.ts';

class FakeNotification implements NotificationLike {
  readonly options: { title: string; body: string; silent: boolean };
  readonly handlers = new Map<string, () => void>();
  shown = false;
  closed = false;
  constructor(options: { title: string; body: string; silent: boolean }) { this.options = options; }
  on(event: 'click' | 'close' | 'failed', listener: () => void) { this.handlers.set(event, listener); return this; }
  show() { this.shown = true; }
  close() { this.closed = true; }
  fire(event: string) { this.handlers.get(event)?.(); }
}

function harness(overrides: Partial<HostServicesDeps> = {}) {
  const calls = { external: [] as string[], opened: [] as string[], revealed: [] as string[], shown: 0, beeps: 0, navigated: [] as NavigateRequest[], badge: [] as number[], stopped: [] as number[], badgeCount: [] as number[] };
  const notifications: FakeNotification[] = [];
  let focused = false;
  let backend = 'dpapi';
  let available = true;
  let blocker = 100;
  const deps: HostServicesDeps = {
    safeStorage: {
      isAsyncEncryptionAvailable: async () => available,
      getSelectedStorageBackend: () => backend,
      isEncryptionAvailable: () => true,
      encryptStringAsync: async plain => Buffer.from(`enc:${plain}`),
      decryptStringAsync: async cipher => ({ result: cipher.toString().replace(/^enc:/, '') }),
    },
    shell: {
      openExternal: async url => { calls.external.push(url); },
      openPath: async target => { calls.opened.push(target); return target.endsWith('missing') ? 'Failed to open path' : ''; },
      showItemInFolder: target => { calls.revealed.push(target); },
      beep: () => { calls.beeps++; },
    },
    idleSeconds: () => 42.7,
    powerSaveBlocker: { start: () => ++blocker, stop: id => { calls.stopped.push(id); return true; } },
    createNotification: options => { const n = new FakeNotification(options); notifications.push(n); return n; },
    setBadgeCount: count => { calls.badgeCount.push(count); return true; },
    capture: {
      screenshot: async target => ({ data: new Uint8Array([1]), width: target.window ? 10 : 20, height: 5, mime: 'image/png' }),
      displays: () => [{ index: 0, width: 1920, height: 1080, scale: 1, primary: true }],
    },
    window: { focused: () => focused, show: () => { calls.shown++; }, navigate: request => { calls.navigated.push(request); } },
    onBadge: count => { calls.badge.push(count); },
    setTimer: () => 'timer',
    clearTimer: () => {},
    ...overrides,
  };
  const host = new HostServices(deps);
  const call = <O extends HostOp>(op: O, args: unknown) => host.handle({ id: 1, type: 'host', op, args } as HostRequest);
  return {
    host, call, calls, notifications, deps,
    setFocused: (value: boolean) => { focused = value; },
    setBackend: (value: string) => { backend = value; },
    setAvailable: (value: boolean) => { available = value; },
  };
}

async function rejectsWith(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => error instanceof WorkforceError && error.code === code);
}

test('safeStorage: round trip, refusal without a keyring (basic_text) or encryption', async () => {
  const h = harness();
  const { cipher } = await h.call('encrypt', { plain: 'sk-secret' }) as { cipher: Uint8Array };
  assert.ok(cipher instanceof Uint8Array);
  assert.deepEqual(await h.call('decrypt', { cipher }), { plain: 'sk-secret' });
  h.setBackend('basic_text');
  await rejectsWith(h.call('encrypt', { plain: 'x' }), 'unavailable');
  await rejectsWith(h.call('decrypt', { cipher }), 'unavailable');
  h.setBackend('gnome_libsecret');
  h.setAvailable(false);
  await rejectsWith(h.call('encrypt', { plain: 'x' }), 'unavailable');
  h.setAvailable(true);
  await rejectsWith(h.call('encrypt', { plain: 42 }), 'bad_request');
  await rejectsWith(h.call('decrypt', { cipher: 'not bytes' }), 'bad_request');
});

test('openExternal: only http(s) and mailto reach the shell', async () => {
  const h = harness();
  assert.deepEqual(await h.call('openExternal', { url: 'https://example.com/docs' }), { ok: true });
  assert.deepEqual(await h.call('openExternal', { url: 'mailto:team@example.com' }), { ok: true });
  for (const url of ['file:///C:/Windows/notepad.exe', 'javascript:alert(1)', 'ms-settings:', 'https://u:p@example.com']) {
    await rejectsWith(h.call('openExternal', { url }), 'forbidden');
  }
  assert.deepEqual(h.calls.external, ['https://example.com/docs', 'mailto:team@example.com']);
});

test('notify: click shows the window and navigates to the chat/task', async () => {
  const h = harness();
  const pending = h.call('notify', { title: 'Approval needed', body: 'Ada: send invoice', conversationId: 'ch_01jab3k9z7mx2c4q', taskId: 'task_01jab3k9z7mx2c4q' });
  await Promise.resolve();
  const [toast] = h.notifications;
  assert.ok(toast.shown);
  assert.equal(toast.options.silent, false);
  toast.fire('click');
  assert.deepEqual(await pending, { clicked: true });
  assert.equal(h.calls.shown, 1);
  assert.deepEqual(h.calls.navigated, [{ conversationId: 'ch_01jab3k9z7mx2c4q', taskId: 'task_01jab3k9z7mx2c4q' }]);
});

test('notify: close → not clicked; focused window → no OS toast; same tag replaces', async () => {
  const h = harness();
  const first = h.call('notify', { title: 'A', body: 'b', tag: 'task_01jab3k9z7mx2c4q' });
  await Promise.resolve();
  const second = h.call('notify', { title: 'A2', body: 'b2', tag: 'task_01jab3k9z7mx2c4q', silent: true });
  await Promise.resolve();
  assert.equal(h.notifications[0].closed, true, 'older toast with the same tag closed');
  assert.equal(h.notifications[1].options.silent, true);
  h.notifications[0].fire('close');
  assert.deepEqual(await first, { clicked: false });
  h.notifications[1].fire('click');
  assert.deepEqual(await second, { clicked: true });
  assert.deepEqual(h.calls.navigated, [{ taskId: 'task_01jab3k9z7mx2c4q' }], 'target derived from the tag');
  h.setFocused(true);
  assert.deepEqual(await h.call('notify', { title: 'x', body: 'y' }), { clicked: false });
  assert.equal(h.notifications.length, 2, 'no toast while the user looks at the app');
  await rejectsWith(h.call('notify', { title: 5, body: 'y' }), 'bad_request');
});

test('notify.close: takes back the notice with that tag and no other; a tap on the one of My ID opens it', async () => {
  const h = harness();
  const asks = h.call('notify', { title: 'A new PC wants to join', body: '', tag: 'my-id' });
  void h.call('notify', { title: 'A', body: 'b', tag: 'task_01jab3k9z7mx2c4q' });
  await Promise.resolve();
  assert.deepEqual(await h.call('notify.close', { tag: 'my-id' }), { ok: true });
  assert.deepEqual(h.notifications.map(({ closed }) => closed), [true, false]);
  h.notifications[0].fire('close');
  assert.deepEqual(await asks, { clicked: false });
  assert.deepEqual(await h.call('notify.close', { tag: 'my-id' }), { ok: true }, 'nothing stands any more');
  await rejectsWith(h.call('notify.close', { tag: 5 }), 'bad_request');
  const again = h.call('notify', { title: 'A new phone wants to join', body: '', tag: 'my-id' });
  await Promise.resolve();
  h.notifications[2].fire('click');
  assert.deepEqual(await again, { clicked: true });
  assert.deepEqual(h.calls.navigated, [{ view: 'my-id' }]);
});

test('notify sound: a focused window beeps, a silent notification never; a burst sounds once in 3 s (a clock set back mutes nothing), also as OS toasts', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const h = harness();
  h.setFocused(true);
  assert.deepEqual(await h.call('notify', { title: 'Quiet chat', body: '', silent: true }), { clicked: false });
  assert.equal(h.calls.beeps, 0, 'silent (sound off, or the chat muted): no beep');
  for (const id of ['task_01jab3k9z7mx2c4a', 'task_01jab3k9z7mx2c4b', 'task_01jab3k9z7mx2c4c']) {
    assert.deepEqual(await h.call('notify', { title: 'To-do for you', body: id, tag: id }), { clicked: false });
  }
  assert.equal(h.calls.beeps, 1, 'three to-dos at once: one beep');
  assert.equal(h.notifications.length, 0, 'no OS toast while the window has focus');
  t.mock.timers.tick(3000);
  await h.call('notify', { title: 'Blocker', body: '' });
  assert.equal(h.calls.beeps, 2, '3 s later the next one beeps again');
  t.mock.timers.setTime(1_003_000 - 60_000); // the clock set back a minute
  await h.call('notify', { title: 'After a clock change', body: '' });
  assert.equal(h.calls.beeps, 3, 'a clock set back mutes nothing');

  h.setFocused(false);
  t.mock.timers.tick(3000);
  const pending = [h.call('notify', { title: 'Away 1', body: '' }), h.call('notify', { title: 'Away 2', body: '' })];
  await Promise.resolve();
  assert.deepEqual(h.notifications.map((toast) => toast.options.silent), [false, true], 'the first OS toast sounds, the next of the burst is quiet');
  assert.equal(h.calls.beeps, 3, 'an OS toast makes its own sound, no beep');
  for (const toast of h.notifications) toast.fire('close');
  assert.deepEqual(await Promise.all(pending), [{ clicked: false }, { clicked: false }]);
});

test('navigateTarget prefers explicit ids and ignores malformed ones', () => {
  assert.deepEqual(navigateTarget({ tag: 'ch_01jab3k9z7mx2c4q' }), { conversationId: 'ch_01jab3k9z7mx2c4q' });
  assert.deepEqual(navigateTarget({ conversationId: 'ch_01jab3k9z7mx2c4q', tag: 'task_01jab3k9z7mx2c4q' }), { conversationId: 'ch_01jab3k9z7mx2c4q' });
  assert.equal(navigateTarget({ conversationId: '../etc', tag: 'whatever' }), null);
  assert.deepEqual(navigateTarget({ taskId: '2.1.332', tag: 'x' }), { taskId: '2.1.332' }, '04.12.2026: a new task\'s id is a stamp');
  assert.deepEqual(navigateTarget({ tag: '2.1.332' }), { conversationId: '2.1.332' }, 'a bare stamp tag stays a chat id');
  assert.deepEqual(navigateTarget({ tag: 'my-id' }), { view: 'my-id' }, '23.12.2026: a new device asks to join My ID');
  assert.deepEqual(navigateTarget({ meetingId: 'ch_default_company_room', tag: 'soon:x' }), { conversationId: 'ch_default_company_room', meeting: true }, 'a meeting reminder leads to the meeting');
  assert.deepEqual(navigateTarget({ tag: 'soon:x' }), { view: 'tasks' }, 'a normal appointment opens Tasks');
  assert.equal(navigateTarget({ meetingId: '../etc', tag: 'soon:x' }), null);
});

test('openPath opens or reveals absolute paths only', async () => {
  const h = harness();
  assert.deepEqual(await h.call('openPath', { path: 'C:\\Users\\me\\Workforce\\report.pdf' }), { ok: true });
  assert.deepEqual(await h.call('openPath', { path: '/home/me/Workforce/a.png', reveal: true }), { ok: true });
  await rejectsWith(h.call('openPath', { path: 'relative/file.txt' }), 'bad_request');
  await rejectsWith(h.call('openPath', { path: '/tmp/missing' }), 'unavailable');
  assert.deepEqual(h.calls.revealed, ['/home/me/Workforce/a.png']);
});

test('trash: an absolute path goes to the shell’s Recycle Bin; its refusal comes back in its own words', async () => {
  const binned: string[] = [];
  const base = harness();
  const h = harness({ shell: { ...base.deps.shell, trashItem: async target => { if (target.endsWith('on-a-share')) throw new Error('Operation was aborted'); binned.push(target); } } });
  assert.deepEqual(await h.call('trash', { path: '/home/me/old build' }), { ok: true });
  assert.deepEqual(binned, ['/home/me/old build']);
  await rejectsWith(h.call('trash', { path: 'relative' }), 'bad_request');
  await assert.rejects(h.call('trash', { path: '/mnt/on-a-share' }), (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && error.message === 'Operation was aborted');
  await rejectsWith(base.call('trash', { path: '/home/me/x' }), 'unavailable'); // a shell without the call deletes nothing
  assert.deepEqual(binned, ['/home/me/old build']);
});

test('mac.rights: only a known right reaches the window; without one (another system) nothing happens', async () => {
  const needed: string[] = [];
  const h = harness({ macRights: need => { needed.push(need); } });
  assert.deepEqual(await h.call('mac.rights', { need: 'control' }), { ok: true });
  await rejectsWith(h.call('mac.rights', { need: 'camera' }), 'bad_request');
  assert.deepEqual(needed, ['control']);
  assert.deepEqual(await harness().call('mac.rights', { need: 'files' }), { ok: true });
});

test('moon.aside: the panel has stepped aside before the answer; without a panel nothing happens', async () => {
  const did: unknown[] = [];
  const h = harness({ moonAside: async on => { await null; did.push(on); } });
  assert.deepEqual(await h.call('moon.aside', { on: true }), { ok: true });
  assert.deepEqual(did, [true]);
  await h.call('moon.aside', { on: false });
  assert.deepEqual(did, [true, false]);
  assert.deepEqual(await harness().call('moon.aside', { on: true }), { ok: true });
});

test('keepAwake blockers are tracked and released with the runtime', async () => {
  const kinds: string[] = [];
  const stopped: number[] = [];
  const h = harness({ powerSaveBlocker: { start: kind => kinds.push(kind), stop: id => stopped.push(id) } });
  const a = await h.call('keepAwake', { reason: 'render video' }) as { id: number };
  const b = await h.call('keepAwake', { reason: 'Agents are working – the screen stays on' }) as { id: number };
  assert.deepEqual(await h.call('releaseAwake', { id: a.id }), { ok: true });
  assert.deepEqual(await h.call('releaseAwake', { id: 9999 }), { ok: true }, 'unknown ids are ignored');
  h.host.releaseAll();
  assert.deepEqual(kinds, ['prevent-app-suspension', 'prevent-app-suspension'], 'even a legacy reason cannot keep the screen on');
  assert.deepEqual(stopped, [a.id, b.id]);
});

test('badge, idle, displays and screenshot ops', async () => {
  const h = harness();
  await h.call('setBadge', { count: 3.7 });
  await h.call('setBadge', { count: -5 });
  assert.deepEqual(h.calls.badge, [3, 0]);
  assert.deepEqual(h.calls.badgeCount, [3, 0]);
  assert.deepEqual(await h.call('idleSeconds', {}), { seconds: 42 });
  assert.equal(((await h.call('displays', {})) as { displays: unknown[] }).displays.length, 1);
  assert.equal(((await h.call('screenshot', { target: { window: 'app' } })) as { width: number }).width, 10);
  assert.equal(((await h.call('screenshot', { target: { display: 0 }, format: 'jpeg' })) as { width: number }).width, 20);
  await rejectsWith(h.call('screenshot', { target: { display: 'x' } }), 'bad_request');
  await rejectsWith(h.host.handle({ id: 2, type: 'host', op: 'nope' as HostOp, args: {} } as HostRequest), 'bad_request');
});

test('memory ops: Chromium\'s reading in kilobytes with the commit when there is one, relief counts the pages that went', async () => {
  await rejectsWith(harness().call('memory.info', {}), 'unavailable');
  let swap = true;
  const h = harness({ memory: { read: () => ({ total: 12_000, free: 1_500, ...(swap ? { swapTotal: 22_000, swapFree: 250 } : {}) }), relieve: () => 3 } });
  assert.deepEqual(await h.call('memory.info', {}), { totalKb: 12_000, freeKb: 1_500, swapTotalKb: 22_000, swapFreeKb: 250 });
  swap = false;
  assert.deepEqual(await h.call('memory.info', {}), { totalKb: 12_000, freeKb: 1_500 }, 'macOS: no commit');
  assert.deepEqual(await h.call('memory.relieve', {}), { tabs: 3 });
});

test('bytes sent to the runtime never drag a shared buffer pool along', async () => {
  const { ownBytes } = await import('../../../src/main/capture.ts');
  const pool = new Uint8Array(64).fill(7);
  const slice = pool.subarray(8, 12);
  const owned = ownBytes(slice);
  assert.equal(owned.buffer.byteLength, 4);
  assert.deepEqual([...owned], [7, 7, 7, 7]);
  const whole = new Uint8Array(4);
  assert.equal(ownBytes(whole).buffer, whole.buffer, 'no copy when the view owns its buffer');
  const h = harness();
  const { cipher } = await h.call('encrypt', { plain: 'abc' }) as { cipher: Uint8Array };
  assert.equal(cipher.buffer.byteLength, cipher.byteLength);
});

test('storage.ready checks availability without encrypting or reading any value', async () => {
  let backend = 'gnome_libsecret';
  let available = true;
  const h = harness({ safeStorage: {
    isAsyncEncryptionAvailable: async () => available,
    getSelectedStorageBackend: () => backend,
    isEncryptionAvailable: () => true,
    encryptStringAsync: () => assert.fail('the boot probe never encrypts anything'),
    decryptStringAsync: () => assert.fail('the boot probe never decrypts anything'),
  } });
  assert.deepEqual(await h.call('storage.ready', {}), { available: true });
  const noKeyring = { available: false, reason: 'No system keyring is available, so secrets cannot be stored safely.' };
  backend = 'basic_text';
  assert.deepEqual(await h.call('storage.ready', {}), noKeyring);
  backend = 'gnome_libsecret';
  available = false;
  assert.deepEqual(await h.call('storage.ready', {}), { available: false, reason: 'Secure storage is not available on this system.' });
});

// task_e0x770nd (29.11.2026): Linux without a Secret Service (no D-Bus session). Measured with Electron 45.4.1 in the AppImage
// CI run of 24.11.: isEncryptionAvailable() false, isAsyncEncryptionAvailable() true, backend still 'gnome_libsecret' – the
// async encryptor then works with Chromium's fixed key ('v10'), which protects nothing. Autark refuses and shows the repair page.
test('Linux without a keyring: the fixed-key fallback of the async encryptor is refused (repair page, no secret written)', async () => {
  let syncAvailable: boolean | undefined = false;
  const writes: string[] = [];
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    isEncryptionAvailable: () => syncAvailable!,
    encryptStringAsync: async (plain: string) => { writes.push(plain); return Buffer.from(`v10${plain}`); },
    decryptStringAsync: async (cipher: Buffer) => ({ result: cipher.toString().slice(3) }),
  };
  const linux = harness({ platform: 'linux', safeStorage } as Partial<HostServicesDeps>);
  const noKeyring = { available: false, reason: 'No system keyring is available, so secrets cannot be stored safely.' };
  assert.deepEqual(await linux.call('storage.ready', {}), noKeyring, 'the boot probe sends the runtime to keyring_unavailable');
  await rejectsWith(linux.call('encrypt', { plain: 'sk-secret' }), 'unavailable');
  await rejectsWith(linux.call('decrypt', { cipher: new Uint8Array(Buffer.from('v10sk-secret')) }), 'unavailable');
  assert.deepEqual(writes, [], 'nothing is encrypted with the fixed key');

  syncAvailable = true; // gnome-keyring or KWallet installed and unlocked
  assert.deepEqual(await linux.call('storage.ready', {}), { available: true });
  assert.deepEqual(await linux.call('decrypt', { cipher: new Uint8Array(Buffer.from('v10sk-secret')) }), { plain: 'sk-secret' }, 'a value written with the fixed key stays readable');

  delete (safeStorage as { isEncryptionAvailable?: unknown }).isEncryptionAvailable; // an Electron without the synchronous check
  assert.deepEqual(await linux.call('storage.ready', {}), noKeyring, 'Linux cannot verify the keyring: refused, never assumed');
});

// Mint 22.2, 08.12.2026: with no default keyring, Cancel on the system's password window brought it back twice, while
// Autark stood on "Loading…". The two extra windows came from the synchronous check.
test('Linux: after the keyring’s password window was closed, Electron’s synchronous check does not open it again', async () => {
  let closed = true;
  let syncAsked = 0;
  let backend = 'gnome_libsecret';
  const h = harness({ platform: 'linux', keyringStillClosed: async () => closed, safeStorage: {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => backend,
    isEncryptionAvailable: () => { syncAsked++; return true; },
    encryptStringAsync: () => assert.fail('nothing is encrypted'),
    decryptStringAsync: () => assert.fail('nothing is decrypted'),
  } } as Partial<HostServicesDeps>);
  const answer = await h.call('storage.ready', {}) as { available: boolean; reason?: string };
  assert.equal(answer.available, false);
  assert.match(answer.reason!, /keyring was not unlocked or set up/);
  assert.equal(syncAsked, 0);

  backend = 'kwallet6';
  assert.deepEqual(await h.call('storage.ready', {}), { available: true }, 'KWallet is not asked about the Secret Service');
  backend = 'gnome_libsecret';
  closed = false;
  assert.deepEqual(await h.call('storage.ready', {}), { available: true });
  assert.equal(syncAsked, 2);
});

test('the synchronous keyring check is Linux-only (macOS: no second Keychain read; Windows: DPAPI)', async () => {
  for (const platform of ['win32', 'darwin'] as const) {
    let asked = 0;
    const h = harness({ platform, safeStorage: {
      isAsyncEncryptionAvailable: async () => true,
      getSelectedStorageBackend: () => 'unknown',
      isEncryptionAvailable: () => { asked++; return false; },
      encryptStringAsync: async plain => Buffer.from(`enc:${plain}`),
      decryptStringAsync: async cipher => ({ result: cipher.toString().replace(/^enc:/, '') }),
    } } as Partial<HostServicesDeps>);
    assert.deepEqual(await h.call('storage.ready', {}), { available: true }, platform);
    assert.equal(asked, 0, platform);
  }
});
