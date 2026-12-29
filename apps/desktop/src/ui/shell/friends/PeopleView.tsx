// The views of People up to the chat: the list, adding by nine digits or a code, the four digits that are told, the request
// where they are typed, the own code, and "was added". Boxes, number and copied link are My ID's own (my-id/ask.tsx, join.tsx).
// A friend gets the chat and nothing else, so number and digits stand in fields of the page, not on the app's own pad.
// Owns: those views. Never: the frame around them (FriendsLayer.tsx), a name of who asks as if it were proved.

import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Friend, FriendCode, Friends } from '../../../shared/model/friends.ts';
import { listTime } from '../../lib/format.ts';
import { Icon } from '../../lib/icons.tsx';
import { Button, IconButton, Spinner } from '../../lib/ui.tsx';
import { groupDigits, typedCode } from '../../settings/connect-text.ts';
import { useSubmit } from '../../settings/controls.tsx';
import { Badge } from '../LocalProfile.tsx';
import { DigitBoxes } from '../my-id/ask.tsx';
import { whole } from '../my-id/bar.tsx';
import { askMyId, canScan, qrOn, scanFriend } from '../my-id/door.ts';
import { readMyNumber } from '../my-id/join.tsx';
import { usePassed } from '../my-id/state.ts';
import { back, friends, loadFriends, put, show, unheard } from './state.ts';
import * as say from './words.ts';

const Said = ({ children }: { children: ComponentChildren }) => <p class="my-id-error" role="alert">{children}</p>;
const Waits = ({ children }: { children: ComponentChildren }) => <p data-first tabIndex={-1} class="my-id-wait" role="status"><Spinner size={16} label="" />{children}</p>;

/** The own nine digits, to tell somebody. */
function OwnNumber({ number }: { number: string }) {
  const [copied, setCopied] = useState(false);
  const digits = groupDigits(number);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1_600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <p class="friends-own">
      <span>Your My ID</span> <span class="my-id-number">{digits}</span>
      <IconButton icon={copied ? 'check' : 'copy'} size="small" label="Copy My ID" onClick={() => { navigator.clipboard.writeText(digits).then(() => setCopied(true), () => {}); }} />
      <span class="sr-only" role="status">{copied ? 'Copied' : ''}</span>
    </p>
  );
}

function Row({ friend }: { friend: Friend }) {
  const { last, unread } = friend;
  return (
    <li>
      <button type="button" class={`friends-row${unread ? ' unread' : ''}`} onClick={() => show({ at: 'chat', id: friend.id })}>
        <Badge name={friend.name} size={36} />
        <span class="friends-words"><span class="friends-name" dir="auto">{friend.name}</span><span class="friends-last" dir="auto">{say.lastLine(friend)}</span></span>
        <span class="friends-side">
          {last && <span class="friends-time">{listTime(last.at)}</span>}
          {!!unread && <span class="friends-count"><span aria-hidden="true">{unread > 99 ? '99+' : unread}</span><span class="sr-only">{unread} unread</span></span>}
        </span>
      </button>
    </li>
  );
}

export function ListView() {
  const state = friends.value;
  if (!state) return <div class="friends-body">{unheard.value ? <><Said>Your friends are not here right now.</Said><Button onClick={() => void loadFriends()}>Try again</Button></> : <Waits>One moment</Waits>}</div>;
  if (state.is === 'no') return <div class="friends-body"><p data-first tabIndex={-1} class="my-id-lead">{say.NO_ID}</p></div>;
  const rows = [...state.friends].sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0) || a.name.localeCompare(b.name));
  return <>
    <div class="friends-scroll">
      {state.asking && <button type="button" class="friends-row ask" onClick={() => show({ at: 'asking' })}>
        <span class="friends-face"><Icon name="user-plus" size={20} /></span>
        <span class="friends-words"><span class="friends-name">{say.asksTitle(state.asking.tap?.name)}</span><span class="friends-last">Tap to answer</span></span>
        <Icon name="caret-right" size={16} />
      </button>}
      {state.adding && !state.adding.stop && <button type="button" class="friends-row ask" onClick={() => show({ at: 'digits' })}>
        <span class="friends-face"><Icon name="clock" size={20} /></span>
        <span class="friends-words"><span class="friends-name">Waiting for your friend</span><span class="friends-last">{state.adding.digits ? 'Tap to see the 4 digits' : 'Tap to see how it stands'}</span></span>
        <Icon name="caret-right" size={16} />
      </button>}
      {rows.length ? <ul class="friends-list" aria-label={say.PEOPLE}>{rows.map((friend) => <Row key={friend.id} friend={friend} />)}</ul>
        : <div class="friends-empty"><Icon name="users" size={28} /><p class="friends-name">{say.NOBODY}</p><p>{say.NOBODY_LINE}</p></div>}
    </div>
    <div class="friends-foot">
      <Button data-first variant="primary" icon="user-plus" onClick={() => show({ at: 'add' })}>{say.ADD}</Button>
      {qrOn.value && <Button onClick={() => show({ at: 'code' })}>{say.SHOW_CODE}</Button>}
      {state.number && <OwnNumber number={state.number} />}
    </div>
  </>;
}

export function AddView() {
  const [typed, setTyped] = useState('');
  const form = useSubmit();
  const { number, url, problem } = readMyNumber(typed);
  // A scanned friend may be added before this answer is here: then "was added" stands already and there are no digits.
  const ask = (started: () => Promise<Friends | null>) => form.submit(async () => { const next = await started(); if (next) { put(next); if (next.adding) show({ at: 'digits' }); } });
  const add = () => { if (number || url) void ask(() => askMyId('myId.friendAdd', url ? { url } : { number })); };
  return (
    <form class="friends-body" onSubmit={(event) => { event.preventDefault(); add(); }}>
      <p class="my-id-lead">{say.ADD_LINE}</p>
      <label class="friends-field"><span>{say.LINK_FIELD}</span>
        <input data-first class="input my-id-number" inputMode="numeric" autoComplete="off" enterKeyHint="go" placeholder="123 456 789" value={typed} readOnly={form.busy}
          onInput={(event) => { form.clear(); setTyped(event.currentTarget.value = typedCode(event.currentTarget.value)); }} /></label>
      {(form.error || problem) && <Said>{form.error || problem}</Said>}
      <div class="friends-buttons">
        <Button type="submit" variant="primary" busy={form.busy} disabled={!number && !url}>Add</Button>
        {canScan() && <Button icon="camera" disabled={form.busy} onClick={() => void ask(scanFriend)}>Scan their code</Button>}
      </div>
      <p class="my-id-small">{say.SAFE_LINE}</p>
    </form>
  );
}

/** This device asks: the four digits to tell, or why it ended. */
export function DigitsView() {
  const adding = friends.value?.adding;
  const stop = useSubmit();
  const again = async (at: 'add' | 'code') => { put(await askMyId('myId.friendStop')); show({ at }); };
  if (!adding) return <div class="friends-body"><p data-first tabIndex={-1} class="my-id-lead">{say.ENDED}</p><div class="friends-buttons"><Button onClick={back}>Back to People</Button></div></div>;
  if (adding.stop) {
    const code = adding.stop === 'wrong' && !canScan() && qrOn.value; // no camera here: they scan
    return (
      <div class="friends-body">
        <p data-first tabIndex={-1} class="my-id-lead" role="alert">{whole(say.stopLine(adding.stop, canScan()))}</p>
        {stop.error && <Said>{stop.error}</Said>}
        <div class="friends-buttons"><Button variant="primary" busy={stop.busy} onClick={() => void stop.submit(() => again(code ? 'code' : 'add'))}>{code ? say.SHOW_CODE : 'Try again'}</Button></div>
      </div>
    );
  }
  return (
    <div class="friends-body">
      {adding.digits ? <>
        <p class="my-id-lead">{say.TELL_DIGITS}</p>
        <DigitBoxes key={adding.digits} value={adding.digits} places={4} label="The 4 digits to tell your friend" />
        <p>{say.TELL_LINE}</p>
        <Waits>Waiting for your friend</Waits>
      </> : <Waits>{adding.scanned ? say.SCANNED_LINE : 'Looking for your friend’s device'}</Waits>}
      {stop.error && <Said>{stop.error}</Said>}
      <div class="friends-buttons"><Button busy={stop.busy} onClick={() => void stop.submit(async () => { put(await askMyId('myId.friendStop')); show(); })}>Cancel</Button></div>
    </div>
  );
}

/** Somebody asks here. It stays as it ended until the person leaves it. */
export function AskingView() {
  const asking = friends.value?.asking;
  const [typed, setTyped] = useState('');
  const [said, setSaid] = useState('');
  const [over, setOver] = useState(false);
  const form = useSubmit();
  const until = useRef(0); // of the request that stood here, for the sentence after it is gone
  if (asking) until.current = asking.until;
  const late = usePassed(until.current) && until.current > 0;
  const no = () => void form.submit(async () => { put(await askMyId('myId.friendNo')); show(); });
  const enter = (digits: string) => {
    setTyped(digits);
    if (digits) { setSaid(''); form.clear(); }
    if (digits.length < 4) return;
    void form.submit(async () => {
      let answer;
      try { answer = await askMyId('myId.friendEnter', { digits }); } finally { setTyped(''); }
      if ('ok' in answer) { await loadFriends(); return; } // "was added" comes with the state
      setSaid(answer.no === 'wrong' ? say.wrongLine(answer.left) : answer.no === 'late' ? say.LATE : say.ENDED);
      if (answer.no !== 'wrong' || answer.left <= 0) setOver(true);
    });
  };
  const spent = over && said === say.wrongLine(0);
  if (over || !asking) return (
    <div class="friends-body">
      <p data-first tabIndex={-1} class="my-id-lead" role="alert">{said || (late ? say.LATE : say.ENDED)}</p>
      <div class="friends-buttons">
        {spent && qrOn.value && <Button variant="primary" onClick={() => show({ at: 'code' })}>{say.SHOW_CODE}</Button>}
        <Button onClick={() => show()}>Back to People</Button>
      </div>
    </div>
  );
  const { tap } = asking;
  return (
    <div class="friends-body">
      <p class="my-id-lead friends-asks">{say.asksTitle(tap?.name)}</p>
      <p>{tap ? say.TAP_LINE : say.ASKING_LINE}</p>
      {!tap && <DigitBoxes value={typed} places={4} label={say.DIGITS_LABEL} busy={form.busy} onType={enter} />}
      {(form.error || said) && <Said>{form.error || said}</Said>}
      <div class="friends-buttons">
        {tap && <Button data-first variant="primary" disabled={form.busy} onClick={() => void form.submit(async () => { put(await askMyId('myId.friendTap', { id: tap.id, yes: true })); })}>Add</Button>}
        <Button disabled={form.busy} onClick={tap ? () => void form.submit(async () => { put(await askMyId('myId.friendTap', { id: tap.id, yes: false })); show(); }) : no}>Decline</Button>
      </div>
      <p class="my-id-small">{say.ASKING_SAFE}</p>
    </div>
  );
}

/** The own code. It is renewed when its time is over while it is still looked at. */
export function CodeView() {
  const [code, setCode] = useState<FriendCode>();
  const [copied, setCopied] = useState(false);
  const form = useSubmit();
  const load = () => void form.submit(async () => { setCopied(false); setCode(await askMyId('myId.friendCode')); });
  const passed = usePassed(code?.until ?? 0);
  useEffect(() => { if (passed) load(); }, [passed, code]);
  const number = friends.value?.number;
  return (
    <div class="friends-body">
      <p data-first tabIndex={-1} class="my-id-lead">{say.CODE_LINE}</p>
      <div class="my-id-code">{code ? <img src={code.qrDataUrl} alt="QR code to add you as a friend" /> : <p role="status">{form.error ? say.CODE_FAILED : ''}</p>}</div>
      {!code && form.error && <div class="friends-buttons"><Button onClick={load}>Try again</Button></div>}
      {number && <OwnNumber number={number} />}
      {code && <button type="button" class="menu-item" onClick={() => { navigator.clipboard.writeText(code.url).then(() => setCopied(true), () => {}); }}>
        <Icon name={copied ? 'check' : 'copy'} size={16} /><span class="menu-label">{say.COPY_LINK}</span></button>}
      <p class="my-id-small" role="status">{copied ? say.LINK_COPIED : ''}</p>
    </div>
  );
}

export function AddedView({ onWrite }: { onWrite: (id: string) => void }) {
  const added = useRef(friends.value?.added);
  if (friends.value?.added) added.current = friends.value.added;
  const who = added.current;
  if (!who) return <ListView />;
  return (
    <div class="friends-body friends-added">
      <Badge name={who.name} size={56} />
      <p class="my-id-lead" role="status">{whole(say.added(who.name))}</p>
      <div class="friends-buttons">
        <Button data-first variant="primary" icon="chat-circle" onClick={() => onWrite(who.id)}>{say.WRITE_TO(who.name)}</Button>
        <Button onClick={back}>Done</Button>
      </div>
    </div>
  );
}
