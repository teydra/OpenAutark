// The meeting as a guest sees it in a plain browser: name, camera preview and switches, a calm wait until the host
// lets them in, then the app's own meeting screen (stage.ts, meeting.css) with Mute, Camera, Share on PC, Chat, More and Leave.
// Started by apps/website/public/meet/3/index.html, which is the only place that loads it; the website ships it with its
// types stripped, so it is written with h() instead of JSX.
// Owns: this page's screens. Never: the call itself (guest-room.ts) or a second look for the stage.

import { h, render, type ComponentChild } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { loaderMarkup } from '../../shared/brand/loader.ts';
import { AI_VOICE_NOTICE, recordingNotice } from '../../shared/model/call.ts';
import { avatarInitials, avatarPaletteIndex } from '../../shared/text/avatar-looks.ts';
import { deviceChoices, type DeviceKind } from '../chat/call/device-list.ts';
import { DeviceCaret } from './device-rows.ts';
import { pageFinder } from './guest-finder.ts';
import { guestInvitation, MAX_GUEST_TEXT, type GuestGone, type GuestTrouble } from './guest-link.ts';
import { browserMedia } from './guest-browser.ts';
import { GuestRoom } from './guest-room.ts';
import { BigScreen, LiveChat, RoundButton, More, TileGrid, Video, type Look, type StageTile } from './stage.ts';

type Icon = 'microphone' | 'microphone-slash' | 'speaker-high' | 'speaker-slash' | 'video-camera' | 'video-camera-slash' | 'monitor-arrow-up' | 'chat-circle' | 'phone-disconnect' | 'info' | 'dots-three' | 'x' | 'caret-down';

const PHONE = '(max-width: 640px)';
/** A request rings once: after this long the page says what else the guest can do. */
const NO_ANSWER_MS = 2 * 60_000;
const NO_ANSWER = 'No answer yet. You can keep waiting, or tell the people of this meeting directly.';
const ABOUT = 'This call is encrypted. Sound and video go directly between the people in it, so their devices can see each other’s IP address. Where that does not work, they go through a relay server, which cannot see or hear them.';
const OLD_HOST = 'You can chat here. For sound and video, the host needs to update Autark.';
const GONE: Record<GuestGone | 'left' | 'link', { title: string; text?: string; again?: string }> = {
  declined: { title: 'The host did not let you in' },
  removed: { title: 'The host removed you from the meeting' },
  ended: { title: 'The meeting is over' },
  off: { title: 'This link lets nobody in right now', text: 'The host ended it or turned guests off.' },
  lost: { title: 'The connection was lost', again: 'Join again' },
  refused: { title: 'You cannot join right now', text: 'The meeting may be full, or the link no longer valid.', again: 'Try again' },
  left: { title: 'You left the meeting', again: 'Join again' },
  link: { title: 'This link is not complete', text: 'Ask the host for a new one.' },
};
const TROUBLE: Record<NonNullable<GuestTrouble>, { title: string; text: string }> = {
  nobody: { title: 'Nobody is reachable right now.', text: 'Leave this page open: it connects by itself as soon as someone is there.' },
  blocked: { title: 'This Wi-Fi blocks the call.', text: 'Switch to mobile data or another Wi-Fi.' },
};

const SITE = 'https://openautark.com';
/** Autark for the device this page is open on, told apart as the website does (apps/website/src/assets/site.js): Windows and Mac
 * get the file, Linux and Android their page (two kinds of file there, install steps here), an iPhone the App Store. */
function autarkFor(agent: string, touchPoints = 0): { words: string; href: string; file?: boolean } {
  if (/Android/i.test(agent)) return { words: 'Download for Android', href: `${SITE}/download/android/?start` };
  if (/iPhone|iPad|iPod/i.test(agent) || (/Macintosh/i.test(agent) && touchPoints > 1)) return { words: 'Get it in the App Store', href: 'https://apps.apple.com/app/id6842164989' }; // an iPad may call itself a Mac
  if (/Windows/i.test(agent)) return { words: 'Download for Windows', href: `${SITE}/get/windows`, file: true };
  if (/Mac OS X|Macintosh/i.test(agent)) return { words: 'Download for Mac', href: `${SITE}/get/mac`, file: true };
  if (/Linux/i.test(agent)) return { words: 'Download for Linux', href: `${SITE}/download/linux/` };
  return { words: 'Get Autark', href: `${SITE}/download/` };
}

/** For who was in a meeting a button for their device, before that and for who was turned away a quiet line; during the call nothing. */
function GetAutark(props: { button?: boolean }): ComponentChild {
  const link = (words: string, href = `${SITE}/download/`, name?: string, file?: boolean) => h('a', { class: name, href, target: file ? undefined : '_blank', rel: 'noopener' }, words);
  if (!props.button) return h('p', { class: 'guest-autark' }, link('Get Autark'));
  const own = autarkFor(navigator.userAgent, navigator.maxTouchPoints);
  return h('div', { class: 'guest-autark' }, h('p', null, 'This meeting ran on Autark.'), link(own.words, own.href, 'button secondary', own.file), link('Other devices'));
}

const look: Look<Icon> = {
  icon: ({ name, size }) => h('span', { class: 'icon', 'aria-hidden': 'true', style: { width: `${size}px`, height: `${size}px`, '--icon': `url("${new URL(`./icons/${name}.svg`, document.baseURI).href}")` } }),
  face: ({ tile, size }) => face(tile.name, tile.id, size, tile.kind === 'agent'),
};

function face(name: string, id: string, size: number, agent = false): ComponentChild {
  return h('span', { class: `avatar${agent ? ' agent' : ''}`, 'data-color': avatarPaletteIndex(id), 'aria-hidden': 'true', style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.max(10, Math.round(size * 0.34))}px` } }, h('span', null, avatarInitials(name)));
}

const hasCamera = (): boolean => !!navigator.mediaDevices?.getUserMedia;
/** Phone browsers cannot share the screen, also where they carry the method. */
const hasScreen = (): boolean => !!navigator.mediaDevices?.getDisplayMedia && !/android|iphone|ipad|mobile/i.test(navigator.userAgent);

function About(): ComponentChild {
  const [open, setOpen] = useState(false);
  return h('div', { class: 'guest-about' },
    h('button', { type: 'button', class: 'icon-button', 'aria-label': 'About this call', title: 'About this call', 'aria-expanded': open, onClick: () => setOpen(!open), onBlur: () => setOpen(false) }, h(look.icon, { name: 'info', size: 20 })),
    open && h('p', { role: 'note' }, ABOUT));
}

/** On phones that only allow the side buttons to change volume, keep just the speaker switch. */
function Volume({ room }: { room: GuestRoom }): ComponentChild {
  if (!room.adjustable) return null;
  const { volume } = room.state;
  return h('label', { class: 'guest-volume' }, 'Volume',
    h('input', {
      type: 'range', min: 0, max: 100, value: volume, 'aria-label': 'Speaker volume', 'aria-valuetext': `${volume}%`,
      onInput: (event: Event) => room.setVolume((event.currentTarget as HTMLInputElement).valueAsNumber),
    }),
    h('span', { 'aria-hidden': 'true' }, `${volume}%`));
}

function Speaker({ room }: { room: GuestRoom }): ComponentChild {
  const { volume } = room.state;
  return h(RoundButton<Icon>, {
    key: 'speaker', look, icon: volume ? 'speaker-high' : 'speaker-slash', word: 'Speaker',
    label: volume ? 'Turn speaker off' : 'Turn speaker on', tone: volume ? undefined : 'off', onClick: () => room.toggleSpeaker(),
  });
}

/** Microphone, speaker and camera, on the join page and in the meeting alike. */
function Switches(props: { room: GuestRoom; entry?: boolean }): ComponentChild {
  const { room } = props;
  const { muted } = room.state;
  const camera = !!room.state.camera;
  const { devices } = room.state;
  const pick = (kind: DeviceKind, id: string) => void room.pick(kind, id);
  /** A button with the small caret for the devices behind it (none where there is nothing to choose). */
  const withCaret = (key: string, label: string, kinds: DeviceKind[], button: ComponentChild) => h('span', { key, class: 'meeting-mute' }, button,
    h(DeviceCaret<Icon>, { label, look, sections: devices ? deviceChoices(devices, devices.picked, kinds, pick) : [] }));
  return [
    withCaret('mic', 'Audio devices', ['output', 'input'], h(RoundButton<Icon>, { look, icon: muted ? 'microphone-slash' : 'microphone', label: muted ? 'Unmute' : 'Mute', on: muted, tone: muted ? 'off' : undefined, onClick: () => void room.toggleMute() })),
    props.entry && h(Speaker, { room }),
    hasCamera() && withCaret('camera', 'Choose camera', ['camera'], h(RoundButton<Icon>, { look, icon: camera ? 'video-camera' : 'video-camera-slash', label: camera ? 'Turn camera off' : 'Turn camera on', word: 'Camera', on: camera, pressed: camera, onClick: () => void room.toggle('camera') })),
  ];
}

/** Before the meeting: the name and how one comes in; while the host is asked, the same picture with one calm line. */
function Entry(props: { room: GuestRoom; name: string; setName(name: string): void; join(): void }): ComponentChild {
  const { room, name } = props;
  const { phase, camera, problem, asksMic, trouble: way } = room.state;
  const mic = phase === 'joining' && asksMic;
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!matchMedia(PHONE).matches) field.current?.focus(); }, []);
  const asking = phase !== 'join';
  const [unanswered, setUnanswered] = useState(false);
  useEffect(() => {
    setUnanswered(false);
    if (phase !== 'waiting') return;
    const late = setTimeout(() => setUnanswered(true), NO_ANSWER_MS);
    return () => clearTimeout(late);
  }, [phase]);
  const line = phase === 'waiting' ? { title: 'Waiting to be let in', text: unanswered ? NO_ANSWER : 'The people of this meeting have been asked.' }
    : mic ? { title: 'Allow your microphone', text: 'Your browser is asking. If you block it, you join muted.' }
      : way ? TROUBLE[way] : { title: 'Connecting…', text: 'This can take a few seconds.' };
  const trouble = problem && h('p', { class: 'guest-problem', role: 'alert' }, problem);
  return h('div', { class: 'guest-entry' },
    h('div', { class: 'guest-preview' },
      h('div', { class: 'meeting-tile' },
        camera ? h(Video, { stream: camera, mirrored: true }) : h('span', { class: 'meeting-face' }, face(name.trim() || 'You', 'human', 96))),
      h(Volume, { room }),
      h('div', { class: 'meeting-controls' }, h(Switches, { room, entry: true }))),
    asking
      ? h('div', { class: 'guest-card', role: 'status' },
        h('h1', null, line.title),
        h('p', null, line.text),
        line !== TROUBLE.blocked && h('span', { class: 'spinner', 'aria-hidden': 'true', style: { width: '18px', height: '18px' }, dangerouslySetInnerHTML: { __html: loaderMarkup(18) } }),
        trouble,
        h('button', { type: 'button', class: 'button secondary', onClick: () => room.leave() }, 'Cancel'))
      : h('form', { class: 'guest-card', onSubmit: (event: Event) => { event.preventDefault(); props.join(); } },
        h('h1', null, 'Join the meeting'),
        h('label', null, h('span', null, 'Your name'), h('input', { ref: field, class: 'input', value: name, maxLength: 60, autoComplete: 'name', required: true, onInput: (event: Event) => props.setName((event.currentTarget as HTMLInputElement).value) })),
        trouble,
        h('button', { type: 'submit', class: 'meeting-join', disabled: !name.trim() }, 'Join'),
        h(GetAutark, null)));
}

function OwnScreen(props: { tile: StageTile }): ComponentChild {
  return h('div', { class: 'meeting-own-screen' }, h('p', null, 'You are showing your screen'), props.tile.stream && h(Video, { stream: props.tile.stream }));
}

function Meeting(props: { room: GuestRoom; phone: boolean }): ComponentChild {
  const { room, phone } = props;
  const { lines, legacy, people, screen, problem, recording, soundHeld } = room.state;
  const [chat, setChat] = useState(legacy);
  const [seen, setSeen] = useState(0);
  useEffect(() => { if (chat) setSeen(lines.length ? Number(lines[lines.length - 1].key) : 0); }, [chat, lines]);
  const scene = room.scene();
  const sharing = !!screen;
  const tabSound = useRef<HTMLInputElement>(null);
  const canShare = !legacy && hasScreen();
  const share = () => {
    const include = !sharing && room.canShareTabSound && !!tabSound.current?.checked;
    // Consent is for one picker only, even when the guest cancels it.
    if (tabSound.current) tabSound.current.checked = false;
    void room.toggle('screen', include);
  };
  const shareButton = canShare && h(RoundButton<Icon>, { look, icon: 'monitor-arrow-up', label: sharing ? 'Stop sharing' : 'Share screen', word: 'Share', on: sharing, pressed: sharing, onClick: share });
  const seenBy = room.seenBy();
  const unread = !chat && lines.some((line) => Number(line.key) > seen && !line.own);
  // first, as the guest hears nobody and the next click ends it
  const notice = soundHeld ? `Your browser blocks the sound. ${phone ? 'Tap' : 'Click'} anywhere to hear the others.` : problem ?? (legacy ? OLD_HOST : people.some((person) => person.agent) ? AI_VOICE_NOTICE : '');
  return h('div', { class: 'meeting-body' },
    h('section', { class: 'meeting-stage', 'aria-label': 'Meeting' },
      h('div', { class: 'meeting-top' }, h('p', { class: 'meeting-notice', role: 'status' }, notice)),
      recording && h('p', { class: 'meeting-notice recording', role: 'status' }, recordingNotice(recording)),
      // A member reports the names, not which source each agent sees.
      seenBy.length > 0 && h('p', {
        class: 'meeting-notice watching', role: 'status',
      }, `Your video is visible to ${seenBy.join(' and ')}`),
      h(TileGrid<Icon>, { look, phone, tiles: scene.tiles, screen: scene.stage && (scene.stage.self ? h(OwnScreen, { tile: scene.stage }) : h(BigScreen, { tile: scene.stage })) }),
      room.state.tabSound
        ? h('span', { class: 'meeting-notice outside', role: 'status', style: { alignSelf: 'center' } }, 'Sharing tab sound')
        : canShare && !sharing && room.canShareTabSound && h('label', {
          class: 'meeting-notice outside', style: { alignSelf: 'center', display: 'flex', alignItems: 'center', gap: '6px', minHeight: '28px', cursor: 'pointer' },
        }, h('input', { type: 'checkbox', ref: tabSound, autoComplete: 'off' }), 'Include tab sound'),
      h('div', { class: 'meeting-controls' },
        !legacy && h(Switches, { room }),
        !phone && shareButton,
        h(RoundButton<Icon>, { look, icon: 'chat-circle', label: 'Chat', on: chat, pressed: chat, dot: unread, onClick: () => setChat(!chat) }),
        h(More<Icon>, { look },
          phone && shareButton,
          !legacy && h(Speaker, { room }),
          !legacy && h(Volume, { room }),
          h('details', null, h('summary', { class: 'meeting-action' }, h(look.icon, { name: 'info', size: 20 }), 'About this call'), h('p', null, ABOUT))),
        h(RoundButton<Icon>, { look, icon: 'phone-disconnect', label: 'Leave', tone: 'leave', onClick: () => room.leave() }))),
    chat && h('aside', { class: 'meeting-chat', 'aria-label': 'Chat' },
      h('header', { class: 'meeting-chat-head' }, h('h3', null, 'Chat'),
        h('button', { type: 'button', class: 'icon-button small', 'aria-label': 'Close chat', title: 'Close chat', onClick: () => setChat(false) }, h(look.icon, { name: 'x', size: 16 }))),
      h(LiveChat, { lines, empty: 'Messages are gone when the meeting ends.', max: MAX_GUEST_TEXT, send: (text: string) => room.say(text) })));
}

function Page(props: { fragment: string }): ComponentChild {
  const [, redraw] = useState(0);
  const [room] = useState(() => new GuestRoom(browserMedia(), () => redraw((count) => count + 1), pageFinder));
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
  useEffect(() => {
    const seeDevices = () => void room.lookAtDevices();
    seeDevices(); // named already where this browser allowed the page before
    navigator.mediaDevices?.addEventListener?.('devicechange', seeDevices);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', seeDevices);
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
            over.again && h('button', { type: 'button', class: 'meeting-join', onClick: join }, over.again),
            h(GetAutark, { button: over === GONE.left || over === GONE.ended }))
          : h(Entry, { room, name, setName, join })));
}

// The invitation leaves the address bar (and what is copied from it); this tab keeps it, so a reload finds the meeting again.
const kept = (history.state as { guest?: unknown } | null)?.guest;
const fragment = location.hash.slice(1) || (typeof kept === 'string' ? kept : '');
history.replaceState({ guest: fragment }, '', location.pathname + location.search);
// another invitation opened in this very tab only changes the fragment
addEventListener('hashchange', () => location.reload());
render(h(Page, { fragment }), document.getElementById('app')!);
