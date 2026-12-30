// Calls: a chat's voice mode on the device the person uses (shared/voice/conversation.ts) – or, with a realtime key, a
// realtime voice session the runtime keeps (runtime/calls/realtime). Every call is one value in its chat: one quiet row
// whose meta.call is the call (CallRecord – written only by the PC of the device, runtime/calls/call-log.ts) with every
// line said in it; each line itself carries meta.call (CallLineMeta) with the call's id. This file holds those shapes, the
// calls.* methods and how a line said by voice is marked (SpeechMeta.live, SpeechMeta.call on the way in).
// B-081 (owner 08.11.2026 "dass die KI den User auch noch anrufen kann … wie bei WhatsApp"): an agent's call (tool
// chat.call) is the same row, born ringing (CallRecord.ring); the device that accepts takes the row (calls.start with
// the callId – also the person's own join from another device), and the row's holder is its PC plus participant (callHolder).
// callState reads ringing / running / missed / declined / ended from the row and the clock; calls.live lists the
// ringing and running calls for every device.
// Owner 19.11.2026 ("mit dem anderen Gerät auch noch reingehen"): more devices of the person join a running call beside
// its holder (CallRecord.joined, calls.start with join); each one's lines go into the same call, each one leaves alone,
// and the holder's place goes to the next device when it leaves (call-log.ts). callMember says whether a device is in.
// Team-Call 21.11.2026 (owner: "wenn zwei Menschen in der Gruppe sind, müssen die joinen können"): the people of a chat
// share its call – every member's PC window sees Join (LiveCall.others: another person's PC holds it) and gets in beside
// the others; each device names its person (CallJoin.person). People hear each other live over WebRTC between their devices
// (ui/chat/call/people-audio.ts; in a meeting room phones too): calls.peers names whom a device talks to, calls.signal carries
// the SDP to that device's PC (runtime/calls/call-peer.ts; the event calls.signal there). The holder's device leaving while another person is
// still in keeps the call with its PC (holderOut) until the last one is out.
// Owns: the shapes shared by runtime and clients (augmenting Methods like model/remote.ts). Never: carries audio beyond the
// realtime chunks or provider keys; a call's lines are copies of its chat rows (text capped at CALL_LINE_TEXT), written and
// kept in step with those rows only by the PC that holds the call row.

                                         
                                                                                                                                        
import { pictureAgent } from './picture-leg.js';
                                                // calls.record* augments Methods only; no runtime import on the guest page

/**
 * The device a call runs on: its key ('pc' for this PC's window, else the paired device id) and its label. `personId`: the
 * human on it as the connection proved it (call-row.ts ownerPersonId – never a display name or a device label); absent for
 * a leg that is no person (the Audio Port). Only a leg with it may answer a ring or take its person's call (call-attach.ts).
 * `signs`: the page on this connection said that it shows when the meeting is recorded (calls.showsRecording).
 * `says`: what the call's line about its next join or leave reads instead of "joined the call" (an agent's picture, pictures.ts).
 */
                                                                                                                                                                                                                                         

/** How a line was said in a call (meta.call, set by the runtime – never by a client). */
                               
                                                         
             
                                                                                                                       
                      
                                
               
                                                                                            
                
                                                                                        
                     
                                                                                                                                                         
               
     
                                                                                                                             
                                                                                                                          
     
                   
     
                                                                                                                         
                                                                                                  
     
                                      
     
                                                                                                                      
                                                                                                                             
     
               
 

/** One line of a call's transcript (CallRecord.lines): who said what when, and the chat row it is. */
                           
             
                                                                                         
               
               
               
                     
 

/**
 * The call's own row (kind 'status', quiet): meta.call with the device as participant 'device:<key>' and its name, the PC
 * that writes it, when it started and ended, and its lines – both sides, the newest CALL_LINES. Every device renders it as
 * one bubble.
 */
                                                  
                                                                                                                                           
              
                    
                   
                                                                                               
                  
                                                                                                                       
                    
                                                                                                                            
                  
                                                                                                                               
                    
                                                                                                                                    
                     
                                                                                                             
                       
                                                                                               
                    
                                                                                                                                      
                      
                                                                              
                  
                                                                                                                                   
                    
                                                                                                                        
                   
                                                                                                                                                                                     
                                 
                                                                                                                                
                    
                                                                                                                                                        
                        
                                                                                                                                                      
                            
                                                                                                                                                                                                                                                
                 
                                                                                                                                                                        
                                                                                                                                                 
                                     
 

/** Who records a running call and since when. `by`: the leg that records (callHolder form), `name`: its person, else its device. */
                                                                                          

/** One voice that did not connect or ended in a call. `act`: the reason is one the person can act on. */
                                                                                                

/**
 * Owner 19.11.2026: a device of the person in a call beside its holder – named like the holder (callHolder of it is its id); Team-Call: with its person's name.
 * `signs`: its app said as it joined that it shows when the meeting is recorded; an older app says nothing, and then nothing is recorded.
 * `quiet`: it held the call until another device of its person took it (runtime/calls/call-attach.ts) – its own voice is over.
 */
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             

/** B-081: how an agent rang (chat.call): who, why (shown on every ringing device), its opening line and the deadline. */
                           
                                                                                                       
                    
                                                                                                                     
                                                                                                                                                       
                                                                        
                                                                                                            
                                     
 

/** B-081: an agent's call rings this long on every device of the person. */
export const RING_MS = 45_000;
/** The ring's reason when the caller's own text was a voice script: shown to the person, left out of the voice context. */
export const SHORT_CALL_WHY = 'a short call';
/** B-081: why a device's part of a call ended when another device took it over (no fallback, no error). */
export const TAKEN_OVER = 'The call goes on on another device.';
/** Why a realtime session ended when its call did, and not by this device (its voice hung up): no fallback, no error. */
export const CALL_ENDED = 'The call ended.';
/**
 * Konrad 27.11.2026 (a call's voice is an AI voice – a clear notice says its speech is machine-generated; kept 17.12.2026
 * when the local voice went, for the cloud voices): the words the call card shows for as long as it shows, and every ring notice carries (the Android app: CallVoiceNote).
 */
export const AI_VOICE_NOTICE = 'AI voice (machine-generated)';
/** C38: what everyone in a recorded meeting reads while it runs, guests too. */
export const recordingNotice = (name        )         => `${name} is recording this meeting`;

/** What a person reads while agents see the camera or screen they show in a call (tool call.look). */
export const seenNotice = (names                   , kind                     )         => `${names.join(' and ')} ${names.length > 1 ? 'see' : 'sees'} your ${kind}`;

/** A ring notice's body (the PC's OS notice, the phones' push): the AI voice notice first – it stays when a long why is cut –, then why. */
export function ringBody(why        )         {
  return why ? `${AI_VOICE_NOTICE}\n${why}` : AI_VOICE_NOTICE;
}

                                                                                

/** Lines a call row keeps (the newest) and characters of one line's text. */
export const CALL_LINES = 120;
/** So many speakers of a recording get a file of their own: what its message takes beside the mix and the transcript. */
export const TRACKS_MAX = 18;
export const CALL_LINE_TEXT = 1000;

/** The call a row is the record of (its meta.call with lines), else undefined. */
export function callRecord(message                                )                         {
  const call = message.meta.call;
  return message.kind === 'status' && call && Array.isArray((call                       ).lines) ? call               : undefined;
}

/**
 * 3.1.91 (owner 07.12.2026: "es wird mir angezeigt, als gibt es eine neue Nachricht, aber das stimmt gar nicht"): a line of
 * a call – a row marked with its call (meta.call, not the call's own row) or a device's join/leave note (details.callId).
 * It is the call's, not the chat's: never in the chat log (the call item's transcript shows it), never unread, never the
 * chat's preview, no push of its own – on every device and in the runtime's summaries (CALL_LINE_SQL). Agents still get
 * it as before: delivery and context read the rows unchanged.
 */
export function callLine(message                                )          {
  if (message.meta.call) return !callRecord(message);
  return message.kind === 'status' && typeof message.meta.status?.details?.callId === 'string';
}

/** 3.1.91: whether a row can be its chat's preview – a non-silent line that is no call's line, or a call's own item. */
export function previewable(message                                           )          {
  return callRecord(message) ? true : !message.silent && !callLine(message);
}

/** callLine in SQL over the messages table (its `kind` and `meta` JSON columns), rule for rule: what list previews and unread counts leave out. */
// `IS`, not `=`: json_type of a missing path is NULL, and NOT (… AND NULL) would stay NULL – a call row without lines not hidden.
export const CALL_LINE_SQL = `COALESCE(CASE WHEN json_type(meta, '$.call') IS 'object' THEN NOT (kind IS 'status' AND json_type(meta, '$.call.lines') IS 'array') ELSE kind IS 'status' AND json_type(meta, '$.status.details.callId') IS 'text' END, 0)`;
/** callRecord in SQL: the call's own row – the chat's call item, shown as its preview. */
export const CALL_ITEM_SQL = `(kind IS 'status' AND json_type(meta, '$.call.lines') IS 'array')`;

/** B-081: where a call stands now – a ring nobody took is missed once its time is over (also before its end is written). */
export function callState(record                                      , now        )            {
  const ring = record.ring;
  if (ring && ring.answeredAt === undefined) {
    if (ring.declined) return 'declined';
    return record.endedAt !== undefined || now >= ring.until ? 'missed' : 'ringing';
  }
  return record.endedAt === undefined ? 'running' : 'ended';
}

/**
 * Calls v3: whether the person may come into a chat's call – as its member, or because it is a standalone room, which adds
 * whoever comes in. The one rule for the runtime's door (calls/live/calls-chat.ts personMayJoin, which also knows the
 * standing "Calls" chat) and the Rooms list.
 */
export function personCanJoinCall(chat                                  , member         )          {
  return member || chat.settings.room === true;
}

/** The Audio Port's device key: a program on this PC speaks into and hears a call through it (runtime/calls/audio-port). */
export const AUDIO_PORT_LEG = 'audio-port';
/** The device key of the call's seat in a Meet, Teams or Zoom meeting (runtime/calls/outside/bridge.ts): it has sound, but is nobody's device – it never holds the call nor keeps it running. */
export const OUTSIDE_LEG = 'outside';
export const isOutsideLeg = (leg                               )          => leg.participant === `device:${OUTSIDE_LEG}`;
/** A leg that is nobody's device: the seat in an outside meeting, an agent's picture. It never holds the call nor keeps it running. */
export const isNobodysLeg = (leg                               )          => isOutsideLeg(leg) || pictureAgent(leg) !== undefined;
/** The same by a device's key. */
export const isNobodysKey = (key        )          => isNobodysLeg({ participant: `device:${key}` });

/** The catalog entry holding the Audio Port's token, which speaks as the person (security/policy.ts vaultRefusal keeps agents off it). */
export const AUDIO_PORT_SECRET = 'autark-audio-port';

/** A line heard through the Audio Port. Sent as "person" it counts as their words, but they opened no chat to say it. */
export const heardThroughPort = (meta                 )          => meta.call?.participant === `device:${AUDIO_PORT_LEG}`;

/** B-081: who holds the call row – its PC and participant (device key 'pc' is the same on every PC). */
export function callHolder(record                                        )         {
  return `${record.pc ?? ''}/${record.participant}`;
}

/** Owner 19.11.2026: whether the device `who` (callHolder form) is in the call – as its holder or joined beside it. */
export function callMember(record                                                                 , who        )          {
  return (!record.holderOut && callHolder(record) === who) || (record.joined ?? []).some((device) => callHolder(device) === who);
}

/** Team-Call: the devices in the call now, the holder first (not after it left: holderOut). An agent's picture is no device: picture-leg.ts. */
export function callDevices(record                                                                                                                                       )             {
  const holder           = { participant: record.participant, name: record.name, ...(record.pc ? { pc: record.pc } : {}), ...(record.person ? { person: record.person } : {}), ...(record.personId ? { personId: record.personId } : {}), ...(record.signs === callHolder(record) ? { signs: true } : {}) };
  return [...(record.holderOut ? [] : [holder]), ...(record.joined ?? []).filter((leg) => pictureAgent(leg) === undefined)];
}

/**
 * Who is in the call by name, the holder first: one person's devices by device name ("Pixel", "Pixel and laptop",
 * "Pixel, laptop and office-pc"); Team-Call: several people by their names ("Dominik and Momo").
 */
export function callDeviceNames(record                                                                                                                )         {
  const devices = callDevices({ participant: '', ...record });
  const people = new Set(devices.map((device) => device.person ?? ''));
  const names = [...new Set(devices.map((device) => (people.size > 1 ? device.person || device.name : device.name)))];
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '';
}

/** One display entry of a running call's roster (LiveCall.members; in a room an agent listening is listed too): an agent by id, a person's leg by name and device label. */
                                                                                                    

/** What a phone's own incoming-call UI is built from: the 'notify' event of a ring, and calls.live after a reconnect. */
                            
             
                
                              
                                                                                
                  
                                                                                              
                                                                           
                                                                                                                                  
                                     
 

/** B-081: a ringing or running call as every device lists it (calls.live): the status line's Accept / Join. */
                           
                 
                
                         
                               
                                                                                                                                  
                        
                                                                                        
                      
                                                                                                                                 
                         
                                                                                                                            
                   
                                           
                     
               
                 
                                                                                                          
                  
                  
                                
                                        
                                                                                           
                            
                                                                                                                           
                
                                                                                                                                   
                    
                  
               
 

/** Team-Call: one WebRTC signal between two people's PC windows in a call (no trickle: an SDP carries its candidates). `stop`: a person ends the agent's picture it goes to. */
                                                                                                    
/** Team-Call: a PC window this window hears and is heard by in a call (callHolder form) and its person's name. */
                           
                           
                                                                                                                                       
             
                                                                                                                                                                              
                  
                                                                                                                            
                 
 
/** CallPersonState.id prefix of another person's legs in a call (their PC's profile name; display only). */
export const LEG_PERSON = 'leg:';
/** The longest SDP a signal carries. */
export const MAX_CALL_SDP = 12 * 1024;

/** Team-Call: the signal a value is, else undefined (checked on both PCs). */
export function callSignal(value         )                         {
  const o = value                                          ;
  if (o?.op === 'hello' || o?.op === 'bye' || o?.op === 'stop') return { op: o.op };
  if ((o?.op === 'offer' || o?.op === 'answer') && typeof o.sdp === 'string' && o.sdp.length > 0 && o.sdp.length <= MAX_CALL_SDP) return { op: o.op, sdp: o.sdp };
  return undefined;
}

/** "4:42", "1:02:05": how long a call ran. */
export function callLength(ms        )         {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const two = (value        ) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/** Audio and turn events of a realtime session for its device (calls.realtimePull). */
                         
                                                                               
                                                                    
                                                     
                                                                                        
                                                     // a provider's own words: for the Audio Port's program, never a screen

                                                                                      

/** Sample rate of realtime audio in both directions (PCM16 LE mono). */
export const REALTIME_RATE = 24_000;
/** One calls.realtimeSend chunk: at most this many base64 characters (≈ 0.5 s of audio). */
export const REALTIME_MAX_CHUNK = 32_768;

                            
                         
                                                                                                                 
                                     
                                                                                                                                                            
                                                                                                             
                                                  
   
                        
                                                                                                          
                
                                                                                                                                         
               
                                                                                                                    
                                                                                        
   
 

                                    
                     
       
                                                                                                                            
                                                                                                                          
                                                                                                                        
                                                                                                                                                                                                                                                                                               
       
                    
                                                                                                                             
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           
                                                                                                                                         
                                                                                                                                                                                                                                       
      
                                                                                                        
                                                                                                                                                                                                                                                                                                               
                                                                                                                  
                                                                          
                                                                                                     
                                                                  
       
                                                                                                                        
                                                                                                                             
                                                                                                      
       
                                                                                                                                                                                            
                                                                                                                                            
                                                                                                                                                                                                                                                                                                  
                                                         
                                                                                                 
                                                                                 
                                                                                                  
                                                                                
                                                                                                          
                                                                                   
                                                                                                                                                            
       
                                                                                                                                                                  
                                                                                                                                    
                                                                                                                                 
                                            
       
                                                                                                                                                    
                                                                                                                                       
                                                                                                                                    
                                                                                                                                     
                                                                                                            
   
 

                                   
                      
                                                                                                                   
                                                                                               
   
 
