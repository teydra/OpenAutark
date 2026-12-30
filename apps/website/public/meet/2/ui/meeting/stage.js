// The meeting screen's parts that the app (MeetingTiles.tsx, MeetingControls.tsx) and the guest page in the browser
// (guest-page.ts) both draw: the grid, a tile, a picture, a shared screen, a round button and the live chat with guests. One
// markup, one meeting.css – the two screens cannot drift apart, and a guest is marked as one the same way on both. Written
// with h(): the website ships this file with its types stripped (apps/website/build.mjs), where there is no JSX.
// Owns: that markup. Never: reads stores, knows who is here (meeting-model.ts) or loads faces and icons itself (Look).

import { h,                                         } from '../../vendor/preact.js';
import { useEffect, useRef, useState } from '../../vendor/hooks.js';
import { gridLayout, TILE_GAP,                  } from './meeting-model.js';

                                                 

/** How the page around it draws an icon and a tile's face. */
                                         
                                                 
                                                         
 
                                         

/** One picture, always without sound: that comes from the call's audio. */
export function Video(props                                             )                 {
  const video = useRef                  (null);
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
const fromBack = (stream             )          => stream.getVideoTracks()[0]?.getSettings?.().facingMode === 'environment';

/** What a tile says while this device neither hears nor sees its person. */
const LINK = { connecting: 'Connecting…', failed: 'No connection. Trying again…' };

/** What a person can do on a tile, where the page offers it. */
                              
                                           
                                            
                                  
                                 
 
                                                                                                                            

/** One person, agent or further shared screen. */
export function Tile                  (props              )                 {
  const { tile, look } = props;
  const word = tile.listening ? 'listening' : tile.next ? 'speaks next' : '';
  const link = tile.link && LINK[tile.link];
  const badge = tile.kind === 'agent' ? 'AI' : tile.guest ? 'Guest' : '';
  const classes = ['meeting-tile', tile.kind, tile.speaking && 'speaking', tile.listening && 'listening', tile.stream && 'live', (!!tile.doing || !!link) && 'busy'].filter(Boolean).join(' ');
  return h('li', { class: classes, 'data-tile': tile.key, 'aria-label': [tile.name, badge, word, link, tile.muted ? 'muted' : '', tile.speaking ? 'speaking' : ''].filter(Boolean).join(', ') },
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

/** The grid: measured, so tiles are as large as the stage lets all of them be (meeting-model.ts gridLayout). */
export function TileGrid                  (props                                                                                )                 {
  const box = useRef                (null);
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
  const layout = gridLayout(props.tiles.length, size.width, size.height, props.phone);
  const face = Math.round(Math.min(96, Math.max(32, layout.height * 0.42)));
  const style = { width: `${layout.columns * layout.width + (layout.columns - 1) * TILE_GAP}px`, gap: `${TILE_GAP}px`, '--tile-width': `${layout.width}px`, '--tile-height': `${layout.height}px` };
  return h('div', { class: 'meeting-grid-box', ref: box }, layout.width > 0 && h('ul', { class: 'meeting-grid', 'aria-label': 'In the meeting', 'data-columns': layout.columns, style },
    props.tiles.map((tile) => h(Tile   , { key: tile.key, tile, face, look: props.look, onRemove: props.onRemove, onStop: props.onStop }))));
}

/** A shared screen large, everyone else in the strip. `screen`: the app puts its own preview with Stop there. */
export function SharedStage                  (props                                                                                        )                 {
  return h('div', { class: 'meeting-shared' },
    h('div', { class: 'meeting-screen' }, props.screen),
    h('ul', { class: 'meeting-strip', 'aria-label': 'In the meeting' },
      props.tiles.map((tile) => h(Tile   , { key: tile.key, tile, face: 48, look: props.look, onRemove: props.onRemove, onStop: props.onStop }))));
}

/** Somebody else's shared screen on the stage. */
export function BigScreen(props                     )                 {
  const { tile } = props;
  return h('div', { class: 'meeting-tile screen live', 'data-tile': tile.key },
    tile.stream && h(Video, { stream: tile.stream }),
    h('span', { class: 'meeting-name' }, h('span', { class: 'meeting-name-text' }, tile.name), tile.guest && h('span', { class: 'meeting-ai' }, 'Guest')));
}

                                                
                                                                                                                                    
                  
 

/** A round button with its word under it; Leave carries the word inside. */
export function RoundButton                  (props                                                  )                 {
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
                                                                                                               

/** The live chat of a call with guests: plain text, gone when the call ends. Lines of one person stand under one name. */
export function LiveChat(props                                                                                                             )                 {
  const log = useRef                (null);
  const [text, setText] = useState('');
  // by the newest line, not by their number: a full log drops one for each that comes
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight; }, [props.lines.at(-1)?.key]);
  const send = () => { if (text.trim() && props.send(text.trim())) setText(''); };
  const goesOn = (line          , before                      ) => before?.from === line.from && before.name === line.name;
  return h('div', { class: 'live-chat' },
    h('div', { class: 'live-chat-log', role: 'log', 'aria-label': 'Messages', ref: log },
      props.lines.length ? props.lines.map((line, index) => h('p', { key: line.key, class: line.own ? 'own' : undefined },
        !line.own && !goesOn(line, props.lines[index - 1]) && h('b', null, line.guest ? `${line.name} · Guest` : line.name), h('span', null, line.text))) : h('p', { class: 'live-chat-empty' }, props.empty)),
    h('form', { class: 'live-chat-form', onSubmit: (event       ) => { event.preventDefault(); send(); } },
      h('input', { 'aria-label': 'Message', placeholder: 'Message', maxLength: props.max, value: text, disabled: props.disabled, autoComplete: 'off', onInput: (event       ) => setText((event.currentTarget                    ).value) }),
      h('button', { type: 'submit', class: 'button primary small', disabled: props.disabled || !text.trim() }, 'Send')));
}
