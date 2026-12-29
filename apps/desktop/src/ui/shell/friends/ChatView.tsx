// The chat with one friend: lines, a field, send. What a friend writes is plain text and nothing in it acts by itself; a link
// opens only by a tap. A line of ours shows a clock until a device of the friend has it.
// Owns: those lines and the field. Never: data or code of a company's chat (only its look, styles/friends.css).

import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Friend, FriendLine } from '../../../shared/model/friends.ts';
import { FRIEND_TEXT_MAX } from '../../../shared/model/friends.ts';
import { relativeDay, time } from '../../lib/format.ts';
import { Icon } from '../../lib/icons.tsx';
import { openExternal } from '../../lib/platform.ts';
import { toastError } from '../../lib/toasts.ts';
import { Button, IconButton, Spinner } from '../../lib/ui.tsx';
import { askMyId } from '../my-id/door.ts';
import { chats, drafts, loadChat, loadOlder, send } from './state.ts';
import type { Outgoing } from './state.ts';
import * as say from './words.ts';

/** Plain text in pieces: every second one is a web address, without the full stop or bracket a sentence puts behind it. */
export const linkPieces = (text: string): string[] => text.split(/(https?:\/\/[^\s<>"]*[^\s<>"'.,;:!?)\]}])/i);

const Text = ({ text }: { text: string }) => <span class="friend-text" dir="auto">{linkPieces(text).map((piece, at) => (at % 2
  ? <a key={at} href={piece} rel="noopener noreferrer" onClick={(event) => { event.preventDefault(); openExternal(piece); }}>{piece}</a> : piece))}</span>;

function Line({ line, waits, onAgain }: { line: FriendLine | Outgoing; waits: boolean; onAgain?: () => void }) {
  const mine = !('mine' in line) ? onAgain !== undefined || waits : !!line.mine;
  return (
    <li class={`friend-line${mine ? ' mine' : ''}`}>
      <span class="sr-only">{mine ? 'You' : 'Friend'}: </span>
      <Text text={line.text} />
      <span class="friend-at">{time(line.at)}{waits && !onAgain && <><Icon name="clock" size={12} /><span class="sr-only">{say.WAITS}</span></>}</span>
      {onAgain && <button type="button" class="friend-again" onClick={onAgain}>{say.NOT_SENT}</button>}
    </li>
  );
}

/** Tells the engine that the lines were seen: only while this chat really is in front of the person. */
function useRead(friend: Friend) {
  useEffect(() => {
    if (!friend.unread) return undefined;
    const read = () => { if (document.visibilityState === 'visible') askMyId('myId.friendRead', { id: friend.id }).catch(() => {}); };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [friend.id, friend.unread]);
}

export function ChatView({ friend, phone }: { friend: Friend; phone: boolean }) {
  const { id, name } = friend;
  const open = chats.value[id];
  const [text, setText] = useState(drafts.get(id) ?? '');
  const [older, setOlder] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => { void loadChat(id); }, [id]);
  useRead(friend);
  useLayoutEffect(() => { // the field grows with its lines, up to its max-height
    const box = field.current;
    if (!box) return;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight + 2}px`;
  }, [text]);
  const write = (next: string) => { drafts.set(id, next); setText(next); };
  const go = () => {
    if (!text.trim()) return;
    void send(id, text.trim());
    write('');
    scroll.current?.scrollTo({ top: 0 }); // the lines are laid from the bottom: 0 is the newest
    field.current?.focus();
  };
  const kept = open?.chat?.lines ?? [];
  const more = () => { setOlder(true); loadOlder(id).catch((error) => toastError(error)).finally(() => setOlder(false)); };
  let day = '';
  return <>
    <div class="friends-scroll friend-chat" ref={scroll} tabIndex={0} role="region" aria-label={`Chat with ${name}`}>
      <div>
        {open?.chat?.more && <p class="friend-day"><Button busy={older} onClick={more}>{say.OLDER}</Button></p>}
        {!open?.chat && (open?.failed
          ? <p class="friend-day" role="alert">The messages are not here right now. <Button onClick={() => void loadChat(id)}>Try again</Button></p>
          : <p class="friend-day"><Spinner size={16} /></p>)}
        {open?.chat && !kept.length && !open.out.length && <p class="friend-day">{say.FIRST_LINE(name)}</p>}
        <ol class="friend-lines" role="log" aria-label="Messages">
          {kept.map((line) => {
            const today = relativeDay(line.at);
            const fresh = today !== day;
            day = today;
            return <Fragment key={line.id}>{fresh && <li class="friend-day">{today}</li>}<Line line={line} waits={!!line.mine && !line.got} /></Fragment>;
          })}
          {open?.out.map((line) => <Line key={line.id} line={line} waits {...(line.failed ? { onAgain: () => void send(id, line.text, line) } : {})} />)}
        </ol>
      </div>
    </div>
    <form class="friend-write" onSubmit={(event) => { event.preventDefault(); go(); }}>
      <textarea ref={field} rows={1} class="input" data-first={phone ? undefined : true} dir="auto" maxLength={FRIEND_TEXT_MAX} enterkeyhint={phone ? 'enter' : 'send'} aria-label={say.WRITE_TO(name)} placeholder={say.WRITE_TO(name)} value={text}
        onInput={(event) => write(event.currentTarget.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !phone) { event.preventDefault(); if (!event.repeat) go(); } }} />
      <IconButton type="submit" class="friend-send" icon="arrow-up" label="Send" disabled={!text.trim()} onPointerDown={(event) => event.preventDefault() /* the keyboard stays */} />
    </form>
  </>;
}
