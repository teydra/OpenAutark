// The meeting screen's parts that the app (MeetingTiles.tsx, MeetingControls.tsx) and the guest page in the browser
// (guest-page.ts) both draw: the grid, a tile, a picture, a shared screen, a round button and the live chat with guests. One
// markup, one meeting.css – the two screens cannot drift apart, and a guest is marked as one the same way on both. Written
// with h(): the website ships this file with its types stripped (apps/website/build.mjs), where there is no JSX.
// Owns: that markup. Never: reads stores, knows who is here (meeting-model.ts) or loads faces and icons itself (Look).

import { createContext, h, type ComponentChildren, type ComponentChild, type ComponentType } from 'preact';
import { usePanel } from './device-rows.ts';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { gridLayout, TILE_GAP, type MeetingTile } from './meeting-model.ts';

export type StageTile = MeetingTile<MediaStream>;

/** How the page around it draws an icon and a tile's face. */
export interface Look<I extends string> {
  icon: ComponentType<{ name: I; size: number }>;
  face: ComponentType<{ tile: StageTile; size: number }>;
}
type TileIcon = 'microphone-slash' | 'x';

/** One picture, always without sound: that comes from the call's audio. */
export function Video(props: { stream: MediaStream; mirrored?: boolean }): ComponentChild {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    node.srcObject = props.stream;
    node.muted = true;
    void node.play().catch(() => undefined);
    return () => { node.srcObject = null; };
  }, [props.stream]);
  return h('video', { ref: video, class: props.mirrored ? 'mirrored' : undefined, autoPlay: true, playsInline: true, muted: true });
}

/** A phone's back camera: what it sees is not mirrored. */
const fromBack = (stream: MediaStream): boolean => stream.getVideoTracks()[0]?.getSettings?.().facingMode === 'environment';

/** What a tile says while this device neither hears nor sees its person. */
const LINK = { connecting: 'Connecting…', failed: 'No connection. Trying again…' };

/** What a person can do on a tile, where the page offers it. */
export interface TileActions {
  /** The host's way to put a guest out. */
  onRemove?(id: string, name: string): void;
  /** Ends what an agent shows. */
  onStop?(agentId: string): void;
}
export interface TileProps<I extends string> extends TileActions { tile: StageTile; face: number; move?: ReturnType<typeof useSelfView>['handle']; look: Look<I | TileIcon> }

/** One person, agent or further shared screen. */
export function Tile<I extends string>(props: TileProps<I>): ComponentChild {
  const { tile, look } = props;
  const word = tile.listening ? 'listening' : tile.next ? 'speaks next' : '';
  const link = tile.link && LINK[tile.link];
  const badge = tile.kind === 'agent' ? 'AI' : tile.guest ? 'Guest' : '';
  const classes = ['meeting-tile', tile.kind, tile.speaking && 'speaking', tile.listening && 'listening', tile.stream && 'live', (!!tile.doing || !!link) && 'busy'].filter(Boolean).join(' ');
  return h('li', { ...props.move, class: classes, 'data-tile': tile.key, 'aria-label': [tile.name, badge, word, link, tile.muted ? 'muted' : '', tile.speaking ? 'speaking' : ''].filter(Boolean).join(', ') },
    tile.stream ? h(Video, { stream: tile.stream, mirrored: tile.self && tile.kind === 'person' && !tile.mirrored && !fromBack(tile.stream) })
      : h('span', { class: 'meeting-face' }, h(look.face, { tile, size: props.face })),
    tile.doing && h('span', { class: 'meeting-doing' }, tile.doing),
    link && h('span', { class: 'meeting-doing meeting-link' }, link),
    h('span', { class: 'meeting-name' },
      h('span', { class: 'meeting-name-text' }, tile.name),
      badge && h('span', { class: 'meeting-ai' }, badge),
      word && h('span', { class: 'meeting-word' }, word)),
    tile.muted && h('span', { class: 'meeting-muted', title: 'Muted' }, h(look.icon, { name: 'microphone-slash', size: 14 })),
    tile.guest && tile.kind === 'person' && props.onRemove && h('button', { type: 'button', class: 'meeting-remove', title: `Remove ${tile.name}`, 'aria-label': `Remove ${tile.name}`, onClick: () => props.onRemove?.(tile.id, tile.name) }, h(look.icon, { name: 'x', size: 14 })),
    tile.kind === 'agent' && tile.stream && props.onStop && h('button', { type: 'button', class: 'meeting-remove', title: `Stop what ${tile.name} shows`, 'aria-label': `Stop what ${tile.name} shows`, onClick: () => props.onStop?.(tile.id) }, h(look.icon, { name: 'x', size: 14 })),
  );
}

const CORNER = 'meeting-self-corner';
function lastCorner(): string {
  try {
    const saved = localStorage.getItem(CORNER);
    if (saved && /^(top|bottom)-(left|right)$/.test(saved)) return saved;
  } catch { /* a private browser may not allow storage */ }
  return 'bottom-right';
}

/** Keep the same video and pointer capture as the tile leaves the grid. Its frame excludes the controls, asks and captions. */
function useSelfView(phone: boolean) {
  const [corner, setCorner] = useState(lastCorner);
  const [detached, setDetached] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const floating = phone || detached || !!position;
  function dock(next: string) {
    if (!phone) setDetached(true);
    setCorner(next);
    if (phone) try { localStorage.setItem(CORNER, next); } catch { /* only for this meeting */ }
  }
  function finish(event: PointerEvent) {
    const held = drag.current;
    if (!held || event.pointerId !== held.id) return;
    drag.current = null;
    setPosition(undefined);
    if (held.moved && event.type === 'pointerup') {
      const frame = (event.currentTarget as HTMLElement).closest('.meeting-frame')!.getBoundingClientRect();
      dock((event.clientY < frame.top + frame.height / 2 ? 'top-' : 'bottom-') + (event.clientX < frame.left + frame.width / 2 ? 'left' : 'right'));
    }
  }
  return { floating, handle: {
    tabIndex: 0, 'data-self': floating ? corner : 'grid',
    title: 'Drag or use arrow keys to move your picture' + (phone ? '' : '. Double-click or press Enter to return it to the grid.'),
    style: position && { left: position.left + 'px', top: position.top + 'px', right: 'auto', bottom: 'auto', transform: 'translate(-50%, -50%)' },
    onPointerDown(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0 || drag.current) return;
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    },
    onPointerMove(event: PointerEvent) {
      const held = drag.current;
      if (!held || event.pointerId !== held.id || (!held.moved && Math.hypot(event.clientX - held.x, event.clientY - held.y) < 6)) return;
      held.moved = true;
      const frame = (event.currentTarget as HTMLElement).closest('.meeting-frame')!.getBoundingClientRect();
      setPosition({ left: event.clientX - frame.left, top: event.clientY - frame.top });
    },
    onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish,
    onDblClick() { if (!phone) setDetached(false); },
    onKeyDown(event: KeyboardEvent) {
      const [y, x] = corner.split('-');
      switch (event.key) {
        case 'ArrowLeft': dock(y + '-left'); break;
        case 'ArrowRight': dock(y + '-right'); break;
        case 'ArrowUp': dock('top-' + x); break;
        case 'ArrowDown': dock('bottom-' + x); break;
        case 'Enter': if (phone) return; setDetached(false); break;
        default: return;
      }
      event.preventDefault();
    },
  } };
}

/** The grid: measured, so tiles are as large as the stage lets all of them be (meeting-model.ts gridLayout). */
export function TileGrid<I extends string>(props: TileActions & { screen?: ComponentChild; tiles: StageTile[]; phone: boolean; look: Look<I | TileIcon> }): ComponentChild {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const measure = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const self = useSelfView(props.phone);
  const own = props.tiles.length > 1 ? props.tiles.find(tile => tile.self && tile.kind === 'person') : undefined;
  const count = props.tiles.length - (own && self.floating ? 1 : 0);
  const layout = gridLayout(count, size.width, size.height, props.phone);
  const face = Math.round(Math.min(96, Math.max(32, layout.height * 0.42)));
  const style = { width: `${layout.columns * layout.width + (layout.columns - 1) * TILE_GAP}px`, gap: `${TILE_GAP}px`, '--tile-width': `${layout.width}px`, '--tile-height': `${layout.height}px` };
  const tiles = props.tiles.map(tile => h(Tile<I>, {
    key: tile.key, tile, face: props.screen || (tile === own && self.floating) ? 48 : face,
    move: tile === own ? self.handle : undefined, look: props.look, onRemove: props.onRemove, onStop: props.onStop,
  }));
  return h('div', { class: 'meeting-frame', ref: box }, props.screen
    ? h('div', { class: 'meeting-shared' },
      h('div', { class: 'meeting-screen' }, props.screen),
      h('ul', { class: 'meeting-strip', 'aria-label': 'In the meeting' }, tiles))
    : h('div', { class: 'meeting-grid-box' }, layout.width > 0 && h('ul', { class: 'meeting-grid', 'aria-label': 'In the meeting', 'data-columns': layout.columns, style }, tiles)));
}

/** Somebody else's shared screen on the stage. */
export function BigScreen(props: { tile: StageTile }): ComponentChild {
  const { tile } = props;
  return h('div', { class: 'meeting-tile screen live', 'data-tile': tile.key },
    tile.stream && h(Video, { stream: tile.stream }),
    h('span', { class: 'meeting-name' }, h('span', { class: 'meeting-name-text' }, tile.name), tile.guest && h('span', { class: 'meeting-ai' }, 'Guest')));
}

export interface ButtonProps<I extends string> {
  icon: I; label: string; on?: boolean; pressed?: boolean; tone?: 'off' | 'leave'; dot?: boolean; word?: string; disabled?: boolean;
  onClick(): void;
}

const CloseMenu = createContext<(() => void) | null>(null);

export function More<I extends string>(props: { look: Pick<Look<I | 'dots-three'>, 'icon'>; children?: ComponentChildren }): ComponentChild {
  const { button, panel, toggle, open, close } = usePanel();
  return [
    h('span', { class: 'meeting-control' },
      h('button', { type: 'button', ref: button, class: 'meeting-button', 'aria-label': 'More', 'aria-expanded': open, 'aria-haspopup': 'dialog', onClick: toggle },
        h(props.look.icon, { name: 'dots-three', size: 20 })),
      h('small', { 'aria-hidden': 'true' }, 'More')),
    panel('More', h(CloseMenu.Provider, { value: close }, props.children)),
  ];
}

/** A round button with its word under it; Leave carries the word inside. */
export function RoundButton<I extends string>(props: ButtonProps<I> & { look: Pick<Look<I>, 'icon'> }): ComponentChild {
  const close = useContext(CloseMenu);
  if (close) return h('button', {
    type: 'button', class: 'meeting-action', disabled: props.disabled, 'aria-pressed': props.pressed ?? props.on,
    onClick: () => { close(); props.onClick(); },
  }, h(props.look.icon, { name: props.icon, size: 20 }), props.label);
  return h('span', { class: 'meeting-control' },
    h('button', {
      type: 'button', class: `meeting-button${props.on ? ' on' : ''}${props.tone ? ` ${props.tone}` : ''}`,
      'aria-label': props.label, title: props.label, 'aria-pressed': props.pressed, disabled: props.disabled, onClick: props.onClick,
    },
    h(props.look.icon, { name: props.icon, size: 20 }),
    props.tone === 'leave' && h('span', { class: 'meeting-leave-word' }, 'Leave'),
    props.dot && h('span', { class: 'meeting-dot', 'aria-hidden': 'true' })),
    props.tone !== 'leave' && h('small', { 'aria-hidden': 'true' }, props.word ?? props.label));
}

/** `from`: who wrote it – two people can have one name; empty from an older host's app, which names nobody else. */
export interface LiveLine { key: string; from: string; name: string; text: string; guest?: true; own: boolean }

/** The live chat of a call with guests: plain text, gone when the call ends. Lines of one person stand under one name. */
export function LiveChat(props: { lines: readonly LiveLine[]; empty: string; max: number; disabled?: boolean; send(text: string): boolean }): ComponentChild {
  const log = useRef<HTMLDivElement>(null);
  const [text, setText] = useState('');
  // by the newest line, not by their number: a full log drops one for each that comes
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [props.lines.at(-1)?.key]);
  const send = () => { if (text.trim() && props.send(text.trim())) setText(''); };
  const goesOn = (line: LiveLine, before: LiveLine | undefined) => before?.from === line.from && before.name === line.name;
  return h('div', { class: 'live-chat' },
    h('div', { class: 'live-chat-log', role: 'log', 'aria-label': 'Messages', ref: log },
      props.lines.length ? props.lines.map((line, index) => h('p', { key: line.key, class: line.own ? 'own' : undefined },
        !line.own && !goesOn(line, props.lines[index - 1]) && h('b', null, line.guest ? `${line.name} · Guest` : line.name), h('span', null, line.text))) : h('p', { class: 'live-chat-empty' }, props.empty)),
    h('form', { class: 'live-chat-form', onSubmit: (event: Event) => { event.preventDefault(); send(); } },
      h('input', { 'aria-label': 'Message', placeholder: 'Message', maxLength: props.max, value: text, disabled: props.disabled, autoComplete: 'off', onInput: (event: Event) => setText((event.currentTarget as HTMLInputElement).value) }),
      h('button', { type: 'submit', class: 'button primary small', disabled: props.disabled || !text.trim() }, 'Send')));
}
