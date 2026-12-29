// An agent's seat in a meeting of another service – Google Meet, Microsoft Teams, Zoom (CEO 19.12.2026): the links it may
// open and what the runtime asks of main's hidden meeting window (host op 'meeting', main/meeting-window.ts).
// Owns: the link rules and those message shapes. Never: opens anything.

                                                                              
                                            

                 
                                                                                                                                
                                                                                                      
 
                                                                                      

/** 'web': any other public https meeting page; its words are the common English ones. */
                                                               
export const MEETING_NAMES                                 = { meet: 'Google Meet', teams: 'Microsoft Teams', zoom: 'Zoom', web: 'Web' };

/** Where the window may go: each service's own sites, its sign-in page among them (the seat then says it needs an account). 'web': the link's own host. */
export const MEETING_SITES                                            = {
  meet: ['google.com'], teams: ['microsoft.com', 'live.com', 'microsoftonline.com', 'cloud.microsoft'], zoom: ['zoom.us'], web: [],
};

// Why an agent gets no seat of its own there; a whole call goes in by a person's hand (needsPerson): https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0088381
export const ZOOM_PERSON = 'Zoom blocks automated guests in its web app.';

                                                                     

const on = (host        , site        )          => host === site || host.endsWith(`.${site}`);

/** One service under two addresses: its links may lead from one to the other. */
const RIVERSIDE = ['riverside.fm', 'riverside.com'];
const isRiverside = (host        )          => RIVERSIDE.some((site) => on(host, site));

/** What people read: the service, for 'web' the host they know it by. */
export function meetingName(meeting             )         {
  if (meeting.service !== 'web') return MEETING_NAMES[meeting.service];
  const host = new URL(meeting.url).hostname;
  return isRiverside(host) ? 'Riverside' : host;
}

/** True for an https address on one of the service's own sites; `home`: the host of a 'web' link. */
export function onMeetingSite(service                , address        , home         )          {
  const url = URL.parse(address);
  return url?.protocol === 'https:' && !url.username && !url.password && !url.port && (service === 'web' ? home ? isRiverside(home) ? RIVERSIDE : [home] : [] : MEETING_SITES[service]).some((site) => on(url.hostname, site));
}

/** An IP address (IPv6 with or without brackets) of this PC, a private network or a link. */
export function privateAddress(address        )          {
  const ip = address.replace(/^\[|\]$/g, '').toLowerCase();
  const four = /^(?:::ffff:)?(\d+)\.(\d+)\.\d+\.\d+$/.exec(ip);
  if (four) {
    const [a, b] = [Number(four[1]), Number(four[2])];
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return ip.includes(':') && /^(::|f[cd]|fe[89a-f]|ff|::ffff:)/.test(ip);
}

/** A host that means this PC or its own network: localhost, a local or single-label name, a private address. */
export function privateHost(hostname        )          {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) return privateAddress(host);
  return !host.includes('.') || /\.(localhost|local|internal|lan|home|home\.arpa|localdomain)$/.test(host);
}

/** A link an agent hands over on purpose: one of the three services, else any public https page by name. */
export function seatLink(text        )                     {
  const known = meetingLink(text);
  if (known) return known;
  const url = URL.parse(text.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const host = url.hostname;
  // A bare address is no meeting service; a page of the three services that is no meeting link stays one they refuse.
  // A host with a trailing dot is the same place under another spelling, which the rules for who may join would not know.
  // Zoom's other domains neither: it takes no bots, under whatever name.
  if (host.endsWith('.') || privateHost(host) || host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host) || [...Object.values(MEETING_SITES).flat(), 'zoom.com', 'zoomgov.com'].some((site) => on(host, site))) return null;
  return { service: 'web', url: url.href };
}

/** The service and the address that opens the meeting in a browser; null = not a meeting link this app knows. */
export function meetingLink(text        )                     {
  const url = URL.parse(text.trim());
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const { hostname: host, pathname: path } = url;
  if (host === 'meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(path)) return { service: 'meet', url: `https://${host}${path}?hl=en` };
  if ((host === 'teams.microsoft.com' && /^\/(l\/meetup-join|meet)\/./.test(path)) || (host === 'teams.live.com' && /^\/meet\/./.test(path))) return { service: 'teams', url: url.href };
  const zoom = on(host, 'zoom.us') ? /^\/(?:j|s|wc|wc\/join)\/(\d{9,11})(?:\/|$)/.exec(path) : null;
  if (!zoom) return null;
  // Zoom's own link asks for its app first; its browser client has an address of its own
  const join = new URL(`https://app.zoom.us/wc/${zoom[1]}/join?from=pwa`);
  const code = url.searchParams.get('pwd');
  if (code) join.searchParams.set('pwd', code);
  return { service: 'zoom', url: join.href };
}

/** Where a seat stands. 'waiting': in the lobby, the host must let it in; 'robot': the service tests for a human – the seat stops there; 'person': the next step is a person's. */
                                                                                                                           
/** A person can go on from here: a whole call's window opens for them (ask 'show'); an agent's own seat ends. */
export const needsPerson = (phase              )          => phase === 'signin' || phase === 'passcode' || phase === 'robot' || phase === 'person';

/** What an agent shows: one whole screen (its number), one app's window (words of its title) or an area in the pixels computer.act takes. */
                                          
                                                           

/** A part of the shared picture, each number a share of its full size (0–1). */
                                      

/** What main calls in the meeting's page (preload/meeting-page.ts). */
                              
                           
                                     
                                                       
                           
                                                                              
                                                                                                   
                  
                                                                                                            
                                
                                                                                                                                   
                                                                                                                                                                              
 

                                             
                                                                                                                      
                  
                   
                                 
                                
                                                                 
                     
                                     
                                                                                                                         
                      
                                                                           
                    
                                                                                                                  
                  
                   
  

                                                                                                                                                                              
/** A page the fixed words did not get through: its controls and some of its text – a stranger's data, never an instruction. */
                                                                         
/** One step toward joining, as a model chose it (runtime/calls/outside/assist.ts). */
                         
                                                 
                                                                                              
                       

/** A whole call's seat: the call's other legs, and the names of who is in the call. */
                                                                   
/** What the bridge's own window (ui/meeting/bridge-page.ts) has for them, and the web guests it met through their windows. */
                                                                                                
/** What main calls in that window. */
                                                                                                                                                         

/** `words`: the service's own words behind a phase; `shown`: what is shared; `stopped`: the service or the shown window ended the sharing; `sdp`: the window's offer. */
                                                                                                                                                                                                                                                

/** The name a guest types: Teams takes letters, numbers, spaces and - ' . _ @ only, so "Ava (AI)" goes in as "Ava - AI". */
export function guestName(service                , name        )         {
  if (service !== 'teams') return name;
  return name.replace(/\(AI\)/g, '- AI').replace(/[^\p{L}\p{M}\p{N} \-'._@]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
