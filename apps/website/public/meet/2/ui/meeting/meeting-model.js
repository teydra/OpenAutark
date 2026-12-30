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

import { HUMAN_ID } from '../../shared/ids.js';
import { isOutsideLeg,                                } from '../../shared/model/call.js';
                                                          
import { needsPerson,                   } from '../../shared/model/outside-meeting.js';
                                                                                     
import { digestLine } from '../calls/digest-line.js';

                                              

/** One picture somebody shows: another person's (peopleVideo), an agent's (agentPictures, `personId` its id in `members`, `shown` what it is) or this device's own (callShare, personId HUMAN_ID). */
                                                                                                                                                                                                                                                                                                    

                                           
              
                                      
                                                                                                         
             
               
                                                  
                
                    
                                                           
                 
                                                                              
               
                                                           
                     
                                                 
              
                                                         
                 
                                                                                                              
                                 
                                                                                                                   
             
                                                                                     
                     
 

                                            
                                                                                                     
                                 
                                                                                            
                                    
                                                                    
                                                             
                                                                                                
                  
                                                                                                         
                   
                                      
                                                                             
                                
                                      
                                    
                                                                                                                           
                                                       
                                                                                                                        
                                                                          
                                                                               
                                                       
                        
                     
 

                                            
                                                                 
                         
                                                                                             
                          
                                                                  
                
 

export const shareKey = (personId        )         => `screen:${personId}`;

/** "Manager shows the window “Budget” (1280×720)". */
export const showsLine = (name        , shown         )         => (shown ? `${name} shows ${shown}` : `${name}'s picture`);

/** The shared screens in the order they appeared: those still shown keep their place, new ones go last. */
export function trackShares(before                   , now                   )           {
  return [...before.filter((key) => now.includes(key)), ...now.filter((key) => !before.includes(key))];
}

function agentTile   (member            , agent                            , input                 )                 {
  const { state } = input;
  const id = member.id ?? member.name;
  const busy = !!(agent && (agent.doing || agent.working));
  return {
    key: `agent:${id}`, kind: 'agent', id, name: member.name, self: false,
    speaking: !!agent?.speaking || input.speakingPeople.has(id), muted: false, listening: agent?.role === 'listening',
    ...(agent && !agent.speaking && state?.floor?.next?.agentId === id ? { next: true          } : {}),
    ...(agent && busy ? { doing: digestLine(agent) } : {}),
  };
}

/** The people of the roster once each (a person's devices are one tile), this device's own person first. */
function personTiles   (input                 )                   {
  const tiles = new Map                        ();
  const add = (id        , name        , self         , guest = false) => {
    if (tiles.has(id)) return;
    // this device's own camera wins over one of another device of the same person
    const camera = input.pictures.find((picture) => picture.personId === id && picture.kind === 'camera');
    const link = self ? undefined : input.links?.get(id);
    tiles.set(id, {
      key: `person:${id}`, kind: 'person', id, name: self ? 'You' : name, self,
      speaking: self ? input.selfSpeaking && !input.selfMuted : input.speakingPeople.has(id),
      muted: self ? input.selfMuted : !!input.mutedPeople?.has(id), listening: false,
      ...(guest ? { guest: true          } : {}),
      ...(link ? { link } : {}),
      ...(camera ? { stream: camera.stream, ...(camera.mirrored ? { mirrored: true } : {}) } : {}),
    });
  };
  const people = input.members.filter((member) => member.kind === 'person').map((member) => ({ member, key: input.keyOf(member) }));
  const own = (one                                     ) => input.joined && (one.key === HUMAN_ID || one.member.name === input.selfName);
  if (input.joined) add(HUMAN_ID, input.selfName, true);
  for (const one of people) if (!own(one)) add(one.key, one.member.name, false);
  for (const guest of input.guests ?? []) add(guest.id, guest.name, false, true);
  // heard before the roster names them, or never named by it; this person's own other device stays "You"
  const mine = (name        ) => input.joined && (name === input.selfName || people.some((one) => own(one) && one.member.device === name));
  for (const one of input.heard ?? []) if (one.guest || !mine(one.name)) add(one.personId, one.name || 'Someone', false, one.guest);
  return [...tiles.values()];
}

/** Names in a line: "Cleo", "Cleo and Dan", "Cleo, Dan and 2 more". */
function nameList(names                   )         {
  if (names.length < 3) return names.join(' and ');
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/**
 * Beside Join on a device that is not in the meeting: whom it hears. Nobody of this meeting (said only when somebody is
 * there), the moment its sound takes to end, or – while this window is in another call – the people of that one, so a voice
 * is never taken for somebody of this meeting. `chat`: the name of the chat their call is in.
 */
export function notInLine(count        , here                   , elsewhere                                               )                     {
  const names = (all                   ) => nameList([...new Set(all.map((name) => name || 'Someone'))]);
  if (here.length) return `You still hear ${names(here)}`;
  if (elsewhere.length) {
    const chats = new Set(elsewhere.map((one) => one.chat));
    return `You hear ${names(elsewhere.map((one) => one.name))} from ${chats.size === 1 ? [...chats][0] : 'other calls'}, nobody from here`;
  }
  return count ? 'You hear nobody here until you join' : undefined;
}

/** Who is on the screen: the stage (a shared screen) and the tiles, in their order. */
export function meetingScene   (input                 )                  {
  const persons = personTiles(input);
  const agents = input.members.filter((member) => member.kind === 'agent')
    .map((member) => agentTile   (member, input.state?.agents.find((agent) => agent.agentId === member.id), input))
    .sort((a, b) => Number(a.listening) - Number(b.listening));

  const screens                   = [];
  const shows                   = []; // what agents show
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
    const tile                 = {
      key, kind: 'screen', id: picture.personId, name: picture.outside ?? (self ? 'Your screen' : `${owner?.name ?? 'Someone'}'s screen`), self, speaking: false, muted: false, listening: false,
      ...(owner?.guest ? { guest: true          } : {}), stream: picture.stream,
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
const identity = (name        )         => name.trim().replace(/\s*\(AI\)$/i, '').toLocaleLowerCase();

/**
 * 7-5.3 (batch 7 #9: the Manager stood there twice – as itself and as a muted guest of the phone it opened the link on): a
 * guest by the guest link named as an agent of this call is that agent, one tile – its speaking lights the agent's tile.
 */
function withoutAgentGuests   (persons                  , agents                  )                   {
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

                                                                              

/** Columns by tile count: PC 1 · 2 (2–4) · 3 (5–9) · 4; a phone 1 (up to 2) · 2. */
export function gridColumns(count        , phone         )         {
  if (phone) return count <= 2 ? 1 : 2;
  if (count <= 1) return 1;
  if (count <= 4) return 2;
  return count <= 9 ? 3 : 4;
}

/**
 * The grid in a stage of `width` × `height` pixels: on a PC tiles are 16:9, as large as all of them fit; on a phone they
 * fill the width, at most 4:5 tall, squatter to fit and the stage scrolls once they would get lower than PHONE_MIN_HEIGHT.
 */
export function gridLayout(count        , width        , height        , phone         )             {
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

                                                                               

/** Who is in a meeting now, from its roster: a person once, however many devices. */
export function whoIsIn(members                       , keyOf                                )            {
  const who = new Map                 ();
  for (const member of members) {
    const id = keyOf(member);
    if (!who.has(id)) who.set(id, { id, name: member.name, kind: member.kind });
  }
  return [...who.values()];
}

/** A room's line on the Meetings page: "3 here", or "Nobody here" – the faces under it say who. */
export function roomLine(count        )         {
  return count ? `${count} here` : 'Nobody here';
}

/** Who an invite-only meeting is for, the first few by name. */
export function invitedLine(names                   )         {
  if (!names.length) return 'Only invited';
  const more = names.length - 4;
  return `Invited: ${names.slice(0, more > 1 ? 4 : 5).join(', ')}${more > 1 ? ` and ${more} more` : ''}`;
}

/**
 * What the call's seat in an outside meeting said last (runtime calls/outside/bridge.ts): at its door, or why it is not there.
 * Nothing once it came in or left. `open`: it is not there and will not be by itself, so the person gets the link and
 * `act`, what the button beside it does (calls.outsideJoin).
 */
export function outsideLine(lines                                      , callId                    , service         )                                                                                    {
  for (let i = lines.length - 1; callId && i >= 0; i--) {
    const status = lines[i].meta?.status;
    const details = status?.details                                                                                                ;
    if (details?.callId !== callId) continue;
    if (details.outside && details.service && details.service !== service) return undefined;
    if (details.outside) {
      if (!status?.text) return undefined;
      const open = details.outside !== 'waiting' && details.outside !== 'joining';
      return { text: status.text, open, ...(open ? { act: needsPerson(details.outside) ? 'Finish joining'          : 'Try again'          } : {}) };
    }
    if (details.device && isOutsideLeg(details.device)) return undefined;
  }
  return undefined;
}
