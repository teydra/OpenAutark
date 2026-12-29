// The text of the session descriptions two windows of a call send each other: what the far side's Opus is asked for, and
// which offer an answer is for. Owns: reading and writing those SDP lines. Never: negotiation (people-audio.ts).

/** The most the far side should send us (bits per second of Opus mono). */
export const AUDIO_MAX_BPS = 40_000;

/** Ask for mono speech with FEC and DTX, except on the second audio line from a tab-capable guest. */
export function tunedOpus(sdp        , takesTab = false)         {
  let audio = 0;
  return sdp.split('\r\nm=').map((part) => {
    if (/^(m=)?audio /.test(part)) audio++;
    return tunedSection(part, takesTab && audio === 2);
  }).join('\r\nm=');
}

function tunedSection(sdp        , tab         )         {
  const pt = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1];
  if (!pt) return sdp;
  const want                         = { minptime: '10', useinbandfec: '1', usedtx: '1', stereo: '0', 'sprop-stereo': '0', maxaveragebitrate: String(AUDIO_MAX_BPS) };
  // Ask for continuous stereo only on the guest's second audio line. Our own agent remains mono.
  if (tab) Object.assign(want, { usedtx: '0', stereo: '1', maxaveragebitrate: '96000' });
  const lines = sdp.split('\r\n');
  const at = lines.findIndex((line) => line.startsWith(`a=fmtp:${pt} `));
  const have = new Map((at >= 0 ? lines[at].slice(`a=fmtp:${pt} `.length).split(';') : []).filter(Boolean).map((part) => part.trim().split('=')                    ));
  for (const [key, value] of Object.entries(want)) have.set(key, value);
  const line = `a=fmtp:${pt} ${[...have].map(([key, value]) => `${key}=${value}`).join(';')}`;
  if (at >= 0) lines[at] = line;
  else lines.splice(lines.findIndex((entry) => entry.startsWith(`a=rtpmap:${pt} `)) + 1, 0, line);
  return lines.join('\r\n');
}

/** The ICE name of a description: what tells one offer from the next. */
export const iceName = (sdp                    )                     => /\r\na=ice-ufrag:(\S+)/.exec(sdp ?? '')?.[1];

/** The offer an answer is for, by its ICE name; an app before 23.12.2026 does not say. The browser skips lines it does not know. */
export const offerOf = (answer        )                     => /\r\na=x-autark-offer:(\S+)/.exec(answer)?.[1];
export const answerTo = (offer        , sdp        )         => `${sdp.replace(/\r\n$/, '')}\r\na=x-autark-offer:${offer}\r\n`;
