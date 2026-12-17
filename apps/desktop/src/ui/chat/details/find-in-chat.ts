// The one message search of the window: the chat list's search and "Search in this chat" (this chat only, with
// `conversationId`). Point it at D's FindService when it lands; until then use the authorized chat search,
// never read/decrypt the visible transcript or build a second index on the client.
// Owns: when it asks – debounced, again after a reconnect, a late answer of an older search dropped. Never: filters or
// ranks hits itself.
import { useEffect, useState } from 'preact/hooks';
import type { ResultOf } from '../../../shared/api/methods.ts';
import { errorText, rpc } from '../../lib/rpc.ts';
import { useLoad } from '../../lib/use-load.ts';

/** The hits for `text` (null until its first answer; none below `min` characters) and why the last ask failed. */
export function useFindInChat(text: string, min: number, conversationId?: string) {
  const [hits, setHits] = useState<ResultOf<'chats.search'> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setHits(null); setError(null); }, [text, conversationId]); // a new search: never the last one's hits
  useLoad(() => {
    if (text.length < min) return;
    let alive = true;
    const timer = setTimeout(() => {
      rpc.call('chats.search', { text, conversationId, limit: 20 })
        .then((list) => { if (alive) { setHits(list); setError(null); } })
        .catch((err) => { if (alive) setError(errorText(err)); });
    }, 250);
    return () => { alive = false; clearTimeout(timer); };
  }, [text, conversationId]);
  return { hits, error };
}
