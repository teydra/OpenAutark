// Message list with simple windowing: only the newest WINDOW messages are rendered; scrolling
// near the top widens the window and loads older pages; the scroll position stays anchored.
// Sticks to the bottom while new messages or row updates arrive if the user was at the bottom – also when
// the list or its content changes size (a side panel opening, an image loading).
// Bursts of status lines collapse into one expandable line; a jump to a line inside a collapsed
// burst lands on the burst. The "New messages" divider sits before the first new message since the
// start ChatView captured; "↓ N new" counts new messages below the visible part and goes to the newest.
// 13.11.2026: only real messages – who works shows in the live bar above the composer (LiveBar.tsx), never here.
// Owner 24.11.2026: the person's lines on their way stand after the messages and a send scrolls to them; each own message
// gets its ticks (receipts.ts, read from the chat's members, agent placement and – identity-sync P6 – the devices whose
// version vector holds the line, line-receipts.ts). Einfach-Runde 29.11.2026: a line on its
// way is an ordinary message of the list (state 'sending', store.ts) that MessageItem draws with the clock – no second renderer.
// 04.12.2026: a jump to a line (focusMessage – search hits, task links, the ask strip, tasks/jump.ts) pages older lines in
// here, bounded, once the chat's own page is loaded – the one copy of that; a jump that finds no line ends quietly. A task's
// room starts with its start message (TaskStart.tsx) once its first line is loaded; a person's part with no line of its own is
// drawn the same way at the time it was made, and a jump finds it there like a line (22.12.2026). A list that cannot scroll up to its older
// lines – a short room, or a chat whose newest rows fold into one call item – fetches them by itself (list-fill.ts).
// 21.12.2026 (2.1.88): any move up off the end leaves the bottom, and a finger on the list holds it – no stick moves it under the
// finger; away from the newest line the window keeps its oldest line while new ones arrive. 22.12.2026: also not a change of the
// list's box (the live bar opening or closing) in the frame of the finger's first move; and a slip of a few px is no scroll up,
// however far that box took the newest line away meanwhile (SLIP).
// Owns: windowing, scroll anchoring, paging to a jump's line, the divider's place and the pill count.
// Never: message markup (MessageItem), the grouping into rows (message-rows.ts) or what counts as new (catch-up.ts).

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { VNode } from 'preact';
import { storeRead } from '../lib/local-store.ts';
import { agentMap, conversationMap, historyComplete, isSending, listIsLive, loadOlder, messagesFor, systemInfo } from '../lib/store.ts';
import { receiptFor } from './receipts.ts';
import { useLineReceipts } from './line-receipts.ts';
import { focusMessage } from '../lib/shell-state.ts';
import { toastError } from '../lib/toasts.ts';
import { Spinner } from '../lib/ui.tsx';
import { MessageItem, StatusGroup } from './MessageItem.tsx';
import { supersededCards } from './model-limit.ts';
import { catchUp, isNew, type CatchUpStart } from './catch-up.ts';
import { burstLineFor, groupRows, rowHas, type Row } from './message-rows.ts';
import { NewPill, UnreadDivider } from './UnreadDivider.tsx';
import { CallTranscript } from './call/CallTranscript.tsx';
import { TaskStart } from './TaskStart.tsx';
import { partStarts, startIdOf, startOnItsWay } from './task-start.ts';
import { taskViews } from '../lib/task-map.ts';
import { fillsOlder, NEAR_TOP } from './list-fill.ts';
import { fingerHold } from './finger-hold.ts';

const WINDOW = 80; // rendered messages initially
const STEP = 40; // widened by this when scrolling up
const MAX_WINDOW = 400; // trimmed back when the user returns to the bottom
const MAX_PAGES = 15; // a jump pages back this far at most
const SLIP = 16; // px: a move up by no more than this is a nudge (a trackpad's tail, a thumb's slip), not a scroll up

/** The element a message is found under: its own, or its collapsed status burst's (message-rows.ts). */
function elementFor(root: HTMLElement, rows: Row[], messageId: string): Element | null {
  const find = (id: string) => root.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
  const line = burstLineFor(rows, messageId);
  return find(messageId) ?? (line ? find(line) : null);
}

/** The topmost line on screen and where it stands. */
function lineInView(scroller: HTMLElement): { el: Element; at: number } | undefined {
  const edge = scroller.getBoundingClientRect().top;
  const el = [...scroller.querySelectorAll('[data-message-id]')].find((line) => line.getBoundingClientRect().bottom > edge);
  return el && { el, at: el.getBoundingClientRect().top };
}

export function MessageList(props: { conversationId: string; loading: boolean; start?: CatchUpStart | null }) {
  const { conversationId } = props;
  const list = messagesFor(conversationId).value;
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  /** scrollTop at the last scroll event: only a move up (the person, or a jump) leaves the bottom. */
  const lastTop = useRef(0);
  /** How far (px) the person has moved the list up since it left the newest line; null at that line, and once it was more than a slip. */
  const slip = useRef<number | null>(null);
  /** The scroller's size as the resize observer last saw it ("w x h"). */
  const box = useRef('');
  const anchor = useRef<{ height: number; top: number; line?: { el: Element; at: number } } | null>(null);
  /** A finger is on the list: the person holds it, and nothing sticks it to the newest line under them. */
  const touching = useRef(false);
  /** The oldest rendered line, and how many lines were rendered. */
  const first = useRef<string | null>(null);
  const shownCount = useRef(0);
  /** Messages up to this seq were on screen: the pill counts only newer ones. */
  const seen = useRef(0);
  const [below, setBelow] = useState(0);
  const [windowSize, setWindowSize] = useState(WINDOW);
  const [loadingOlder, setLoadingOlder] = useState(false);
  /** The jump being paged to and the pages it took; the list length and window the list last filled itself at. */
  const paging = useRef<{ id: string; pages: number } | null>(null);
  const filled = useRef('');
  const room = conversationMap.value.get(conversationId)?.task === true;
  const live = listIsLive(conversationId);
  /** The room's first line is here: its history ended, or it holds none (a phone's own copy never says it ended). */
  const complete = historyComplete.has(conversationId) || (live && storeRead.value && !list.some((message) => !isSending(message)));
  // Away from the newest line, and under a finger, the window keeps its oldest line: new lines below grow it instead of
  // sliding it, which took a line off the top above the one being read – the browser's own scroll anchoring missed that at
  // times (2.1.88). It grows to MAX_WINDOW lines (or the window paged up to) and slides beyond; a kept line deleted keeps the count.
  const slid = Math.max(0, list.length - windowSize);
  let start = slid;
  if ((!atBottom.current || touching.current) && first.current) {
    const kept = list.findIndex((message) => message.id === first.current);
    start = Math.max(0, list.length - Math.max(windowSize, MAX_WINDOW), Math.min(kept === -1 ? list.length - shownCount.current : kept, slid));
  }
  const visible = list.slice(start);
  // Lines coming in above the ones on screen while the person is away from the end or holds the list – a phone's history right
  // after its first screen (24.12.2026, pwa/local-page.ts), an older page – move nothing the person sees, also where the browser
  // itself keeps no line in place (WKWebView).
  if (scroller.current && first.current && !anchor.current && (!atBottom.current || touching.current) && visible.findIndex((message) => message.id === first.current) > 0) {
    anchor.current = { height: scroller.current.scrollHeight, top: scroller.current.scrollTop, line: lineInView(scroller.current) }; // the line itself: new ones may come in below at the same moment
  }
  first.current = visible[0]?.id ?? null;
  shownCount.current = visible.length;
  const rows = groupRows(visible);
  const held = taskViews.value.has(conversationId);
  /** The person's parts without a line of their own, and whether `at` lies in the lines from index `from` on (an older one's place is not here yet). */
  const parts = room ? partStarts(taskViews.value.get(conversationId)?.steps ?? [], conversationId, list) : [];
  const within = (at: number, from: number) => (from === 0 && complete) || (list[from] !== undefined && at >= list[from].createdAt);
  const lastSeq = list.length ? list[list.length - 1].seq : 0;
  const info = catchUp(list, props.start);
  const self = systemInfo.value?.deviceId;
  const known = agentMap.value;
  /** The agent runs on the device this window talks to (no deviceId, or that device's): its cursor counts in this device's seqs ('seen'). Never a delivery proof – the runtime's receipts (lineReceipts) are the one source for that. */
  const agentHere = (agentId: string) => { const agent = known.get(agentId); return !!self && !!agent && !agent.archivedAt && (!agent.deviceId || agent.deviceId === self); };
  /** identity-sync P6: which devices hold the visible own lines (their version vectors – line-receipts.ts). */
  const receipts = useLineReceipts(conversationId, visible.filter((message) => message.authorKind === 'human' && message.state === 'final').slice(-60).map((message) => message.id));
  const unsent = list.filter(isSending).length;
  const unsentBefore = useRef(unsent);
  if (unsent > unsentBefore.current) atBottom.current = true; // a line just sent: the chat goes to it, as after any send
  unsentBefore.current = unsent;

  /** "↓ N new": new messages after `seen` whose top is below the visible part. */
  const measure = () => {
    const el = scroller.current;
    let count = 0;
    if (el && !atBottom.current) {
      const limit = el.getBoundingClientRect().bottom;
      for (let i = visible.length - 1; i >= 0 && visible[i].seq > seen.current; i--) {
        if (!isNew(visible[i], seen.current)) continue;
        const node = el.querySelector(`[data-message-id="${CSS.escape(visible[i].id)}"]`);
        if (!node) continue;
        if (node.getBoundingClientRect().top < limit) break;
        count++;
      }
    }
    if (count !== below) setBelow(count);
  };

  /** The list's own offset writes: the next scroll event measures the person's move from where the list put it. */
  const scrollTo = (el: HTMLElement, top: number) => {
    el.scrollTop = top;
    lastTop.current = el.scrollTop;
  };

  // Keep the viewport stable when content is prepended; stick to bottom otherwise – never under a finger.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (anchor.current) {
      const { height, top, line } = anchor.current;
      scrollTo(el, line?.el.isConnected ? el.scrollTop + line.el.getBoundingClientRect().top - line.at : el.scrollHeight - height + top);
      anchor.current = null;
    } else if (atBottom.current && !touching.current) {
      scrollTo(el, el.scrollHeight);
      seen.current = lastSeq;
    }
  });

  useLayoutEffect(measure);

  // A list at the newest message stays there when its box or its content changes size without a
  // render here – a side panel or the workspace pane narrowing the chat (taller lines), an image
  // loading: the browser keeps the offset (or its scroll anchor, a line in view), which would leave
  // the newest lines below the fold. The browser's own scroll event for such a change arrives
  // before the observer: onScroll leaves the "at the bottom" state alone while the box size differs
  // from the one it last saw (`box`), so it is the layout that moved, not the person – except under a
  // finger, where nothing sticks and every move is the person's.
  useEffect(() => {
    const el = scroller.current;
    const column = el?.firstElementChild;
    if (!el || !column) return;
    const stick = () => {
      box.current = `${el.clientWidth}x${el.clientHeight}`;
      if (atBottom.current && !anchor.current && !touching.current) scrollTo(el, el.scrollHeight);
    };
    const observer = new ResizeObserver(stick);
    observer.observe(el);
    observer.observe(column);
    return () => observer.disconnect();
  }, []);

  // 21.12.2026 (2.1.88): a finger on the list holds it. A phone draws the list again for every synced page, every streamed
  // part and receipt; each drawing stuck it back to the newest line under the finger, so scrolling up jittered a few pixels
  // and a slow finger never got away. While the finger is down nothing sticks; lifted at the end, the list sticks again. Any
  // move up leaves the end, so a nudge that comes to rest within SLIP of it is the end again – also one that moved no further
  // than that while the end itself went away under the finger (3.1.26: the live bar opening left the list 50 px short for good).
  // Passive listeners: the browser's scrolling never waits for them.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const hold = fingerHold(el, window, (held) => {
      touching.current = held;
      if (!held && atBottom.current) scrollTo(el, el.scrollHeight);
    });
    const settle = () => {
      if (atBottom.current || touching.current) return;
      if (slip.current === null && el.scrollHeight - el.scrollTop - el.clientHeight > SLIP) return;
      atBottom.current = true;
      slip.current = null;
      scrollTo(el, el.scrollHeight);
    };
    el.addEventListener('scrollend', settle, { passive: true });
    return () => {
      hold.stop();
      el.removeEventListener('scrollend', settle);
    };
  }, []);

  /** One older page into the list; the window grows by what came. */
  const older = async (): Promise<number> => {
    const shown = list.length - start; // a kept oldest line may have grown the window past windowSize
    setLoadingOlder(true);
    try {
      const added = await loadOlder(conversationId);
      if (added) setWindowSize((size) => Math.max(size, shown) + added);
      return added;
    } finally {
      setLoadingOlder(false);
    }
  };

  /** A jump's line is older than the loaded lines: one more page once the chat's own page is here – the jump ends when none is left. */
  const pageTo = (messageId: string) => {
    if (loadingOlder || props.loading || !live) return;
    const pages = paging.current?.id === messageId ? paging.current.pages : 0;
    if (historyComplete.has(conversationId) || pages >= MAX_PAGES) {
      paging.current = null;
      if (!startOnItsWay(messageId, held)) focusMessage.value = null;
      return;
    }
    paging.current = { id: messageId, pages: pages + 1 };
    older().catch((error: unknown) => { paging.current = null; focusMessage.value = null; toastError(error, 'Messages could not be loaded'); });
  };

  // Jump to a message requested by search hits, task links and the ask strip.
  useEffect(() => {
    const target = focusMessage.value;
    if (!target || target.conversationId !== conversationId) return;
    let index = list.findIndex((message) => message.id === target.messageId);
    const part = index === -1 ? parts.find((item) => startIdOf(item.id) === target.messageId) : undefined;
    if (part && within(part.at, 0)) index = Math.max(0, list.findLastIndex((message) => message.createdAt <= part.at)); // the line it stands after
    if (index === -1) { pageTo(target.messageId); return; }
    paging.current = null;
    if (index < start) { setWindowSize(list.length - index + 10); return; }
    requestAnimationFrame(() => {
      const root = scroller.current;
      const el = root ? elementFor(root, rows, target.messageId) : null;
      el?.scrollIntoView({ block: 'center' });
      el?.classList.add('flash');
      setTimeout(() => el?.classList.remove('flash'), 1600);
      atBottom.current = false;
      slip.current = null;
      focusMessage.value = null;
    });
  }, [focusMessage.value, list.length, start, loadingOlder, live, parts.length, held]);

  // Older lines no scroll can reach – the rows do not fill the box (a long call folds into one item, list-fill.ts), or a
  // widening at the top added no height – are fetched by the list itself, once per list length and window; a task's room
  // so reaches its start message.
  useEffect(() => {
    const el = scroller.current;
    const key = `${list.length}:${windowSize}`;
    if (!el || !live || filled.current === key) return;
    const view = { older: start > 0 || !complete, busy: loadingOlder || props.loading, overflows: el.scrollHeight > el.clientHeight, stuckAtTop: !atBottom.current && el.scrollTop < NEAR_TOP };
    if (!fillsOlder(view)) return;
    filled.current = key;
    void widen();
  }, [complete, start, loadingOlder, props.loading, live, list.length, windowSize]);

  const widen = async () => {
    const el = scroller.current;
    if (!el || loadingOlder) return;
    anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    if (start > 0) { setWindowSize(list.length - start + STEP); return; }
    if (historyComplete.has(conversationId)) { anchor.current = null; return; }
    try {
      if (!(await older())) anchor.current = null;
    } catch {
      anchor.current = null;
    }
  };

  const toNewest = () => {
    const el = scroller.current;
    if (!el) return;
    atBottom.current = true;
    seen.current = lastSeq;
    scrollTo(el, el.scrollHeight);
    setBelow(0);
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const moved = el.scrollTop - lastTop.current;
    lastTop.current = el.scrollTop;
    // the box changed size since the observer last saw it: the layout moved the offset, not the person – unless a finger is on
    // the list. 22.12.2026: the live bar closing as an answer landed (the list 50 px taller) in the frame of the finger's first
    // scroll stuck the list to the newest line under the finger – 1123 px at once on CI (PR 922, 925); under a finger the move
    // is measured like any other below.
    if (atBottom.current && !touching.current && box.current && box.current !== `${el.clientWidth}x${el.clientHeight}`) { scrollTo(el, el.scrollHeight); return; }
    // Content that grew below (a live tool row, a streamed line) before the stick ran is no reason to leave the bottom, nor
    // content that shrank (the offset stays at the end). Only the person moves the list up and off the end – wheel, keys, the
    // scrollbar, a finger – and by any amount: a slow finger on a phone moves under a pixel per event, and near the end
    // counted as the bottom, so its move was stuck back (2.1.88). Near the end is the bottom again.
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (moved < 0 && gap > 1) {
      if (atBottom.current) slip.current = 0;
      atBottom.current = false;
    } else if (gap < 48) atBottom.current = true;
    else if (atBottom.current && !touching.current) { scrollTo(el, el.scrollHeight); return; }
    if (atBottom.current) slip.current = null;
    else if (slip.current !== null) {
      slip.current = Math.max(0, slip.current - moved); // reading on down saves up nothing for a later pull up
      if (slip.current > SLIP) slip.current = null; // a real scroll up, for good
    }
    if (atBottom.current) seen.current = lastSeq;
    if (el.scrollTop < NEAR_TOP) void widen();
    if (atBottom.current && !touching.current && windowSize > MAX_WINDOW) setWindowSize(WINDOW);
    measure();
  };

  const nodes: VNode[] = [];
  const divider = () => <UnreadDivider key="unread-divider" count={info!.count} />;
  const members = conversationMap.value.get(conversationId)?.members ?? [];
  const replaced = supersededCards(rows.flatMap((row) => (row.kind === 'message' ? [row.message] : []))); // "too small" cards a newer one has replaced
  const shownParts = parts.filter((part) => within(part.at, start));
  /** The parts made before `time` that are not drawn yet. */
  const partsBefore = (time: number) => { while (shownParts.length && shownParts[0].at < time) { const { id } = shownParts.shift()!; nodes.push(<TaskStart key={startIdOf(id)} taskId={id} roomId={conversationId} lines={list} />); } };
  for (const row of rows) {
    partsBefore((row.kind === 'message' ? row.message : row.messages[0]).createdAt);
    if (info && rowHas(row, info.dividerBefore)) nodes.push(divider());
    const held = row.kind === 'message' ? receipts[row.message.id] : undefined;
    const receipt = row.kind === 'message' ? receiptFor(row.message, members, (memberId) => Boolean(held?.members.includes(memberId)), agentHere, (memberId) => Boolean(held?.seen?.includes(memberId))) : undefined;
    nodes.push(row.kind === 'call'
      ? <CallTranscript key={row.callId} messages={row.messages} />
      : row.kind === 'message'
      ? <MessageItem key={row.message.id} message={row.message} receipt={receipt} superseded={replaced.has(row.message.id)} />
      : <StatusGroup key={row.messages[0].id} messages={row.messages} />);
  }
  partsBefore(Infinity);

  return (
    <div class="message-scroller" ref={scroller} onScroll={onScroll}>
      <div class="message-column" role="log" aria-live="polite" aria-relevant="additions">
        {loadingOlder && storeRead.value && <div class="older-loading"><Spinner size={14} /></div>}
        {props.loading && storeRead.value && <div class="older-loading"><Spinner size={16} /></div>}
        {room && start === 0 && complete && <TaskStart taskId={conversationId} roomId={conversationId} lines={list} />}
        {nodes}
        <NewPill count={below} onClick={toNewest} />
      </div>
    </div>
  );
}
