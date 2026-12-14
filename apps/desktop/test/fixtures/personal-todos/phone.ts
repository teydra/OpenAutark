// Test-only hosted shell boundary. Use the existing HostedStore and Connection. End access as soon
// as Forget is confirmed or a credential write begins, before any asynchronous cleanup or storage.
import { Connection } from '../../../src/ui/hosted/connection.ts';
import { personalTodoSession } from '../../../src/ui/hosted/personal-todo-session.ts';
import { HostedStore, memoryBackend, type Saved } from '../../../src/ui/hosted/store.ts';
import type { WsFactory } from '../../../src/ui/hosted/relay.ts';

interface Login { lifetime: AbortController; connection?: Connection }

export function testPhone(socket: WsFactory) {
  const store = new HostedStore(memoryBackend());
  let current: Login | undefined;

  function leave() {
    const old = current;
    current = undefined;
    old?.lifetime.abort();
    return old?.connection;
  }

  async function signIn(next: Saved) {
    leave()?.stop();
    const login: Login = { lifetime: new AbortController() };
    current = login;
    await store.save(next);
    const saved = await store.load();
    if (!saved || login !== current) throw new Error('Sign-in ended.');
    const connection = new Connection({ saved, socket });
    login.connection = connection;
    const reads = personalTodoSession(connection, login.lifetime.signal);
    return { connection, reads };
  }

  async function forget() {
    const connection = leave();
    let confirmed = false;
    if (connection?.channel) {
      const result = await connection.link.call('phone.forget', undefined, { timeoutMs: 3000 }).catch(() => undefined);
      confirmed = (result as { ok?: boolean } | undefined)?.ok === true;
    }
    connection?.stop();
    if (!current) await store.clear();
    return confirmed;
  }

  return { signIn, forget, paired: async () => Boolean(await store.load()), stop: () => leave()?.stop() };
}
