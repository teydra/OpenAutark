// People: the friends outside every company, reached from the menu with the person's name. One layer for both homes: the whole
// screen on a phone, a panel beside the sidebar on a PC, where the work behind it stays usable. The request of somebody new and a
// ring stand above whatever is open. Mounted once by Shell.tsx and by PhoneHome.tsx.
// Owns: the frame, its heading and Back, the card of a new request. Never: a view's content (PeopleView.tsx, ChatView.tsx).

import { createPortal } from 'preact/compat';
import { useEffect, useRef } from 'preact/hooks';
import { DEFAULT_RINGTONE } from '../../../shared/model/ringtone.ts';
import { tryTone } from '../../chat/call/ring-tone.ts';
import { addBackLayer } from '../../lib/back-layers.ts';
import { confirm } from '../../lib/dialog.tsx';
import { Icon } from '../../lib/icons.tsx';
import { isMobile } from '../../lib/platform.ts';
import { toastError } from '../../lib/toasts.ts';
import { Button, IconButton } from '../../lib/ui.tsx';
import { askMyId, friendsHere } from '../my-id/door.ts';
import { callFriend, friendCall, hangUp, setBusy } from './call-here.ts';
import { CallBar, RingCard } from './CallCard.tsx';
import { ChatView } from './ChatView.tsx';
import { AddedView, AddView, AskingView, CodeView, DigitsView, ListView } from './PeopleView.tsx';
import { back, chats, clearDone, close, drafts, friends, personOf, put, seen, show, startFriends, view } from './state.ts';
import type { PeopleView } from './state.ts';
import * as say from './words.ts';

const TITLES: Record<Exclude<PeopleView['at'], 'chat'>, string> = { list: say.PEOPLE, add: say.ADD, digits: say.ADD, asking: 'Request', code: 'Your code', added: say.PEOPLE };

async function remove(id: string, name: string) {
  if (!await confirm({ title: say.removeTitle(name), body: say.REMOVE_BODY, confirmLabel: 'Remove', danger: true })) return;
  // A call with them ends first, while there still is a way to say so. A way that hangs is not waited for.
  if (friendCall.peek()?.id === id) await Promise.race([hangUp(), new Promise((done) => setTimeout(done, 2_000))]);
  try {
    put(await askMyId('myId.friendRemove', { id }));
    drafts.delete(id);
    const { [id]: _gone, ...rest } = chats.peek();
    chats.value = rest;
  } catch (error) { toastError(error); }
}

function RequestCard({ phone }: { phone: boolean }) {
  const asking = friends.value?.asking;
  const at = view.value?.at;
  const fresh = !!asking && asking.until !== seen.value && at !== 'asking';
  useEffect(() => { if (fresh) tryTone(DEFAULT_RINGTONE); }, [fresh, asking?.until]);
  if (!fresh) return null;
  const no = async () => {
    seen.value = asking.until;
    try { put(asking.tap ? await askMyId('myId.friendTap', { id: asking.tap.id, yes: false }) : await askMyId('myId.friendNo')); } catch (error) { toastError(error); }
  };
  return createPortal(
    <section class={`friend-request${phone ? ' phone' : ''}`} role="alertdialog" aria-label={say.asksTitle(asking.tap?.name)}>
      <p><Icon name="user-plus" size={20} /><strong>{say.asksTitle(asking.tap?.name)}</strong></p>
      <div class="friends-buttons">
        <Button onClick={() => void no()}>Decline</Button>
        <Button variant="primary" onClick={() => show({ at: 'asking' })}>Open</Button>
      </div>
    </section>, document.body);
}

function Layer({ at, phone }: { at: PeopleView; phone: boolean }) {
  const box = useRef<HTMLElement>(null);
  const friend = at.at === 'chat' ? personOf(at.id) : undefined;
  const place = at.at === 'chat' ? `chat ${at.id}` : at.at;
  useEffect(() => addBackLayer({ open: () => view.peek() !== null, close, back, under: true }), []);
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    return () => { if (from?.isConnected) from.focus(); };
  }, []);
  // Every view begins at its first field or sentence; one that has neither (a chat on a phone) at its heading.
  useEffect(() => { const root = box.current; (root?.querySelector<HTMLElement>('[data-first]:not(:disabled)') ?? root?.querySelector<HTMLElement>('h2'))?.focus({ preventScroll: true }); }, [place, !friends.value]);
  const talking = friendCall.value !== null && friendCall.value.is !== 'over';
  const returns = phone || at.at !== 'list';
  const title = friend ? friend.name : at.at === 'chat' ? say.PEOPLE : TITLES[at.at];
  return (
    <section ref={box} class={`friends-layer${phone ? ' phone' : ''}`} role="dialog" aria-modal={phone || undefined} aria-label={title}
      onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); back(); } }}>
      <header class={`friends-head${returns ? ' returns' : ''}`}>
        {returns && <IconButton icon="arrow-left" label="Back" onClick={back} />}
        <h2 tabIndex={-1} dir="auto">{title}</h2>
        {friend && <>
          <IconButton icon="phone" label={`Call ${friend.name}`} disabled={talking} onClick={() => callFriend(friend)} />
          <IconButton icon="trash" label={say.REMOVE} onClick={() => void remove(friend.id, friend.name)} />
        </>}
        {!phone && <IconButton icon="x" label="Close" onClick={close} />}
      </header>
      <CallBar />
      {!friends.value || at.at === 'list' ? <ListView />
        : friend ? <ChatView key={friend.id} friend={friend} phone={phone} />
          : at.at === 'add' ? <AddView /> : at.at === 'digits' ? <DigitsView /> : at.at === 'asking' ? <AskingView /> : at.at === 'code' ? <CodeView />
            : at.at === 'added' ? <AddedView onWrite={(id) => { show({ at: 'chat', id }); void clearDone(); }} /> : <ListView />}
    </section>
  );
}

/** `busy`: a call of a company holds the person. `phone`: this page is a phone's whatever its width. */
export function FriendsLayer({ busy, phone: always }: { busy?: () => boolean; phone?: boolean }) {
  const here = friendsHere();
  useEffect(() => (here ? startFriends() : undefined), [here]);
  useEffect(() => { setBusy(busy ?? (() => false)); return () => setBusy(() => false); }, [busy]);
  if (!here) return null;
  const phone = !!always || isMobile.value;
  const at = view.value;
  return <>
    {at ? <Layer at={at} phone={phone} /> : <CallBar floats />}
    <RequestCard phone={phone} />
    <RingCard phone={phone} />
  </>;
}
