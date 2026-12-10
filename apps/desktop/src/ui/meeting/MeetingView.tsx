// 3.1.184 (owner 10.12.2026: a meeting is its own space like Google Meet or Discord – camera, screen sharing, everyone
// hears everyone including the agents, join and leave freely, the chat sits beside it): a room's meeting screen,
// #/meeting/<chatId>. Who is in comes from calls.live's roster, the same on every PC; the call's live state, which only the
// PC holding the call has (calls/call-live-store.ts), adds what the agents do, who knocks, captions and the clock. Top to
// bottom: the app's header row (the room's name and clock, how many are here, + Add), the dark stage – a thin row with the
// AI voice notice and the voice switch; the tiles (meeting-model.ts chooses the layout: everyone in a grid, or a shared
// screen large with the others in a strip); who knocks and who speaks next; the captions or the red Stop banner – and the
// controls: Mute · Camera · Share · Chat · Leave, each with its word under it (the Android app adds its sound button). Not joined: the same tiles,
// read-only, and one Join. The room's chat stands beside the stage on a PC; a phone opens it as its own page.
// Owns: this screen's markup and its join/leave tones (meeting-sound.ts). Never: starts or ends audio or video itself
// (open-meeting.ts, chat/call/call-view.ts), changes the call's state (call-live-store.ts actions), carries media.

import type { VNode } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import { AI_VOICE_NOTICE } from '../../shared/model/call.ts';
import { AddSheet } from '../calls/AddSheet.tsx';
import { AudioPicker } from '../calls/AudioPicker.tsx';
import { demo, liveInChat } from '../calls/call-live-store.ts';
import { VoiceSwitch } from '../calls/EngineLine.tsx';
import { fakePictures } from '../calls/fake-live.ts';
import { FloorQueue } from '../calls/FloorQueue.tsx';
import { captionView, knockingAgents, titleLine } from '../calls/in-call-model.ts';
import { useNow } from '../calls/InCall.tsx';
import { KnockChip } from '../calls/KnockChip.tsx';
import { askPhoneRoutes, audioControlLabel, nextRoute, phoneRoutes, routeToggleHint, setPhoneRoute } from '../calls/phone-route.ts';
import { Face } from '../calls/Roster.tsx';
import { ShareStrip } from '../calls/ShareStrip.tsx';
import { StopBanner } from '../calls/StopBanner.tsx';
import { micMeter, SPEAKER_FLOOR } from '../chat/call/levels.ts';
import { callShare, canShare, stopShare, toggleShare } from '../chat/call/call-view.ts';
import { callMuted, setCallMuted } from '../chat/call/mute.ts';
import { peopleSpeaking, peopleVideo, tileKey } from '../chat/call/people-call.ts';
import { liveCalls } from '../chat/call/call-notices.ts';
import { liveMiss } from '../chat/call/realtime-call.ts';
import { ChatView } from '../chat/ChatView.tsx';
import { CANNOT_SPEAK, cannotSpeak } from '../chat/composer/device-speech.ts';
import { phoneFeedbackCells } from '../feedback/cell.tsx';
import { Avatar, AgentAvatar } from '../lib/avatar.tsx';
import { ChatFace } from '../lib/chat-face.tsx';
import { backCell, Header, type HeaderCell } from '../lib/header.tsx';
import { navigate } from '../lib/router.ts';
import { selfIdentity } from '../lib/self-identity.ts';
import { voiceSessions } from '../lib/shell-state.ts';
import { conversationMap, ensureConversation, settings } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import type { IconName } from '../lib/icons.tsx';
import { Icon, IconButton, Spinner } from '../lib/ui.tsx';
import { speechPulls } from '../settings/speech-models.ts';
import { voiceLoadingLine } from '../settings/speech-models-text.ts';
import { gridLayout, meetingScene, shareKey, trackShares, TILE_GAP, type MeetingTile, type Picture } from './meeting-model.ts';
import { cueGate, meetingCue, playCue } from './meeting-sound.ts';
import { inMeeting, joinMeeting, leaveMeeting, meetingMembers, meetingName } from './open-meeting.ts';

type Tile = MeetingTile<MediaStream>;

export function MeetingView(props: { conversationId: string; phone: boolean }) {
  const { conversationId, phone } = props;
  const chat = conversationMap.value.get(conversationId);
  const name = chat ? meetingName(chat) : 'Meeting';
  const state = liveInChat(conversationId); // the holder's only
  const members = meetingMembers(conversationId);
  const call = liveCalls.value.find((one) => one.conversationId === conversationId && one.state === 'running');
  const callId = state?.callId ?? call?.callId;
  const joined = inMeeting(conversationId);
  const now = useNow();
  const addAnchor = useRef<HTMLElement | null>(null);
  const [adding, setAdding] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [joining, setJoining] = useState(false);

  // a room the chat list leaves out (agent-only, the company room before its first line) is fetched on demand
  const missing = !chat;
  useEffect(() => { if (missing) void ensureConversation(conversationId).catch(() => undefined); }, [conversationId, missing]);
  useEffect(() => { askPhoneRoutes(); }, []); // the Android app: where the call sounds, for the sound button's word

  const muted = callMuted.value;
  const selfSpeaking = useSelfSpeaking(joined && !muted);
  const pictures = usePictures(conversationId, callId, joined);
  const order = useRef<string[]>([]);
  order.current = trackShares(order.current, pictures.filter((one) => one.kind === 'screen').map((one) => shareKey(one.personId)));
  const scene = meetingScene<MediaStream>({
    members, keyOf: tileKey, state, joined, selfName: selfIdentity(settings.value?.profile).name, pictures, cameras: !phone, shareOrder: order.current,
    speakingPeople: !joined ? NOBODY : demo ? DEMO_SPEAKING : peopleSpeaking.value, selfSpeaking, selfMuted: muted,
  });
  // only once the roster is here: the people already in are no news
  useJoinLeaveTones(joined && members.length ? scene.tiles.filter((tile) => tile.kind === 'person').map((tile) => tile.id) : undefined);

  // the chat's room setting alone makes a meeting: any other chat at this address opens as the chat it is
  const notRoom = !!chat && chat.settings.room !== true;
  useEffect(() => { if (notRoom) navigate({ view: 'chat', id: conversationId }, { replace: true }); }, [notRoom, conversationId]);
  if (notRoom) return null;

  const join = () => {
    setJoining(true);
    joinMeeting(conversationId).catch((error: unknown) => toastError(error, 'Meeting not joined')).finally(() => setJoining(false));
  };
  const toList = () => navigate({ view: 'calls' });
  const openChat = () => {
    if (phone) navigate({ view: 'meeting', chat: conversationId, messages: true });
    else setChatOpen(!chatOpen);
  };

  const cells: HeaderCell[] = [
    ...(joined && state ? [{ id: 'add', icon: 'plus' as const, label: 'Add to the meeting', onClick: (event: MouseEvent) => { addAnchor.current = event.currentTarget as HTMLElement; setAdding(!adding); } }] : []),
    ...(phone ? phoneFeedbackCells() : []),
  ];
  const lead: HeaderCell = phone && joined
    ? { id: 'shrink', icon: 'caret-down', label: 'Back to Meetings – you stay in', onClick: toList }
    : { ...backCell(toList), label: 'Back to Meetings' };

  const miss = state && liveMiss.value?.conversationId === conversationId && state.voice?.transport !== 'webrtc' ? liveMiss.value.line : undefined;
  const agents = scene.tiles.some((tile) => tile.kind === 'agent');
  // not joined: Join, and the chat to read or write before
  const joinRow = joined ? null : (
    <div class="meeting-join-row">
      <JoinButton busy={joining} onJoin={join} />
      <Control icon="chat-circle" label="Chat" on={chatOpen && !phone} dot={(chat?.unread ?? 0) > 0 && !chatOpen} onClick={openChat} />
    </div>
  );
  const knocking = joined && state ? knockingAgents(state) : [];
  const caption = joined && state && !state.stop ? captionView(state.caption, 2) : [];
  const loadingVoice = joined && cannotSpeak.value && voiceSessions.value.some((one) => one.conversationId === conversationId);

  return (
    <div class={`meeting-view${phone ? ' phone' : ''}${chatOpen && !phone ? ' with-chat' : ''}`} data-meeting={conversationId} data-joined={joined ? '' : undefined}>
      <Header
        zone={phone ? 'phone' : 'main'} twoLine class="meeting-header" lead={lead} cells={cells}
        title={state ? titleLine(name, state.startedAt, now) : name}
        sub={scene.count ? `${scene.count} here` : 'Nobody here'}
      />
      <div class="meeting-body">
        <section class="meeting-stage" aria-label={`Meeting in ${name}`}>
          {(agents || miss || (joined && state)) && (
            <div class="meeting-top">
              <p class="meeting-notice" role={miss ? 'status' : undefined}>
                {miss ?? (agents ? `${AI_VOICE_NOTICE}${state?.voice?.mode === 'quiet' ? ' · the voice listens quietly' : ''}` : '')}
              </p>
              {joined && state && (
                <VoiceSwitch conversationId={conversationId} voice={state.voice} ranMs={now - state.startedAt} conversation={voiceSessions.value.some((one) => one.conversationId === conversationId)} />
              )}
            </div>
          )}

          {scene.count === 0 && !scene.stage ? (
            <div class="meeting-empty">
              {chat && <ChatFace chat={chat} size={72} />}
              <h3>{name}</h3>
              <p>Nobody here</p>
              {joinRow}
            </div>
          ) : scene.stage ? (
            <div class="meeting-shared">
              <div class="meeting-screen">
                <ScreenTile tile={scene.stage} conversationId={conversationId} />
              </div>
              <ul class="meeting-strip" aria-label="In the meeting">
                {scene.tiles.map((tile) => <TileView key={tile.key} tile={tile} face={48} />)}
              </ul>
            </div>
          ) : (
            <Grid tiles={scene.tiles} phone={phone} />
          )}

          {(scene.count > 0 || scene.stage) && joinRow}

          {joined && state && (
            <div class="meeting-asks">
              {knocking.map((agent) => <KnockChip key={agent.agentId} callId={state.callId} agent={agent} />)}
              <FloorQueue state={state} />
            </div>
          )}
          {joined && state?.stop && <div class="meeting-stop"><StopBanner state={state} /></div>}
          {joined && state && (caption.length > 0 || loadingVoice) && (
            <div class="meeting-captions" aria-live="polite">
              {loadingVoice && <p class="meeting-caption">{voiceLoadingLine(Object.values(speechPulls.value)) ?? CANNOT_SPEAK}</p>}
              {caption.map((line) => (
                <p key={line.key} class={`meeting-caption${line.partial ? ' partial' : ''}`}>
                  <strong>{line.name}:</strong> {line.heard}{line.unheard && <span class="unheard">{line.unheard}</span>}
                </p>
              ))}
            </div>
          )}
          {joined && (
            <Controls
              conversationId={conversationId} phone={phone} muted={muted} chatOpen={chatOpen && !phone} unread={chat?.unread ?? 0}
              onChat={openChat} onLeave={() => { leaveMeeting(conversationId, callId); setChatOpen(false); }}
            />
          )}
        </section>
        {chatOpen && !phone && (
          <aside class="meeting-chat" aria-label="Meeting chat">
            <header class="meeting-chat-head">
              <h3>Chat</h3>
              <IconButton icon="x" label="Close chat" size="small" onClick={() => setChatOpen(false)} />
            </header>
            <ChatView conversationId={conversationId} embedded />
          </aside>
        )}
      </div>
      {state && <AddSheet state={state} open={adding} onClose={() => setAdding(false)} anchor={addAnchor.current} />}
    </div>
  );
}

function JoinButton(props: { busy: boolean; onJoin(): void }) {
  return (
    <button type="button" class="meeting-join" disabled={props.busy} aria-busy={props.busy || undefined} onClick={props.onJoin}>
      {props.busy ? <Spinner size={16} /> : <Icon name="phone" size={18} />}<span>Join</span>
    </button>
  );
}

// ------------------------------------------------------------------ tiles

/** The grid: measured, so tiles are as large as the stage lets all of them be (meeting-model.ts gridLayout). */
function Grid(props: { tiles: Tile[]; phone: boolean }) {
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
  const layout = gridLayout(props.tiles.length, size.width, size.height, props.phone);
  const face = Math.round(Math.min(96, Math.max(32, layout.height * 0.42)));
  return (
    <div class="meeting-grid-box" ref={box}>
      {layout.width > 0 && (
        <ul class="meeting-grid" aria-label="In the meeting" data-columns={layout.columns} style={{ width: `${layout.columns * layout.width + (layout.columns - 1) * TILE_GAP}px`, gap: `${TILE_GAP}px`, '--tile-width': `${layout.width}px`, '--tile-height': `${layout.height}px` }}>
          {props.tiles.map((tile) => <TileView key={tile.key} tile={tile} face={face} />)}
        </ul>
      )}
    </div>
  );
}

function Video(props: { stream: MediaStream; mirrored?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const node = video.current;
    if (!node) return;
    node.srcObject = props.stream;
    node.muted = true; // the sound comes from the call's audio, never from a picture
    void node.play().catch(() => undefined);
    return () => { node.srcObject = null; };
  }, [props.stream]);
  return <video ref={video} class={props.mirrored ? 'mirrored' : undefined} autoPlay playsInline muted />;
}

/** One person, agent or further shared screen. */
function TileView(props: { tile: Tile; face: number }) {
  const { tile, face } = props;
  const word = tile.listening ? 'listening' : tile.next ? 'speaks next' : '';
  const classes = ['meeting-tile', tile.kind, tile.speaking && 'speaking', tile.listening && 'listening', tile.stream && 'live', !!tile.doing && 'busy'].filter(Boolean).join(' ');
  return (
    <li class={classes} data-tile={tile.key} aria-label={[tile.name, tile.kind === 'agent' ? 'AI' : '', word, tile.muted ? 'muted' : '', tile.speaking ? 'speaking' : ''].filter(Boolean).join(', ')}>
      {tile.stream ? <Video stream={tile.stream} mirrored={tile.self && tile.kind === 'person'} /> : (
        <span class="meeting-face">
          {tile.kind === 'agent' ? <Face agentId={tile.id} name={tile.name} size={face} />
            : tile.self ? <AgentAvatar agentId={HUMAN_ID} size={face} />
              : <Avatar name={tile.name} seed={tile.id} size={face} />}
        </span>
      )}
      {tile.doing && <span class="meeting-doing">{tile.doing}</span>}
      <span class="meeting-name">
        <span class="meeting-name-text">{tile.name}</span>
        {tile.kind === 'agent' && <span class="meeting-ai">AI</span>}
        {word && <span class="meeting-word">{word}</span>}
      </span>
      {tile.muted && <span class="meeting-muted" title="Muted"><Icon name="microphone-slash" size={14} /></span>}
    </li>
  );
}

/**
 * The shared screen on the stage. Our own is not shown back large: this device shares its screen, so the picture would
 * show this screen showing itself without end – a small preview with Stop instead (calls/ShareStrip.tsx).
 */
function ScreenTile(props: { tile: Tile; conversationId: string }) {
  const { tile } = props;
  if (tile.self) {
    return (
      <div class="meeting-own-screen" data-tile={tile.key}>
        <p>You are showing your screen</p>
        {callShare.value ? <ShareStrip conversationId={props.conversationId} /> : tile.stream && <Video stream={tile.stream} />}
      </div>
    );
  }
  return (
    <div class="meeting-tile screen live" data-tile={tile.key}>
      {tile.stream && <Video stream={tile.stream} />}
      <span class="meeting-name"><span class="meeting-name-text">{tile.name}</span></span>
    </div>
  );
}

// ------------------------------------------------------------------ controls

function Control(props: { icon: IconName; label: string; on?: boolean; tone?: 'off' | 'leave'; dot?: boolean; word?: string; onClick(): void }): VNode {
  return (
    <span class="meeting-control">
      <button
        type="button" class={`meeting-button${props.on ? ' on' : ''}${props.tone ? ` ${props.tone}` : ''}`}
        aria-label={props.label} title={props.label} aria-pressed={props.on === undefined ? undefined : props.on} onClick={props.onClick}
      >
        <Icon name={props.icon} size={20} />
        {props.tone === 'leave' && <span class="meeting-leave-word">Leave</span>}
        {props.dot && <span class="meeting-dot" aria-hidden="true" />}
      </button>
      {props.tone !== 'leave' && <small aria-hidden="true">{props.word ?? props.label}</small>}
    </span>
  );
}

function Controls(props: { conversationId: string; phone: boolean; muted: boolean; chatOpen: boolean; unread: number; onChat(): void; onLeave(): void }) {
  const { conversationId, muted } = props;
  const share = callShare.value?.conversationId === conversationId ? callShare.value.kind : undefined;
  const routes = phoneRoutes.value;
  const next = nextRoute(routes); // the Android app: one tap to the phone's next sound route
  return (
    <div class="meeting-controls" role="toolbar" aria-label="Meeting controls">
      <span class="meeting-mute">
        <Control icon={muted ? 'microphone-slash' : 'microphone'} label={muted ? 'Unmute' : 'Mute'} on={muted} tone={muted ? 'off' : undefined} onClick={() => setCallMuted(!muted)} />
        <AudioPicker compact />
      </span>
      {!props.phone && canShare('camera') && ( // v2: a phone shows no camera tiles, so it has no camera button
        <Control
          icon={share === 'camera' ? 'video-camera' : 'video-camera-slash'} label={share === 'camera' ? 'Turn camera off' : 'Turn camera on'} word="Camera" on={share === 'camera'}
          onClick={() => { if (share === 'camera') stopShare(conversationId); else void toggleShare(conversationId, 'camera'); }}
        />
      )}
      {canShare('screen') && (
        <Control
          icon="monitor-arrow-up" label={share === 'screen' ? 'Stop sharing' : 'Share screen'} word="Share" on={share === 'screen'}
          onClick={() => { if (share === 'screen') stopShare(conversationId); else void toggleShare(conversationId, 'screen'); }}
        />
      )}
      {next && <Control icon={routes?.current === 'speaker' ? 'speaker-high' : 'phone'} label={routeToggleHint(routes)} word={audioControlLabel(routes)} on={routes?.current === 'speaker'} onClick={() => setPhoneRoute(next)} />}
      <Control icon="chat-circle" label="Chat" on={props.chatOpen} dot={props.unread > 0 && !props.chatOpen} onClick={props.onChat} />
      <Control icon="phone-disconnect" label="Leave" tone="leave" onClick={props.onLeave} />
    </div>
  );
}

// ------------------------------------------------------------------ what the screen listens to

const NOBODY: ReadonlySet<string> = new Set(); // not in the meeting: nobody is heard here
const DEMO_SPEAKING: ReadonlySet<string> = new Set(['leg:Cleo']); // the demo's drawn call: Cleo is heard

/** Whether this device's microphone hears its person now (the live voice's meter; people-only calls have none). */
function useSelfSpeaking(on: boolean): boolean {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!on) { setSpeaking(false); return; }
    const timer = setInterval(() => setSpeaking(micMeter.read(performance.now()) >= SPEAKER_FLOOR), 150);
    return () => clearInterval(timer);
  }, [on]);
  return speaking;
}

/** The pictures of this meeting: this device's own (first, so it wins) and the other people's (part C's signal). */
function usePictures(conversationId: string, callId: string | undefined, joined: boolean): Picture<MediaStream>[] {
  const drawn = joined && !!demo?.state?.startsWith('meeting'); // the demo's drawn camera and screen (tests, screenshots)
  const fake = useMemo(() => (drawn ? fakePictures(demo?.state === 'meeting-share') : []), [drawn]);
  useEffect(() => () => { for (const picture of fake) for (const track of picture.stream.getTracks()) track.stop(); }, [fake]);
  const own = callShare.value;
  return [
    ...(joined && own?.conversationId === conversationId ? [{ personId: HUMAN_ID, kind: own.kind, stream: own.stream }] : []),
    ...(joined ? [...peopleVideo.value, ...fake].filter((picture) => picture.callId === callId) : []),
  ];
}

/** A soft tone when a person joins or leaves the meeting this device is in (meeting-sound.ts). */
function useJoinLeaveTones(ids: readonly string[] | undefined): void {
  const before = useRef<Set<string> | null>(null);
  const gate = useRef(cueGate());
  const key = ids ? [...ids].sort().join(' ') : undefined;
  useEffect(() => {
    if (!ids) { before.current = null; return; }
    const now = new Set(ids);
    const cue = meetingCue(before.current, now, HUMAN_ID);
    before.current = now;
    if (cue && gate.current(Date.now())) playCue(cue);
  }, [key]);
}
