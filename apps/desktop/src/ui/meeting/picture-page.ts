// An agent's picture in a call (22.12.2026): the page of main's hidden picture window (main/picture-window.ts). It is one more
// leg of the call, like a member's window, and its video is what the agent shows – so every window, a phone, a web guest and a
// bridge into another service takes it as they take a person's shared screen. It is connected with the call's legs and,
// through the windows that host a guest link, with their web guests (member-guests.ts).
// One source at a time; another one only swaps the track. A video's sound goes out as this leg's microphone, whoever hears the
// call hears it; a captured screen or window stays silent.
// Owns: the shown source and this leg's connections. Never: a real microphone or camera, a speaker (the window is muted),
// plays or keeps what the others send, or chooses the source (runtime/calls/pictures.ts).

import { NEWS_MS, type PictureNews, type PicturePage } from '../../shared/model/call-picture.ts';
import { PeopleAudio, type PeerLike, type PeopleAudioDeps } from '../chat/call/people-audio.ts';
import { vp8Codecs } from '../chat/call/people-media.ts';
import { MemberGuests } from './member-guests.ts';
import { limitedMix } from './mix-limit.ts';
import { captured, film, still, type PictureTrack } from './picture-track.ts';

const ctx = new AudioContext();
void ctx.suspend(); // runs only while a video with sound is shown
const sound = limitedMix(ctx);

let servers: RTCIceServer[] = [];
let picture: PictureTrack | undefined;
let shown = '';
let names = new Map<string, string>();
const linked = new Map<string, string>();
let news: PictureNews = { sends: [], linked: [] };
let fresh = false;
let wake: () => void = () => undefined;

function tell(change: Partial<PictureNews> = {}): void {
  news = { ...news, ...change };
  fresh = true;
  wake();
}

function circle(key: (id: string) => string, name: (id: string) => string | undefined, part: Pick<PeopleAudioDeps, 'send' | 'side'>): PeopleAudio {
  const audio = new PeopleAudio({
    peer: () => new RTCPeerConnection({ iceServers: servers, bundlePolicy: 'max-bundle' }) as unknown as PeerLike,
    mic: async () => sound.stream.clone(), // a circle stops its own when it closes
    sendOnly: true,
    play: () => undefined,
    videoCodecs: vp8Codecs,
    state: (id, state) => {
      if (state === 'connected') linked.set(key(id), name(id) ?? 'a guest');
      else if (!linked.delete(key(id))) return;
      tell({ linked: [...linked.values()] });
    },
    ...part,
  });
  audio.setVideo(picture?.video ?? null);
  return audio;
}

const label = (): string => JSON.stringify({ shown });
const guests = new MemberGuests((host, send) => circle((id) => `${host} ${id}`, (id) => guests.name(host, id), { send: async (to, data) => send(to, data) }));
const members = circle((id) => id, (id) => names.get(id), {
  send: async (to, data) => { tell({ sends: [...news.sends, { to, data }] }); return true; },
  side: {
    open: (id, send) => { guests.open(id, send); send?.(label()); },
    message: (id, text) => guests.message(id, text),
  },
});

const page: PicturePage = {
  async show({ shown: words, file, crop }) {
    let next: PictureTrack | undefined;
    const gone = (over: PictureNews['over']): void => { if (next && picture === next) tell({ over }); };
    next = !file ? await captured(crop, gone) : file.video ? await film(file.url, file.loop, ctx, sound.input, gone) : await still(file.url);
    const last = picture;
    picture = next;
    shown = words;
    news = { ...news, over: undefined };
    if (next.sounds) await ctx.resume(); else await ctx.suspend();
    for (const audio of [members, ...guests.all()]) audio.setVideo(next.video);
    guests.tell(label());
    last?.stop();
    return { width: next.width, height: next.height };
  },
  meet({ me, peers, ice, signals }) {
    servers = ice.length ? [{ urls: [...ice] }] : [];
    names = new Map(peers.map(({ id, name }) => [id, name]));
    members.update(me, peers);
    for (const { from, data } of signals) members.receive(from, data);
  },
  async news() {
    if (!fresh) await new Promise<void>((done) => { wake = done; setTimeout(done, NEWS_MS); });
    const told = news;
    news = { ...news, sends: [] };
    fresh = false;
    return told;
  },
};
Object.assign(window, { autarkPicture: page });
