// The video line in a leg's offer (22.12.2026, ui/chat/call/voice-sight.ts): a window cannot know which engine takes its call, so
// it offers the line always, and a route that is not to have it gets the offer as it was before there was one. The leg still
// needs an answer to every line it offered: it reads there that this one was refused.
// Owns: taking the line out of an offer and answering it, reading whether one carries video, and the word that its picture is another one now. Never: which route gets it (live-webrtc.ts).

/** An SDP's lines: what stands before the first m=, then one part per medium. */
const partsOf = (sdp: string): string[] => sdp.split(/(?=^m=)/m);

const videoOf = (sdp: string): string | undefined => partsOf(sdp).find((part) => part.startsWith('m=video ') && !part.startsWith('m=video 0 '));

/** The leg can send video on this offer. */
export const offersVideo = (offer: string): boolean => { const video = videoOf(offer); return !!video && !/^a=(recvonly|inactive)\s*$/m.test(video); };

/** The provider takes the video of the leg it answers. */
export const takesVideo = (answer: string): boolean => /^a=(recvonly|sendrecv)\s*$/m.test(videoOf(answer) ?? '');

/** The offer without its video line, and the answer to it as the leg needs it; undefined: it offers none. */
export function withoutVideo(offer: string): { offer: string; answer(sdp: string): string } | undefined {
  const [head = '', ...media] = partsOf(offer);
  const at = media.findIndex((part) => part.startsWith('m=video '));
  if (at < 0) return undefined;
  const mid = /^a=mid:(\S+)/m.exec(media[at])?.[1];
  const protocol = media[at].split(' ', 3)[2] ?? 'UDP/TLS/RTP/SAVPF';
  const bundle = (line: string) => line.trimEnd().split(' ').filter((one, index) => index === 0 || one !== mid).join(' ');
  return {
    offer: [head.replace(/^a=group:BUNDLE.*$/m, bundle), ...media.filter((_, index) => index !== at)].join(''),
    answer: (sdp) => {
      const [first = '', ...answered] = partsOf(sdp.endsWith('\n') ? sdp : `${sdp}\r\n`);
      answered.splice(at, 0, [`m=video 0 ${protocol} 0`, 'c=IN IP4 0.0.0.0', 'a=inactive', ...(mid ? [`a=mid:${mid}`] : []), ''].join('\r\n'));
      return [first, ...answered].join('');
    },
  };
}

/**
 * The person turned the page while asking (`heard`: their words so far). The voice needs about a second to take in a picture, and
 * when it changed in the last half second of a question the answer was about the one before (measured 29.12.2026). An instruction
 * reaches it sooner. Nobody asks: no word, it sees the new picture in time.
 */
export const otherPicture = (heard: string): Record<string, unknown>[] => (/[\p{L}\p{N}]/u.test(heard)
  ? [{ type: 'session.instructions.append', delegation_id: null, content: 'The shared picture has just changed. Answer from the newest frame only; what you saw before is no longer on the screen. Do not mention this note.' }] : []);
