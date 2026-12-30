// Local STUN, and TURN only at a company PC that passes on; one UDP gathering pass, no SDP or candidate logging.
package com.teydralab.autark.android.relay.rtc;
import com.teydralab.autark.android.relay.find.Pass;
import java.util.ArrayList;
import java.util.List;
import org.webrtc.Loggable;
import org.webrtc.Logging;
import org.webrtc.PeerConnection;

final class WebRtcConfig {
    /** Where libwebrtc's log lines go: nowhere. */
    static final Loggable SILENT = (message, severity, tag) -> { };
    /** Only lines at this severity or above would reach SILENT – none (LS_NONE is above every real one). */
    static final Logging.Severity LOG_LEVEL = Logging.Severity.LS_NONE;

    private WebRtcConfig() {}

    /** The configuration of one try: the ICE servers are `stun` and the PC of `pass` (or null), nothing else. */
    static PeerConnection.RTCConfiguration of(List<String> stun, Pass pass) {
        List<PeerConnection.IceServer> servers = new ArrayList<>();
        for (String url : stun) if (!url.startsWith("stun:")) throw new IllegalArgumentException("Only STUN.");
        if (!stun.isEmpty()) servers.add(PeerConnection.IceServer.builder(new ArrayList<>(stun)).createIceServer());
        if (pass != null) servers.add(PeerConnection.IceServer.builder(new ArrayList<>(pass.urls)).setUsername(pass.user).setPassword(pass.word).createIceServer());
        PeerConnection.RTCConfiguration config = new PeerConnection.RTCConfiguration(servers);
        config.sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN;
        config.iceTransportsType = PeerConnection.IceTransportsType.ALL;
        config.tcpCandidatePolicy = PeerConnection.TcpCandidatePolicy.DISABLED;
        config.continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_ONCE;
        config.candidateNetworkPolicy = PeerConnection.CandidateNetworkPolicy.ALL;
        config.bundlePolicy = PeerConnection.BundlePolicy.MAXBUNDLE;
        config.rtcpMuxPolicy = PeerConnection.RtcpMuxPolicy.REQUIRE;
        config.keyType = PeerConnection.KeyType.ECDSA;
        config.iceCandidatePoolSize = 0;
        return config;
    }
}
