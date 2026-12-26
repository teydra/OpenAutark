// The one message search of the window: the chat list's search and "Search in this chat" (this chat only, with
// `conversationId`). Point it at D's FindService when it lands; until then use the authorized chat search,
// never read/decrypt the visible transcript or build a second index on the client.
// Owns: when it asks – debounced, again after a reconnect, a late answer of an older search dropped. Never: filters or
// ranks hits itself.
import { useMemo, useRef, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import type { ResultOf } from '../../../shared/api/methods.ts';
import { errorText, rpc } from '../../lib/rpc.ts';
import { session } from '../../lib/session.ts';
import { useLoad } from '../../lib/use-load.ts';

// A removed chat may have had only search hits here (a task's room outside the current list).
const revision = signal(0);
const invalidate = () => { revision.value = revision.peek() + 1; };
rpc.on('conversation.removed', invalidate);

type Answer = { request: object; hits: ResultOf<'chats.search'> | null; error: string | null };

/** The hits for `text` (null until its first answer; none below `min` characters) and why the last ask failed. */
export function useFindInChat(text: string, min: number, conversationId?: string, scope?: string) {
  const version = revision.value, viewer = session.value;
  const request = useMemo(() => ({}), [text, min, conversationId, scope, version, viewer]);
  const latest = useRef(request);
  latest.current = request;
  const current = () => latest.current === request && version === revision.peek() && viewer === session.peek();
  const [answer, setAnswer] = useState<Answer | undefined>(undefined);
  useLoad(() => {
    if (text.length < min) return;
    let alive = true;
    const timer = setTimeout(() => {
      rpc.call('chats.search', { text, conversationId, limit: 20, ...(!conversationId ? { sidebar: true } : {}) })
        .then((list) => { if (alive && current()) setAnswer({ request, hits: list, error: null }); })
        .catch((err) => { if (alive && current()) setAnswer((last) => ({ request, hits: last?.request === request ? last.hits : null, error: errorText(err) })); });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [request]);
  // A render with a new query or viewer must already be empty, before the next effect runs.
  const shown = answer?.request === request ? answer : undefined;
  return { hits: shown?.hits ?? null, error: shown?.error ?? null, current };
}
