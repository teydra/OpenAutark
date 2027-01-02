// 3.1.184 (owner 10.12.2026: a meeting is its own space like Google Meet or Discord, not inside the chat): the meeting
// screen's rules as plain functions over the call's roster and the pictures people show: who has a tile – from calls.live's
// LiveCall.members, which every PC gets, so the holder and a PC that joined show the same ones; the holder's live state
// (CallLiveState, only there) adds what its agents do – and in which order (this device's person first as "You", the other
// people, then the agents, those in before those listening) – whoever is heard here has one, also while the roster does not
// name them –, what a device that is not in says beside Join about whom it hears, which
// shared screen takes the stage (the newest; any other one is a tile; what an agent shows takes it only while no person
// shares, else it is in the agent's own tile), how many columns the grid has and how large a tile
// is (the layout chooses itself from the tile count and the stage's size – no layout menu), and the Meetings page's line
// of a room ("3 here").
// Owns: these rules. Never: reads stores, signals or the clock (callers pass them), renders, touches media.

import { HUMAN_ID } from '../../shared/ids.ts';
import { isOutsideLeg, type CallJoin, type CallMember } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import { needsPerson, type MeetingPhase } from '../../shared/model/outside-meeting.ts';
import type { CallAgentState, CallLiveState } from '../../shared/model/call-live.ts';
import { digestLine } from '../calls/digest-line.ts';

export type PictureKind = 'camera' | 'screen';

/** One picture somebody shows: another person's (peopleVideo), an agent's (agentPictures, `personId` its id in `members`, `shown` what it is) or this device's own (callShare, personId HUMAN_ID). */
export interface Picture<S = unknown> { personId: string; kind: PictureKind; stream: S; shown?: string; /** The picture of the call's outside meeting, by the name of its service. */ outside?: string; /** This device's camera, mirrored for everyone already (ui/camera). */ mirrored?: boolean }

export interface MeetingTile<S = unknown> {
  key: string;
  kind: 'person' | 'agent' | 'screen';
  /** Whose it is: HUMAN_ID for this device's person, another person's key (tileKey) or an agent's id. */
  id: string;
  name: string;
  /** This device's own person (or its screen). */
  self: boolean;
  speaking: boolean;
  /** Their microphone is off, as their own window says. */
  muted: boolean;
  /** Came by the guest link, in a browser (a screen: of somebody who did). */
  guest?: true;
  /** An agent in the background: present, not speaking. */
  listening: boolean;
  /** An agent the floor picked to speak next. */
  next?: true;
  /** An agent's Digest line, while it does something. */
  doing?: string;
  /** This device neither hears nor sees them yet: the connection is being made, or none came about so far. */
  link?: 'connecting' | 'failed';
  /** The camera picture (a person's tile), the shared screen (a screen tile) or what an agent shows (its tile). */
  stream?: S;
  /** The own camera goes out mirrored: its tile, a mirror too, shows it as it is. */
  mirrored?: boolean;
}

export interface MeetingInput<S = unknown> {
  /** Who is in the call (calls.live LiveCall.members): agents by id, people one entry per device. */
  members: readonly CallMember[];
  /** The key a person's pictures and speaking carry on this PC (people-call.ts tileKey). */
  keyOf(member: CallMember): string;
  /** Only on the PC that holds the call: what its agents do now. */
  state: Pick<CallLiveState, 'agents' | 'floor'> | undefined;
  /** This device talks in the meeting: its own tile is there even before the roster says so. */
  joined: boolean;
  /** This device's own name: its tile before the roster names it, and how the roster's entry is told. */
  selfName: string;
  pictures: ReadonlyArray<Picture<S>>;
  /** Keys of the shared screens in the order they appeared (trackShares). */
  shareOrder: readonly string[];
  speakingPeople: ReadonlySet<string>;
  mutedPeople?: ReadonlySet<string>;
  /** Who came by the guest link: the call's roster does not know them. `id`: the key their pictures and speaking carry. */
  guests?: ReadonlyArray<{ id: string; name: string }>;
  /** Whose sound of this call plays on this device now (people-call.ts peopleHeard): nobody is heard without a tile. */
  heard?: ReadonlyArray<{ personId: string; name: string; guest?: true }>;
  /** Whom this device has no connection to (people-call.ts peopleUnlinked). */
  links?: ReadonlyMap<string, 'connecting' | 'failed'>;
  selfSpeaking: boolean;
  selfMuted: boolean;
}

export interface MeetingScene<S = unknown> {
  /** The shared screen that takes the stage, if one is shown. */
  stage?: MeetingTile<S>;
  /** Everybody (and any further shared screen) – the grid, or the strip beside the stage. */
  tiles: MeetingTile<S>[];
  /** How many people and agents are in (screens do not count). */
  count: number;
}

export const shareKey = (personId: string): string => `screen:${personId}`;

/** "Manager shows the window “Budget” (1280×720)". */
export const showsLine = (name: string, shown?: string): string => (shown ? `${name} shows ${shown}` : `${name}'s picture`);

/** The shared screens in the order they appeared: those still shown keep their place, new ones go last. */
export function trackShares(before: readonly string[], now: readonly string[]): string[] {
  return [...before.filter((key) => now.includes(key)), ...now.filter((key) => !before.includes(key))];
}

function agentTile<S>(member: CallMember, agent: CallAgentState | undefined, input: MeetingInput<S>): MeetingTile<S> {
  const { state } = input;
  const id = member.id ?? member.name;
  const busy = !!(agent && (agent.doing || agent.working));
  return {
    key: `agent:${id}`, kind: 'agent', id, name: member.name, self: false,
    speaking: !!agent?.speaking || input.speakingPeople.has(id), muted: false, listening: agent?.role === 'listening',
    ...(agent && !agent.speaking && state?.floor?.next?.agentId === id ? { next: true as const } : {}),
    ...(agent && busy ? { doing: digestLine(agent) } : {}),
  };
}

/** The people of the roster once each (a person's devices are one tile), this device's own person first. */
function personTiles<S>(input: MeetingInput<S>): MeetingTile<S>[] {
  const tiles = new Map<string, MeetingTile<S>>();
  const add = (id: string, name: string, self: boolean, guest = false) => {
    if (tiles.has(id)) return;
    // this device's own camera wins over one of another device of the same person
    const camera = input.pictures.find((picture) => picture.personId === id && picture.kind === 'camera');
    const link = self ? undefined : input.links?.get(id);
    tiles.set(id, {
      key: `person:${id}`, kind: 'person', id, name: self ? 'You' : name, self,
      speaking: self ? input.selfSpeaking && !input.selfMuted : input.speakingPeople.has(id),
      muted: self ? input.selfMuted : !!input.mutedPeople?.has(id), listening: false,
      ...(guest ? { guest: true as const } : {}),
      ...(link ? { link } : {}),
      ...(camera ? { stream: camera.stream, ...(camera.mirrored ? { mirrored: true } : {}) } : {}),
    });
  };
  const people = input.members.filter((member) => member.kind === 'person').map((member) => ({ member, key: input.keyOf(member) }));
  const own = (one: { member: CallMember; key: string }) => input.joined && (one.key === HUMAN_ID || one.member.name === input.selfName);
  if (input.joined) add(HUMAN_ID, input.selfName, true);
  for (const one of people) if (!own(one)) add(one.key, one.member.name, false);
  for (const guest of input.guests ?? []) add(guest.id, guest.name, false, true);
  // heard before the roster names them, or never named by it; this person's own other device stays "You"
  const mine = (name: string) => input.joined && (name === input.selfName || people.some((one) => own(one) && one.member.device === name));
  for (const one of input.heard ?? []) if (one.guest || !mine(one.name)) add(one.personId, one.name || 'Someone', false, one.guest);
  return [...tiles.values()];
}

/** Names in a line: "Cleo", "Cleo and Dan", "Cleo, Dan and 2 more". */
function nameList(names: readonly string[]): string {
  if (names.length < 3) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/**
 * Beside Join on a device that is not in the meeting: whom it hears. Nobody of this meeting (said only when somebody is
 * there), the moment its sound takes to end, or – while this window is in another call – the people of that one, so a voice
 * is never taken for somebody of this meeting. `chat`: the name of the chat their call is in.
 */
export function notInLine(count: number, here: readonly string[], elsewhere: ReadonlyArray<{ name: string; chat: string }>): string | undefined {
  const names = (all: readonly string[]) => nameList([...new Set(all.map((name) => name || 'Someone'))]);
  if (here.length) return `You still hear ${names(here)}`;
  if (elsewhere.length) {
    const chats = new Set(elsewhere.map((one) => one.chat));
    return `You hear ${names(elsewhere.map((one) => one.name))} from ${chats.size === 1 ? [...chats][0] : 'other calls'}, nobody from here`;
  }
  return count ? 'You hear nobody here until you join' : undefined;
}

/** Who is on the screen: the stage (a shared screen) and the tiles, in their order. */
export function meetingScene<S>(input: MeetingInput<S>): MeetingScene<S> {
  const persons = personTiles(input);
  const agents = input.members.filter((member) => member.kind === 'agent')
    .map((member) => agentTile<S>(member, input.state?.agents.find((agent) => agent.agentId === member.id), input))
    .sort((a, b) => Number(a.listening) - Number(b.listening));

  const screens: MeetingTile<S>[] = [];
  const shows: MeetingTile<S>[] = []; // what agents show
  for (const key of input.shareOrder) {
    const picture = input.pictures.find((one) => one.kind === 'screen' && shareKey(one.personId) === key);
    if (!picture) continue;
    const agent = agents.find((one) => one.id === picture.personId);
    if (agent) {
      agent.stream = picture.stream;
      shows.push({ key, kind: 'screen', id: agent.id, name: showsLine(agent.name, picture.shown), self: false, speaking: false, muted: false, listening: false, stream: picture.stream });
      continue;
    }
    const self = picture.personId === HUMAN_ID;
    const owner = persons.find((person) => person.id === picture.personId);
    const tile: MeetingTile<S> = {
      key, kind: 'screen', id: picture.personId, name: picture.outside ?? (self ? 'Your screen' : `${owner?.name ?? 'Someone'}'s screen`), self, speaking: false, muted: false, listening: false,
      ...(owner?.guest ? { guest: true as const } : {}), stream: picture.stream,
    };
    if (picture.outside) screens.unshift(tile); // the outside meeting is always there: a screen somebody shares here goes before it
    else screens.push(tile);
  }
  const stage = screens.pop() ?? shows.pop(); // the newest takes the stage, a person's before an agent's
  for (const agent of agents) if (stage && agent.stream === stage.stream) delete agent.stream; // one picture, one place
  const people = withoutAgentGuests(persons, agents);
  return { ...(stage ? { stage } : {}), tiles: [...people, ...screens, ...agents], count: people.length + agents.length };
}

/** A name as an identity: trimmed, case-free, without the "(AI)" the bridge adds to an agent's name. */
const identity = (name: string): string => name.trim().replace(/\s*\(AI\)$/i, '').toLocaleLowerCase();

/**
 * 7-5.3 (batch 7 #9: the Manager stood there twice – as itself and as a muted guest of the phone it opened the link on): a
 * guest by the guest link named as an agent of this call is that agent, one tile – its speaking lights the agent's tile.
 */
function withoutAgentGuests<S>(persons: MeetingTile<S>[], agents: MeetingTile<S>[]): MeetingTile<S>[] {
  const byName = new Map(agents.map((agent) => [identity(agent.name), agent]));
  return persons.filter((person) => {
    const agent = person.guest && !person.self ? byName.get(identity(person.name)) : undefined;
    if (!agent) return true;
    if (person.speaking) agent.speaking = true;
    return false;
  });
}

// ------------------------------------------------------------------ the layout

export const TILE_GAP = 8;
/** On a phone tiles never get lower than this; past that the stage scrolls. */
export const PHONE_MIN_HEIGHT = 150;

export interface GridLayout { columns: number; width: number; height: number }

/** Columns by tile count: PC 1 · 2 (2–4) · 3 (5–9) · 4; a phone 1 (up to 2) · 2. */
export function gridColumns(count: number, phone: boolean): number {
  if (phone) return count <= 2 ? 1 : 2;
  if (count <= 1) return 1;
  if (count <= 4) return 2;
  return count <= 9 ? 3 : 4;
}

/**
 * The grid in a stage of `width` × `height` pixels: on a PC tiles are 16:9, as large as all of them fit; on a phone they
 * fill the width, at most 4:5 tall, squatter to fit and the stage scrolls once they would get lower than PHONE_MIN_HEIGHT.
 */
export function gridLayout(count: number, width: number, height: number, phone: boolean): GridLayout {
  const columns = gridColumns(count, phone);
  const rows = Math.max(1, Math.ceil(count / columns));
  const columnWidth = Math.max(0, (width - TILE_GAP * (columns - 1)) / columns);
  const rowHeight = Math.max(0, (height - TILE_GAP * (rows - 1)) / rows);
  if (phone) {
    return { columns, width: Math.floor(columnWidth), height: Math.floor(Math.min(columnWidth * 5 / 4, Math.max(PHONE_MIN_HEIGHT, rowHeight))) };
  }
  const tile = Math.min(columnWidth, rowHeight * 16 / 9);
  return { columns, width: Math.floor(tile), height: Math.floor(tile * 9 / 16) };
}

// ------------------------------------------------------------------ the Meetings page

export interface WhoIsIn { id: string; name: string; kind: 'person' | 'agent' }

/** Who is in a meeting now, from its roster: a person once, however many devices. */
export function whoIsIn(members: readonly CallMember[], keyOf: (member: CallMember) => string): WhoIsIn[] {
  const who = new Map<string, WhoIsIn>();
  for (const member of members) {
    const id = keyOf(member);
    if (!who.has(id)) who.set(id, { id, name: member.name, kind: member.kind });
  }
  return [...who.values()];
}

/** A room's line on the Meetings page: "3 here", or "Nobody here" – the faces under it say who. */
export function roomLine(count: number): string {
  return count ? `${count} here` : 'Nobody here';
}

/** Who an invite-only meeting is for, the first few by name. */
export function invitedLine(names: readonly string[]): string {
  if (!names.length) return 'Only invited';
  const more = names.length - 4;
  return `Invited: ${names.slice(0, more > 1 ? 4 : 5).join(', ')}${more > 1 ? ` and ${more} more` : ''}`;
}

/**
 * What the call's seat in an outside meeting said last (runtime calls/outside/bridge.ts): at its door, or why it is not there.
 * Nothing once it came in or left. `open`: it is not there and will not be by itself, so the person gets the link and
 * `act`, what the button beside it does (calls.outsideJoin). A line with a `pc` is about that PC's person alone, so only its windows
 * (`here`) count it, also once another seat brings the call.
 */
export function outsideLine(lines: ReadonlyArray<Pick<Message, 'meta'>>, callId: string | undefined, service?: string, here?: string): { text: string; open: boolean; act?: 'Finish joining' | 'Try again' } | undefined {
  let shared = false; // the call itself is in there
  for (let i = lines.length - 1; callId && i >= 0; i--) {
    const status = lines[i].meta?.status;
    const details = status?.details as { callId?: string; outside?: MeetingPhase; service?: string; pc?: string; device?: CallJoin } | undefined;
    if (details?.callId !== callId) continue;
    if (details.outside && details.service && details.service !== service) return undefined;
    if (details.outside) {
      if (details.pc && details.pc !== here) continue;
      if (!status?.text || (shared && !details.pc)) return undefined;
      const open = details.outside !== 'waiting' && details.outside !== 'joining';
      return { text: status.text, open, ...(open ? { act: needsPerson(details.outside) ? 'Finish joining' as const : 'Try again' as const } : {}) };
    }
    if (!details.device || !isOutsideLeg(details.device)) continue;
    if (!here || details.device.pc === here) return undefined;
    shared = true;
  }
  return undefined;
}
