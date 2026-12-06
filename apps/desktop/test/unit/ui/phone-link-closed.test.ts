// A native phone page must answer calls during startup and between two RPC sockets instead of silently dropping them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPort, resetNativePort } from '../../../src/ui/pwa/native-port.ts';
import { NativeLinkSocket } from '../../../src/ui/pwa/phone-link.ts';

test('a call hears unavailable while the app port has no open RPC socket', async (t) => {
  const sent: unknown[] = [];
  const diagnostics = t.mock.method(console, 'info', (_line: string) => {});
  const port = {
    onmessage: (_event: { data: string }) => {},
    postMessage: (data: string) => sent.push(JSON.parse(data)),
    close: () => {},
  };
  adoptPort(port as unknown as MessagePort);
  const first = new NativeLinkSocket();
  t.after(() => { first.close(); resetNativePort(); });
  const incoming = (msg: object) => port.onmessage({ data: JSON.stringify(msg) });
  const call = (id: number) => incoming({ t: 'link', f: { id, method: 'sync.lists', params: {} } });
  const refused = (id: number) => ({
    t: 'link', f: { id, error: { code: 'unavailable', message: 'The page on this phone is not open yet.' } },
  });

  call(41);
  assert.deepEqual(sent, [refused(41)], 'before the socket opens, the call must not disappear');

  incoming({ t: 'link.state', up: true });
  await Promise.resolve();
  assert.equal(first.readyState, 1);
  const heard: unknown[] = [];
  first.onmessage = ({ data }) => heard.push(data);
  call(42);
  assert.deepEqual(heard, [{ id: 42, method: 'sync.lists', params: {} }]);
  assert.deepEqual(sent, [refused(41)], 'an open socket must not get a duplicate reply');

  incoming({ t: 'link.state', up: false });
  assert.equal(first.readyState, 3);
  call(43);
  incoming({ t: 'link', f: { id: 44, result: null } });
  assert.deepEqual(sent, [refused(41), refused(43)], 'between sockets only calls are answered');
  assert.equal(diagnostics.mock.callCount(), 0, 'ordinary PWA calls emit no trace');

  const tag = '0a'.repeat(16);
  incoming({ t: 'link', f: { id: 45, method: 'sync.lists', params: { text: 'private' }, phoneSyncTrace: tag } });
  assert.deepEqual(sent.at(-1), { ...refused(45), f: { ...refused(45).f, phoneSyncTrace: tag } });
  const lines = diagnostics.mock.calls.map((call) => call.arguments[0]);
  assert.equal(lines.length, 2);
  assert.match(lines[0], new RegExp(`^phone-sync-pwa ${tag} pwa-socket-closed pwa-ms=\\d+$`));
  assert.match(lines[1], new RegExp(`^phone-sync-pwa ${tag} pwa-reply-post pwa-ms=\\d+$`));
});
