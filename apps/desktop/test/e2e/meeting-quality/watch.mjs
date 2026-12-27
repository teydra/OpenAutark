// What a measured page really shows, and what its connections say about it. Runs inside the page, before its own code, and
// knows nothing of the product: it looks at every <video> and every RTCPeerConnection (window.testPeers, kept by
// watchPeers in ../lib/guest-rig.mjs). camera.py draws the bar code that is read here.

/**
 * For page.addInitScript(watch, person): fills window.meeting while window.meeting.on is true; until then `before` keeps what the
 * connections say, so that what the first seconds left behind can be told from the line. `shown` has one row for every
 * time the browser announced a new picture; FIELDS_OF_SHOWN in score.py names them. The announcement and the picture that can be
 * read at that moment are not always the same one (a newer one may be there already), so both carry their own time stamp.
 * `tiles` has one row for every change of a <video>'s size on the page, 0 where nobody sees it: in `shown` alone, a picture that
 * froze and one that left the page look the same.
 */
export const watch = (person) => {
  if (window.meeting) return;
  const self = person.charCodeAt(0) - 97;
  const FIELDS = 24;
  const WIDE = 10; // pixels a field takes in the small copy that is read
  const SNAP_MS = 2_000;
  const meeting = window.meeting = { on: false, shown: [], tiles: [], before: [], stats: [], errors: [], videos: 0 };
  const small = document.createElement('canvas');
  small.width = FIELDS * WIDE;
  small.height = 6;
  const ink = small.getContext('2d', { willReadFrequently: true });

  /** Whose camera and which picture, or null. */
  const read = (picture) => {
    ink.drawImage(picture, 0, picture.displayHeight * 6 / 720, picture.displayWidth, picture.displayHeight * 28 / 720, 0, 0, small.width, small.height);
    const { data } = ink.getImageData(0, 0, small.width, small.height);
    const light = Array.from({ length: FIELDS }, (_, field) => {
      let sum = 0;
      for (let y = 1; y < 5; y += 1) for (let x = 3; x < 7; x += 1) sum += data[4 * (y * small.width + field * WIDE + x) + 1];
      return sum / 16;
    });
    if (light[0] - light[1] < 60 || light[23] - light[22] < 60) return null;
    const middle = (light[0] + light[1]) / 2;
    const bits = light.map((value) => (value > middle ? 1 : 0));
    let sum = 0;
    for (let at = 2; at < 21; at += 1) sum += bits[at];
    if ((sum & 1) !== bits[21]) return null;
    let number = 0;
    let last = 0;
    for (let at = 5; at < 21; at += 1) { last ^= bits[at]; number = number * 2 + last; }
    return { who: bits[2] * 4 + bits[3] * 2 + bits[4], number };
  };

  const base64 = async (blob) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.readAsDataURL(blob);
  });
  const follow = (video, index) => {
    let snapped = 0;
    const look = (now, meta) => {
      video.requestVideoFrameCallback(look);
      if (!meeting.on || !video.videoWidth || !video.checkVisibility()) return; // a hidden one cannot be read
      let picture;
      try {
        picture = new VideoFrame(video);
        const seen = read(picture);
        // presentationTime is when the picture was handed to the screen; expectedDisplayTime is only a forecast, up to 70 ms off
        const at = performance.timeOrigin + meta.presentationTime;
        meeting.shown.push([index, seen ? seen.who : -1, seen ? seen.number : -1, Math.round(at * 10) / 10, video.videoWidth, video.videoHeight, video.clientWidth, video.clientHeight,
          Math.round(meta.mediaTime * 1e6), picture.timestamp, meta.presentedFrames]);
        if (!seen || seen.who === self || now - snapped < SNAP_MS) return;
        snapped = now;
        const whole = new OffscreenCanvas(picture.displayWidth, picture.displayHeight);
        whole.getContext('2d').drawImage(picture, 0, 0);
        void whole.convertToBlob({ type: 'image/png' }).then(base64).then((png) => window.keepPicture({ who: seen.who, number: seen.number, png })).catch((error) => meeting.errors.push(String(error)));
      } catch (error) {
        if (meeting.errors.length < 20) meeting.errors.push(String(error));
      } finally {
        picture?.close();
      }
    };
    video.requestVideoFrameCallback(look);
  };
  const known = new WeakSet();
  const tiles = [];
  setInterval(() => {
    for (const video of document.getElementsByTagName('video')) {
      if (known.has(video)) continue;
      known.add(video);
      tiles.push({ video: new WeakRef(video), wide: 0, high: 0 }); // weak: what the page throws away has to go as it would without us
      follow(video, meeting.videos++);
    }
    for (const [index, tile] of tiles.entries()) {
      const video = tile.video.deref();
      const seen = video?.isConnected && video.srcObject && video.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      const [wide, high] = seen ? [video.clientWidth, video.clientHeight] : [0, 0];
      if (wide === tile.wide && high === tile.high) continue;
      Object.assign(tile, { wide, high });
      meeting.tiles.push([index, Date.now(), wide, high]);
    }
  }, 100);

  const FIELDS_KEPT = ['kind', 'mid', 'ssrc', 'rid', 'codecId', 'packetsSent', 'packetsReceived', 'packetsLost', 'bytesSent', 'bytesReceived', 'retransmittedPacketsSent', 'frameWidth', 'frameHeight',
    'framesPerSecond', 'framesEncoded', 'framesDecoded', 'framesDropped', 'freezeCount', 'totalFreezesDuration', 'qualityLimitationReason', 'qualityLimitationDurations', 'targetBitrate',
    'totalEncodeTime', 'totalDecodeTime', 'encoderImplementation', 'decoderImplementation', 'qpSum', 'keyFramesEncoded', 'nackCount', 'pliCount', 'fecPacketsReceived', 'fecPacketsDiscarded',
    'jitter', 'jitterBufferDelay', 'jitterBufferTargetDelay', 'jitterBufferEmittedCount', 'totalSamplesReceived', 'concealedSamples', 'silentConcealedSamples', 'concealmentEvents',
    'insertedSamplesForDeceleration', 'removedSamplesForAcceleration', 'roundTripTime', 'fractionLost', 'active', 'scalabilityMode'];
  setInterval(async () => {
    const at = Date.now();
    const rows = meeting.on ? meeting.stats : meeting.before;
    rows.push({ at, type: 'tick' }); // also while nothing is connected
    for (const [index, peer] of (window.testPeers ?? []).entries()) {
      if (peer.connectionState !== 'connected') continue;
      try {
        const report = await peer.getStats();
        for (const one of report.values()) {
          if (one.type === 'candidate-pair' && one.nominated && one.state === 'succeeded') {
            const [local, remote] = [report.get(one.localCandidateId), report.get(one.remoteCandidateId)];
            rows.push({ at, peer: index, type: 'pair', rtt: one.currentRoundTripTime, out: one.availableOutgoingBitrate, sent: one.bytesSent, got: one.bytesReceived, way: `${local?.candidateType}-${remote?.candidateType} ${local?.protocol}` });
          }
          if (!['inbound-rtp', 'outbound-rtp', 'remote-inbound-rtp'].includes(one.type)) continue;
          const kept = { at, peer: index, type: one.type, codec: report.get(one.codecId)?.mimeType, fmtp: report.get(one.codecId)?.sdpFmtpLine };
          for (const field of FIELDS_KEPT) if (one[field] !== undefined && field !== 'codecId') kept[field] = one[field];
          rows.push(kept);
        }
      } catch (error) {
        if (meeting.errors.length < 20) meeting.errors.push(String(error));
      }
    }
  }, 1_000);
};

/** Which codecs this browser offers, and how long its offers get: page.evaluate(offers). */
export const offers = async () => {
  const name = (codec) => codec.mimeType + (codec.sdpFmtpLine ? ' ' + codec.sdpFmtpLine : '');
  const all = RTCRtpSender.getCapabilities('video').codecs;
  const plain = (kinds) => all.filter((codec) => kinds.some((kind) => codec.mimeType.toLowerCase() === 'video/' + kind));
  const length = async (codecs) => {
    const peer = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
    for (const kind of ['audio', 'audio', 'video', 'video']) {
      const slot = peer.addTransceiver(kind, { direction: 'sendrecv' });
      if (kind === 'video' && codecs) slot.setCodecPreferences(codecs);
    }
    await peer.setLocalDescription();
    if (peer.iceGatheringState !== 'complete') await Promise.race([new Promise((resolve) => { peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve(); }; }), new Promise((resolve) => setTimeout(resolve, 4_000))]);
    const { sdp } = peer.localDescription;
    peer.close();
    return { characters: sdp.length, candidates: sdp.split('a=candidate').length - 1, red: /a=rtpmap:\d+ red\/48000/.test(sdp) };
  };
  return {
    browser: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0],
    audio: RTCRtpSender.getCapabilities('audio').codecs.map(name),
    video: all.map(name),
    offer: {
      'VP8': await length(plain(['vp8', 'rtx'])),
      'VP8, VP9': await length(plain(['vp8', 'vp9', 'rtx'])),
      'VP8, VP9, AV1': await length(plain(['vp8', 'vp9', 'av1', 'rtx'])),
      'all': await length(null),
    },
  };
};
