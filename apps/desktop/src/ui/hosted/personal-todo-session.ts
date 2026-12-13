// Standalone, for a hosted shell that already owns a signed-in Connection. The shell ends the
// credential lifetime before Forget or a credential write, even on a same-account replacement.
// Owns: two reads and a done-only action on one live channel. Never: dials, queues for a channel,
// holds a credential of its own, or infers identity from the page's cached session.

import type { ParamsOf, ResultOf } from '../../shared/api/methods.ts';
import { createPersonalTodoProjection } from '../lib/personal-todo-projection.ts';
import type { Connection } from './connection.ts';

type Read = 'session.info' | 'todos.list';
const ended = () => new Error('This session ended.');
const bound = Symbol('personal todo connection');

export interface PersonalTodoHandle {
  readonly [bound]: true;
  call<M extends Read>(method: M, params?: ParamsOf<M>): Promise<ResultOf<M>>;
  isCurrent(): boolean;
  subscribeRevoked(listener: () => void): () => void;
}

// Keep the read handle read-only. Only the projection can submit an id from its current list.
const finishers = new WeakMap<PersonalTodoHandle, (id: string) => Promise<ResultOf<'tasks.finish'>>>();

export function createPersonalTodoCheckoff(onChange: () => void) {
  return createPersonalTodoProjection(onChange, async (handle, id) => {
    const finish = finishers.get(handle);
    if (!finish) throw ended();
    return finish(id);
  });
}

/** One per sign-in. Only an authenticated channel on that Connection can give out a handle. */
export function personalTodoSession(connection: Pick<Connection, 'channel' | 'link'>, credential: AbortSignal) {
  const { link } = connection;
  let active: PersonalTodoHandle | undefined;

  function acquire(): PersonalTodoHandle | null {
    if (active?.isCurrent()) return active;
    const channel = connection.channel;
    if (credential.aborted || connection.link !== link || !channel || channel.closed) return null;

    const disconnected = new AbortController();
    const signal = AbortSignal.any([credential, disconnected.signal]);
    channel.onClose(() => disconnected.abort());

    const isCurrent = (): boolean => {
      if (credential.aborted || channel.closed || connection.channel !== channel || connection.link !== link) disconnected.abort();
      return !signal.aborted;
    };

    function subscribeRevoked(listener: () => void): () => void {
      if (isCurrent()) signal.addEventListener('abort', listener, { once: true });
      else listener();
      return () => signal.removeEventListener('abort', listener);
    }

    function send<M extends Read | 'tasks.finish'>(method: M, params?: ParamsOf<M>): Promise<ResultOf<M>> {
      return new Promise((resolve, reject) => {
        if (!isCurrent()) throw ended();
        const off = subscribeRevoked(() => reject(ended()));
        // Connection has one live channel. HostedLink.call takes it synchronously, with unique
        // ids on that link. No await or rpc.call (which could queue on a successor) before send.
        link.call(method, params).then(
          (value) => {
            off();
            if (isCurrent()) resolve(value as ResultOf<M>);
            else reject(ended());
          },
          (error) => { off(); reject(error); },
        );
      });
    }

    function call<M extends Read>(method: M, params?: ParamsOf<M>): Promise<ResultOf<M>> {
      if (method !== 'session.info' && method !== 'todos.list') return Promise.reject(new Error('Unexpected read.'));
      return send(method, params);
    }

    active = Object.freeze({ [bound]: true as const, call, isCurrent, subscribeRevoked });
    finishers.set(active, (id) => send('tasks.finish', { id, status: 'done' }));
    return active;
  }

  return { acquire };
}
