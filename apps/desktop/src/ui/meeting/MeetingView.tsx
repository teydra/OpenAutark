// 3.1.184 (owner 10.12.2026: a meeting is its own space like Google Meet or Discord – camera, screen sharing, everyone
// hears everyone including the agents, join and leave freely, the chat sits beside it): a room's meeting screen,
// #/meeting/<chatId>. Who is in comes from calls.live's roster, the same on every PC; the call's live state, which only the
// PC holding the call has (calls/call-live-store.ts), adds what the agents do, who knocks, captions and the clock. Top to
// bottom: the app's header row (the room's name and clock, how many are here), the dark stage – a thin row with the
// AI voice notice and the voice switch; the tiles (meeting-model.ts chooses the layout: everyone in a grid, or a shared
// screen large with the others in a strip); entry requests, private questions and who speaks next; the captions – and the
// controls: Mute · Camera · Share on PC · Chat · More · Leave. Not joined: the same tiles,
// read-only, a line that says whom this device hears, Join or Request and the meeting's own outside link. The room's chat stands beside the stage on a PC; a phone opens it as its own page.
// Owns: this screen's markup and its join/leave tones (meeting-sound.ts). Never: starts or ends audio or video itself
// (open-meeting.ts, chat/call/call-view.ts), changes the call's state (call-live-store.ts actions), carries media.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { HUMAN_ID } from '../../shared/ids.ts';
import { AI_VOICE_NOTICE, OUTSIDE_LEG } from '../../shared/model/call.ts';
import { seatLink } from '../../shared/model/outside-meeting.ts';
import { isMeeting, isRestricted } from '../../shared/model/meeting.ts';
import { roomMatching } from '../../shared/model/room-topics.ts';
import { AddSheet } from '../calls/AddSheet.tsx';
import { endPicture } from '../calls/AgentPicture.tsx';
import { demo, liveInChat } from '../calls/call-live-store.ts';
import { VoiceSwitch } from '../calls/EngineLine.tsx';
import { fakePictures } from '../calls/fake-live.ts';
import { FloorQueue } from '../calls/FloorQueue.tsx';
import { captionView, hungUpLines, knockingAgents, titleLine } from '../calls/in-call-model.ts';
import { useNow } from '../calls/InCall.tsx';
import { KnockChip } from '../calls/KnockChip.tsx';
import { askPhoneRoutes } from '../calls/phone-route.ts';
import { mirroredForAll } from '../camera/camera-picture.ts';
import { agentPictures } from '../chat/call/agent-pictures.ts';
import { micMeter, SPEAKER_FLOOR } from '../chat/call/levels.ts';
import { callShares } from '../chat/call/call-view.ts';
import { callMuted } from '../chat/call/mute.ts';
import { peopleHeard, peopleMuted, peopleSpeaking, peopleUnlinked, peopleVideo, tileKey } from '../chat/call/people-call.ts';
import { hangUp, inCallHere } from '../chat/call/CallHeader.tsx';
import { quietHere } from '../chat/call/quiet-state.ts';
import { liveMiss } from '../chat/call/realtime-call.ts';
import { ChatView } from '../chat/ChatView.tsx';
import { CANNOT_SPEAK, cannotSpeak } from '../chat/composer/device-speech.ts';
import { phoneFeedbackCells } from '../feedback/cell.tsx';
import { ChatFace } from '../lib/chat-face.tsx';
import { messagesFor } from '../lib/chat-lines.ts';
import { personLabel } from '../lib/chat-naming.ts';
import { useDevices } from '../lib/devices.ts';
import { backCell, Header, type HeaderCell } from '../lib/header.tsx';
import { back, isGoneScreen, leaveRemovedMeeting, navigate, route } from '../lib/router.ts';
import { selfIdentity } from '../lib/self-identity.ts';
import { voiceSessions } from '../lib/shell-state.ts';
import { conversationMap, ensureConversation, settings } from '../lib/store.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { IconButton } from '../lib/ui.tsx';
import { invitedLine, meetingScene, notInLine, outsideLine, roomLine, shareKey, trackShares, type Picture } from './meeting-model.ts';
import { cueGate, meetingCue, playCue } from './meeting-sound.ts';
import { canInvite, inviteTo, meetingName, runningMeeting } from './open-meeting.ts';
import { RoomEnd } from './RoomEnd.tsx';
import { RoomJoin, RoomResponses } from './RoomResponses.tsx';
import { RoomInviteQuestion } from './RoomInviteQuestion.tsx';
import { Control, Controls } from './MeetingControls.tsx';
import { guestRoom, guestsAsking, hasGuest, removeGuest } from './guest-host.ts';
import { ChatTabs, GuestAsks, GuestChat, GuestSheet } from './MeetingGuests.tsx';
import { RecordControl, RecordingSign, RecordSheet } from './MeetingRecording.tsx';
import { OutsideJoin, OutsideLink } from './OutsideLink.tsx';
import { MeetingSettings } from './MeetingSettings.tsx';
import { look, ScreenTile } from './MeetingTiles.tsx';
import { CameraWatch } from '../calls/ShareStrip.tsx';
import { TileGrid } from './stage.ts';

export function MeetingView(props: { conversationId: string; phone: boolean }) {
  const { conversationId, phone } = props;
  const chat = conversationMap.value.get(conversationId);
  const name = chat ? meetingName(chat) : 'Meeting';
  const state = liveInChat(conversationId); // the holder's only
  const { members, callId: runningId } = runningMeeting(conversationId);
  const callId = state?.callId ?? runningId;
  const joined = inCallHere(conversationId);
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [chatWith, setChatWith] = useState<'team' | 'guests'>('team');

  // a room the chat list leaves out (agent-only, the company room before its first line) is fetched on demand
  const missing = !chat;
  useEffect(() => {
    if (!missing) return;
    let active = true;
    const here = () => {
      const at = route.peek();
      return active && at.view === 'meeting' && at.chat === conversationId && !conversationMap.peek().has(conversationId);
    };
    // A native notification can point at an invitation withdrawn since it was sent.
    void ensureConversation(conversationId).then(() => {
      if (here() && isGoneScreen(route.peek())) leaveRemovedMeeting(conversationId);
    }, (error: unknown) => { if (here()) toastError(error, 'Meeting not loaded'); });
    return () => { active = false; };
  }, [conversationId, missing]);
  useEffect(() => { askPhoneRoutes(); }, []); // the Android app: where the call sounds, for the sound button's word

  const wanted = inviteTo.value === conversationId; // Invite on the Meetings page or in the meeting's settings
  useEffect(() => { if (wanted) { inviteTo.value = undefined; setInviting(true); } }, [wanted]);

  const guests = guestRoom(conversationId);
  const quiet = quietHere(conversationId); // the person's sound is on another device of theirs
  const muted = callMuted.value && !quiet;
  const selfSpeaking = useSelfSpeaking(joined && !muted && !quiet);
  const pictures = usePictures(conversationId, callId, joined);
  const order = useRef<string[]>([]);
  order.current = trackShares(order.current, pictures.filter((one) => one.kind === 'screen').map((one) => shareKey(one.personId)));
  // whose sound plays here decides who is shown as heard, not whether this device counts as in
  const heard = peopleHeard.value.filter((one) => one.callId === callId);
  const scene = meetingScene<MediaStream>({
    members, keyOf: tileKey, state, joined, selfName: selfIdentity(settings.value?.profile).name, pictures, shareOrder: order.current,
    speakingPeople: demo ? (joined ? DEMO_SPEAKING : NOBODY) : new Set(heard.map((one) => one.personId).filter((id) => peopleSpeaking.value.has(id))), selfSpeaking, selfMuted: muted,
    mutedPeople: joined ? peopleMuted.value : NOBODY, guests: joined ? guests.inside : [], heard,
    links: joined ? peopleUnlinked.value : undefined,
  });
  // only once the roster is here: the people already in are no news
  useJoinLeaveTones(joined && members.length ? scene.tiles.filter((tile) => tile.kind === 'person').map((tile) => tile.id) : undefined);

  // the chat's settings alone make a meeting: any other chat at this address opens as the chat it is
  const notRoom = !!chat && !isMeeting(chat.settings);
  useEffect(() => { if (notRoom) navigate({ view: 'chat', id: conversationId }, { replace: true }); }, [notRoom, conversationId]);
  const pc = useDevices().find((device) => device.self)?.id;
  if (notRoom) return null;
  if (missing) return <Header zone={phone ? 'phone' : 'main'} lead={backCell(back)} title="Meeting" />;

  const toList = () => navigate({ view: 'calls' });
  const restricted = !!chat && isRestricted(chat.settings);
  const invited = restricted ? invitedLine(chat.members.filter((member) => !member.leftAt).sort((a, b) => Number(b.memberId === HUMAN_ID) - Number(a.memberId === HUMAN_ID))
    .map((member) => (member.memberId === HUMAN_ID ? 'You' : personLabel(member.memberId)))) : undefined;
  // the guests' chat is a second one beside the team's, there while guests are; on a phone it lies over the stage
  const guestChat = joined && (guests.inside.length > 0 || guests.lines.length > 0);
  const unseen = guests.lines.length > guests.seen;
  const chatShown = chatOpen && (!phone || guestChat);
  const tab = guestChat ? chatWith : 'team';
  const teamPage = () => navigate({ view: 'meeting', chat: conversationId, messages: true });
  const openChat = () => {
    if (phone && !guestChat) return teamPage();
    if (!chatOpen && (phone || unseen)) setChatWith('guests');
    setChatOpen(!chatOpen);
  };
  const chooseChat = (value: 'team' | 'guests') => { if (phone && value === 'team') { setChatOpen(false); teamPage(); } else setChatWith(value); };
  const onRemove = guests.hosting ? (id: string, who: string) => {
    if (hasGuest(conversationId, id)) { removeGuest(conversationId, id); pushToast({ title: `${who} was removed` }, 4000); }
  } : undefined;
  const onStop = (agentId: string) => { const picture = agentPictures.value.find((one) => one.callId === callId && one.agentId === agentId); if (picture) endPicture(picture); };

  const actions = [
    ...(chat && isMeeting(chat.settings) && canInvite() ? [{ id: 'guests', icon: 'user-plus' as const, label: 'Invite guests', onClick: () => setInviting(true) }] : []),
    ...(joined && state ? [{ id: 'add', icon: 'plus' as const, label: 'Add to the meeting', onClick: () => setAdding(!adding) }] : []),
    ...(chat ? [{ id: 'meeting-settings', icon: 'gear-six' as const, label: `Settings for ${name}`, onClick: () => navigate({ view: 'meeting', chat: conversationId, settings: true }) }] : []),
  ];
  const cells = [...(joined ? [] : actions), ...(phone ? phoneFeedbackCells() : [])];
  const lead: HeaderCell = phone && joined
    ? { id: 'shrink', icon: 'caret-down', label: 'Back to Meetings – you stay in', onClick: toList }
    : backCell(back);

  const miss = state && liveMiss.value?.conversationId === conversationId && state.voice?.transport !== 'webrtc' ? liveMiss.value.line : undefined;
  const agents = scene.tiles.some((tile) => tile.kind === 'agent');
  const outside = joined && chat?.settings.outsideLink ? outsideLine(messagesFor(conversationId).value, callId, seatLink(chat.settings.outsideLink)?.service, pc) : undefined;
  // not joined: whom this device hears, Join, the chat to read or write before, and the meeting's outside link
  const notIn = joined ? undefined : notInLine(scene.count, heard.map((one) => one.name), peopleHeard.value.filter((one) => one.callId !== callId).map((one) => {
    const other = conversationMap.value.get(one.conversationId);
    return { name: one.name, chat: other ? meetingName(other) : 'another call' };
  }));
  const joinRow = joined ? null : (
    <>
      {invited && <p class="meeting-invited">{invited}</p>}
      {notIn && <p class="meeting-not-in" role="status">{notIn}</p>}
      <RoomJoin key={callId ?? conversationId} chat={chat} callId={callId}>
        <Control icon="chat-circle" label="Chat" on={chatOpen && !phone} pressed={chatOpen && !phone} dot={(chat?.unread ?? 0) > 0 && !chatOpen} onClick={openChat} />
        {chat && <OutsideLink chat={chat} />}
      </RoomJoin>
    </>
  );
  const knocking = joined && state ? knockingAgents(state) : [];
  const caption = joined && state ? captionView(state.caption, 2) : [];
  const loadingVoice = joined && cannotSpeak.value && voiceSessions.value.some((one) => one.conversationId === conversationId);

  return (
    <div class={`meeting-view${phone ? ' phone' : ''}${chatShown && !phone ? ' with-chat' : ''}`} data-meeting={conversationId} data-joined={joined ? '' : undefined}>
      <Header
        zone={phone ? 'phone' : 'main'} twoLine class="meeting-header" lead={lead} cells={cells}
        title={state ? titleLine(name, state.startedAt, now) : name}
        sub={restricted ? `Only invited · ${roomLine(scene.count)}` : roomLine(scene.count)}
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

          {quiet && <p class="meeting-notice" role="status">You are in with another device too. Sound and microphone are off here.</p>}
          <RecordingSign conversationId={conversationId} />
          {joined && !quiet && callId && roomMatching(chat) && <RoomInviteQuestion conversationId={conversationId} callId={callId} />}
          {joined && callId && <RoomEnd key={`end:${callId}`} conversationId={conversationId} callId={callId} />}
          <CameraWatch conversationId={conversationId} />
          {joined && state && hungUpLines(state, now).map((line) => <p key={line} class="meeting-notice hung-up" role="status">{line}</p>)}
          {outside && <p class="meeting-notice outside" role="status">{outside.text}</p>}
          {outside?.open && chat && callId && (
            <div class="meeting-outside-row">
              {outside.act && <OutsideJoin label={outside.act} conversationId={conversationId} callId={callId} />}
              <OutsideLink chat={chat} />
            </div>
          )}
          {scene.count === 0 && !scene.stage ? (
            <div class="meeting-empty">
              {chat && <ChatFace chat={chat} size={72} />}
              <h3>{name}</h3>
              <p>Nobody here</p>
              {joinRow}
            </div>
          ) : (
            <TileGrid screen={scene.stage && <ScreenTile tile={scene.stage} conversationId={conversationId} />} tiles={scene.tiles} phone={phone} look={look} onRemove={onRemove} onStop={onStop} />
          )}

          {(scene.count > 0 || scene.stage) && joinRow}

          {(guestsAsking.value.some((guest) => guest.conversationId === conversationId) || joined) && (
            <div class="meeting-asks">
              {joined && callId && <RoomResponses key={callId} conversationId={conversationId} callId={callId} />}
              <GuestAsks conversationId={conversationId} />
              {joined && state && knocking.map((agent) => <KnockChip key={agent.agentId} callId={state.callId} agent={agent} />)}
              {joined && state && <FloorQueue state={state} />}
            </div>
          )}
          {joined && state && (caption.length > 0 || loadingVoice) && (
            <div class="meeting-captions" aria-live="polite">
              {loadingVoice && <p class="meeting-caption">{CANNOT_SPEAK}</p>}
              {caption.map((line) => (
                <p key={line.key} class={`meeting-caption${line.partial ? ' partial' : ''}`}>
                  <strong>{line.name}:</strong> {line.heard}{line.unheard && <span class="unheard">{line.unheard}</span>}
                </p>
              ))}
            </div>
          )}
          {joined && (
            <Controls
              actions={actions} record={<RecordControl conversationId={conversationId} />}
              conversationId={conversationId} phone={phone} muted={muted} chatOpen={chatShown} unread={(chat?.unread ?? 0) + (unseen ? 1 : 0)}
              onChat={openChat} onLeave={() => { hangUp(conversationId, callId); setChatOpen(false); }}
            />
          )}
        </section>
        {chatShown && (
          <aside class="meeting-chat" aria-label={tab === 'guests' ? 'Chat with guests' : 'Meeting chat'}>
            <header class="meeting-chat-head">
              {guestChat ? <ChatTabs value={tab} unseen={unseen && tab !== 'guests'} onChange={chooseChat} /> : <h3>Chat</h3>}
              <IconButton icon="x" label="Close chat" size="small" onClick={() => setChatOpen(false)} />
            </header>
            {tab === 'guests' ? <GuestChat conversationId={conversationId} /> : <ChatView conversationId={conversationId} embedded />}
          </aside>
        )}
      </div>
      {route.value.view === 'meeting' && route.value.settings && <MeetingSettings conversationId={conversationId} />}
      {chat && <GuestSheet conversationId={conversationId} open={inviting} onClose={() => setInviting(false)} />}
      {joined && <RecordSheet conversationId={conversationId} />}
      {state && <AddSheet state={state} open={adding} onClose={() => setAdding(false)} />}
    </div>
  );
}

// ------------------------------------------------------------------ what the screen listens to

const NOBODY: ReadonlySet<string> = new Set();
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

/** The pictures of this meeting: this device's own (first, so it wins), the other people's and what the agents show. */
function usePictures(conversationId: string, callId: string | undefined, joined: boolean): Picture<MediaStream>[] {
  const drawn = joined && !!demo?.state?.startsWith('meeting'); // the demo's drawn camera and screen (tests, screenshots)
  const fake = useMemo(() => (drawn ? fakePictures(demo?.state === 'meeting-share') : undefined), [drawn]);
  useEffect(() => () => {
    fake?.stop();
    for (const picture of fake?.pictures ?? []) for (const track of picture.stream.getTracks()) track.stop();
  }, [fake]);
  const own = callShares.value.filter((one) => one.conversationId === conversationId && one.callId === callId);
  return [
    ...(joined ? own.map(({ kind, stream }) => ({ personId: HUMAN_ID, kind, stream, mirrored: mirroredForAll(stream) })) : []),
    ...(joined ? [...peopleVideo.value.map((one) => (one.from.endsWith(`/device:${OUTSIDE_LEG}`) ? { ...one, outside: one.name } : one)), ...(fake?.pictures ?? [])].filter((picture) => picture.callId === callId) : []),
    ...(joined ? agentPictures.value.filter((one) => one.callId === callId).map(({ agentId, stream, shown }) => ({ personId: agentId, kind: 'screen' as const, stream, shown })) : []),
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
