// The meeting as a guest sees it in a plain browser: name, camera preview and switches, a calm wait until the host
// lets them in, then the app's own meeting screen (stage.ts, meeting.css) with Mute, Speaker, Camera, Share, Chat and Leave.
// Started by apps/website/public/meet/2/index.html, which is the only place that loads it; the website ships it with its
// types stripped, so it is written with h() instead of JSX.
// Owns: this page's screens. Never: the call itself (guest-room.ts) or a second look for the stage.

import { h, render,                     } from '../../vendor/preact.js';
import { useEffect, useRef, useState } from '../../vendor/hooks.js';
import { loaderMarkup } from '../../shared/brand/loader.js';
import { AI_VOICE_NOTICE, recordingNotice } from '../../shared/model/call.js';
import { avatarInitials, avatarPaletteIndex } from '../../shared/text/avatar-looks.js';
import { guestInvitation, MAX_GUEST_TEXT,                } from './guest-link.js';
import { browserMedia, GuestRoom } from './guest-room.js';
import { BigScreen, LiveChat, RoundButton, SharedStage, TileGrid, Video,                           } from './stage.js';

                                                                                                                                                                                                  

const PHONE = '(max-width: 640px)';
const ABOUT = 'This call is encrypted. Sound and video go directly between the people in it, so their devices can see each other’s IP address. Where that does not work, they go through a relay server, which cannot see or hear them.';
const OLD_HOST = 'You can chat here. For sound and video, the host needs to update Autark.';
const GONE                                                                                        = {
  declined: { title: 'The host did not let you in' },
  removed: { title: 'The host removed you from the meeting' },
  ended: { title: 'The meeting is over' },
  off: { title: 'The host turned guests off' },
  lost: { title: 'The connection was lost', again: 'Join again' },
  oldServer: { title: 'The meeting server needs an update', text: 'It cannot set up a direct connection yet. Try this link again later.', again: 'Try again' },
  oldHost: { title: 'The host needs to update Autark', text: 'Ask the host to update Autark and send you a new meeting link.' },
  refused: { title: 'You cannot join right now', text: 'The host may be away, the meeting full or the link no longer valid.', again: 'Try again' },
  left: { title: 'You left the meeting', again: 'Join again' },
  link: { title: 'This link is not complete', text: 'Ask the host for a new one.' },
};

const look             = {
  icon: ({ name, size }) => h('span', { class: 'icon', 'aria-hidden': 'true', style: { width: `${size}px`, height: `${size}px`, '--icon': `url("${new URL(`./icons/${name}.svg`, document.baseURI).href}")` } }),
  face: ({ tile, size }) => face(tile.name, tile.id, size, tile.kind === 'agent'),
};

function face(name        , id        , size        , agent = false)                 {
  return h('span', { class: `avatar${agent ? ' agent' : ''}`, 'data-color': avatarPaletteIndex(id), 'aria-hidden': 'true', style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(10, Math.round(size * 0.34))}px` } }, h('span', null, avatarInitials(name)));
}

const hasCamera = ()          => !!navigator.mediaDevices?.getUserMedia;
/** Phone browsers cannot share the screen, also where they carry the method. */
const hasScreen = ()          => !!navigator.mediaDevices?.getDisplayMedia && !/android|iphone|ipad|mobile/i.test(navigator.userAgent);

function About()                 {
  const [open, setOpen] = useState(false);
  return h('div', { class: 'guest-about' },
    h('button', { type: 'button', class: 'icon-button', 'aria-label': 'About this call', title: 'About this call', 'aria-expanded': open, onClick: () => setOpen(!open), onBlur: () => setOpen(false) }, h(look.icon, { name: 'info', size: 20 })),
    open && h('p', { role: 'note' }, ABOUT));
}

/** On phones that only allow the side buttons to change volume, keep just the speaker switch. */
function Volume({ room }                     )                 {
  if (!room.adjustable) return null;
  const { volume } = room.state;
  return h('label', { class: 'guest-volume' }, 'Volume',
    h('input', {
      type: 'range', min: 0, max: 100, value: volume, 'aria-label': 'Speaker volume', 'aria-valuetext': `${volume}%`,
      onInput: (event       ) => room.setVolume((event.currentTarget                    ).valueAsNumber),
    }),
    h('span', { 'aria-hidden': 'true' }, `${volume}%`));
}

/** Microphone, speaker and camera, on the join page and in the meeting alike. */
function Switches(props                     )                 {
  const { room } = props;
  const { muted, volume } = room.state;
  const camera = !!room.state.camera;
  return [
    h(RoundButton      , { key: 'mic', look, icon: muted ? 'microphone-slash' : 'microphone', label: muted ? 'Unmute' : 'Mute', on: muted, tone: muted ? 'off' : undefined, onClick: () => void room.toggleMute() }),
    h(RoundButton      , {
      key: 'speaker', look, icon: volume ? 'speaker-high' : 'speaker-slash', word: 'Speaker',
      label: volume ? 'Turn speaker off' : 'Turn speaker on', tone: volume ? undefined : 'off', onClick: () => room.toggleSpeaker(),
    }),
    hasCamera() && h(RoundButton      , { key: 'camera', look, icon: camera ? 'video-camera' : 'video-camera-slash', label: camera ? 'Turn camera off' : 'Turn camera on', word: 'Camera', on: camera, pressed: camera, onClick: () => void room.toggle('camera') }),
  ];
}

/** Before the meeting: the name and how one comes in; while the host is asked, the same picture with one calm line. */
function Entry(props                                                                              )                 {
  const { room, name } = props;
  const { phase, camera, problem, asksMic } = room.state;
  const mic = phase === 'joining' && asksMic;
  const field = useRef                  (null);
  useEffect(() => { if (!matchMedia(PHONE).matches) field.current?.focus(); }, []);
  const asking = phase !== 'join';
  const trouble = problem && h('p', { class: 'guest-problem', role: 'alert' }, problem);
  return h('div', { class: 'guest-entry' },
    h('div', { class: 'guest-preview' },
      h('div', { class: 'meeting-tile' },
        camera ? h(Video, { stream: camera, mirrored: true }) : h('span', { class: 'meeting-face' }, face(name.trim() || 'You', 'human', 96))),
      h(Volume, { room }),
      h('div', { class: 'meeting-controls' }, h(Switches, { room }))),
    asking
      ? h('div', { class: 'guest-card', role: 'status' },
        h('h1', null, phase === 'waiting' ? 'Waiting to be let in' : mic ? 'Allow your microphone' : 'Connecting…'),
        h('p', null, phase === 'waiting' ? 'The host sees that you are here.' : mic ? 'Your browser is asking. If you block it, you join muted.' : 'This can take a few seconds.'),
        h('span', { class: 'spinner', 'aria-hidden': 'true', style: { width: '18px', height: '18px' }, dangerouslySetInnerHTML: { __html: loaderMarkup(18) } }),
        trouble,
        h('button', { type: 'button', class: 'button secondary', onClick: () => room.leave() }, 'Cancel'))
      : h('form', { class: 'guest-card', onSubmit: (event       ) => { event.preventDefault(); props.join(); } },
        h('h1', null, 'Join the meeting'),
        h('label', null, h('span', null, 'Your name'), h('input', { ref: field, class: 'input', value: name, maxLength: 60, autoComplete: 'name', required: true, onInput: (event       ) => props.setName((event.currentTarget                    ).value) })),
        trouble,
        h('button', { type: 'submit', class: 'meeting-join', disabled: !name.trim() }, 'Join')));
}

function OwnScreen(props                     )                 {
  return h('div', { class: 'meeting-own-screen' }, h('p', null, 'You are showing your screen'), props.tile.stream && h(Video, { stream: props.tile.stream }));
}

function Meeting(props                                     )                 {
  const { room, phone } = props;
  const { lines, legacy, people, screen, problem, recording } = room.state;
  const [chat, setChat] = useState(legacy);
  const [seen, setSeen] = useState(0);
  useEffect(() => { if (chat) setSeen(lines.length ? Number(lines[lines.length - 1].key) : 0); }, [chat, lines]);
  const scene = room.scene();
  const sharing = !!screen;
  const tabSound = useRef                  (null);
  const canShare = !legacy && hasScreen();
  const share = () => {
    const include = !sharing && room.canShareTabSound && !!tabSound.current?.checked;
    // Consent is for one picker only, even when the guest cancels it.
    if (tabSound.current) tabSound.current.checked = false;
    void room.toggle('screen', include);
  };
  const seenBy = room.seenBy();
  const unread = !chat && lines.some((line) => Number(line.key) > seen && !line.own);
  const notice = problem ?? (legacy ? OLD_HOST : people.some((person) => person.agent) ? AI_VOICE_NOTICE : '');
  return h('div', { class: 'meeting-body' },
    h('section', { class: 'meeting-stage', 'aria-label': 'Meeting' },
      h('div', { class: 'meeting-top' }, h('p', { class: 'meeting-notice', role: 'status' }, notice), h(About, null)),
      recording && h('p', { class: 'meeting-notice recording', role: 'status' }, recordingNotice(recording)),
      // A member reports the names, not which source each agent sees.
      seenBy.length > 0 && h('p', {
        class: 'meeting-notice watching', role: 'status',
      }, `Your video is visible to ${seenBy.join(' and ')}`),
      scene.stage
        ? h(SharedStage      , { look, tiles: scene.tiles, screen: scene.stage.self ? h(OwnScreen, { tile: scene.stage }) : h(BigScreen, { tile: scene.stage }) })
        : h(TileGrid      , { look, phone, tiles: scene.tiles }),
      !legacy && h(Volume, { room }),
      // Keep the six buttons in one row even in a narrow browser window.
      room.state.tabSound
        ? h('span', { class: 'meeting-notice outside', role: 'status', style: { alignSelf: 'center' } }, 'Sharing tab sound')
        : canShare && !sharing && room.canShareTabSound && h('label', {
          class: 'meeting-notice outside', style: { alignSelf: 'center', display: 'flex', alignItems: 'center', gap: '6px', minHeight: '28px', cursor: 'pointer' },
        }, h('input', { type: 'checkbox', ref: tabSound, autoComplete: 'off' }), 'Include tab sound'),
      h('div', { class: 'meeting-controls' },
        !legacy && h(Switches, { room }),
        canShare && h(RoundButton      , { look, icon: 'monitor-arrow-up', label: sharing ? 'Stop sharing' : 'Share screen', word: 'Share', on: sharing, pressed: sharing, onClick: share }),
        h(RoundButton      , { look, icon: 'chat-circle', label: 'Chat', on: chat, pressed: chat, dot: unread, onClick: () => setChat(!chat) }),
        h(RoundButton      , { look, icon: 'phone-disconnect', label: 'Leave', tone: 'leave', onClick: () => room.leave() }))),
    chat && h('aside', { class: 'meeting-chat', 'aria-label': 'Chat' },
      h('header', { class: 'meeting-chat-head' }, h('h3', null, 'Chat'),
        h('button', { type: 'button', class: 'icon-button small', 'aria-label': 'Close chat', title: 'Close chat', onClick: () => setChat(false) }, h(look.icon, { name: 'x', size: 16 }))),
      h(LiveChat, { lines, empty: 'Messages are gone when the meeting ends.', max: MAX_GUEST_TEXT, send: (text        ) => room.say(text) })));
}

function Page(props                      )                 {
  const [, redraw] = useState(0);
  const [room] = useState(() => new GuestRoom(browserMedia(), () => redraw((count) => count + 1)));
  const [name, setName] = useState('');
  const [phone, setPhone] = useState(() => matchMedia(PHONE).matches);
  useEffect(() => {
    const query = matchMedia(PHONE);
    const follow = () => setPhone(query.matches);
    const leave = () => { if (room.state.phase !== 'join') room.leave(); };
    query.addEventListener('change', follow);
    addEventListener('pagehide', leave);
    return () => { query.removeEventListener('change', follow); removeEventListener('pagehide', leave); };
  }, []);
  const join = () => void room.join(props.fragment, name.trim());
  const { phase, gone } = room.state;
  const over = !guestInvitation(props.fragment) ? GONE.link : phase === 'over' ? GONE[gone ?? 'left'] : undefined;
  return h('div', { class: `meeting-view${phone ? ' phone' : ''}` },
    phase === 'in' ? h(Meeting, { room, phone })
      : h('section', { class: 'meeting-stage' },
        h('div', { class: 'meeting-top' }, h('p', { class: 'guest-brand' }, 'Autark'), h(About, null)),
        over
          ? h('div', { class: 'meeting-empty', role: 'status' }, h('h1', null, over.title), over.text && h('p', null, over.text),
            over.again && h('button', { type: 'button', class: 'meeting-join', onClick: join }, over.again))
          : h(Entry, { room, name, setName, join })));
}

// The invitation leaves the address bar (and what is copied from it); this tab keeps it, so a reload finds the meeting again.
const kept = (history.state                              )?.guest;
const fragment = location.hash.slice(1) || (typeof kept === 'string' ? kept : '');
history.replaceState({ guest: fragment }, '', location.pathname + location.search);
// another invitation opened in this very tab only changes the fragment
addEventListener('hashchange', () => location.reload());
render(h(Page, { fragment }), document.getElementById('app') );
