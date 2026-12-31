// The website's actual guest modules: let the browser assign the numbers and negotiate a peer without RED.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { guestModule } from '../../../website/src/guest-assets.mjs';
import { channel, guestBrowser } from './lib/guest-rig.mjs';

test('prefer RED on the microphone only; a guest without it can still answer with Opus', { skip: !channel }, async () => {
  const browser = await guestBrowser();
  try {
    const page = await browser.newPage();
    const modules = await Promise.all(['people-media', 'people-sdp'].map(async name => {
      const file = 'ui/chat/call/' + name;
      return guestModule(await readFile(new URL('../../src/' + file + '.ts', import.meta.url), 'utf8'), file);
    }));
    const result = await page.evaluate(async ([media, sdp]) => {
      const load = code => import('data:text/javascript,' + encodeURIComponent(code));
      const { PeerSlots } = await load(media), { tunedOpus } = await load(sdp);
      const a = new RTCPeerConnection(), b = new RTCPeerConnection();
      a.addTransceiver('audio', { direction: 'sendrecv' });
      new PeerSlots(a).make();
      await a.setLocalDescription(await a.createOffer());
      const offer = tunedOpus(a.localDescription.sdp, true);
      await b.setRemoteDescription({ type: 'offer', sdp: offer });
      const codecs = RTCRtpReceiver.getCapabilities('audio').codecs;
      b.getTransceivers()[0].setCodecPreferences(codecs.filter(c => c.mimeType !== 'audio/red'));
      await b.setLocalDescription(await b.createAnswer());
      const answer = tunedOpus(b.localDescription.sdp, true);
      await a.setRemoteDescription({ type: 'answer', sdp: answer });
      a.close(); b.close();
      return { offer, answer, red: codecs.some(c => c.mimeType === 'audio/red') };
    }, modules);
    const audio = sdp => sdp.split('\r\nm=').filter(m => m.startsWith('audio '));
    const first = m => m.split('\r\n')[0].split(' ')[3];
    const [mic, tab] = audio(result.offer), [reply] = audio(result.answer);
    if (result.red) assert.ok(mic.includes('a=rtpmap:' + first(mic) + ' red/48000'));
    assert.ok(tab.includes('a=rtpmap:' + first(tab) + ' opus/48000'));
    assert.ok(reply.includes('a=rtpmap:' + first(reply) + ' opus/48000'));
    assert.doesNotMatch(reply, / red\/48000/);
    assert.match(reply, /useinbandfec=1/);
  } finally { await browser.close(); }
});
