// Threema's libwebrtc, loaded only when a direct connection needs ICE. One ordered
// data channel, no media, TURN only at a company PC that passes on. Never block a native callback on a caller or log SDP.
package com.teydralab.autark.android.relay.rtc;

import com.teydralab.autark.android.relay.RtcEngine;
import com.teydralab.autark.android.relay.RtcPipe;
import com.teydralab.autark.android.relay.find.Pass;
import android.content.Context;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.webrtc.DataChannel;
import org.webrtc.IceCandidate;
import org.webrtc.MediaConstraints;
import org.webrtc.MediaStream;
import org.webrtc.PeerConnection;
import org.webrtc.PeerConnectionFactory;
import org.webrtc.RtpReceiver;
import org.webrtc.SdpObserver;
import org.webrtc.SessionDescription;

public final class WebRtc implements RtcEngine {
    private static final long STEP_MS = 5_000;
    /** Closing and freeing, one after another, never on libwebrtc's own threads. */
    private static final ScheduledExecutorService FREE = Executors.newSingleThreadScheduledExecutor(task -> {
        Thread thread = new Thread(task, "autark-webrtc-free");
        thread.setDaemon(true);
        return thread;
    });
    private static PeerConnectionFactory factory;
    private static boolean missing;

    private final Context context;

    public WebRtc(Context context) { this.context = context.getApplicationContext(); }

    /** The one factory of this process, made on the first try. */
    private static synchronized PeerConnectionFactory factory(Context context) throws IOException {
        if (factory != null) return factory;
        if (missing) throw new IOException("WebRTC is not available on this phone.");
        try {
            PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context)
                    .setInjectableLogger(WebRtcConfig.SILENT, WebRtcConfig.LOG_LEVEL)
                    .createInitializationOptions());
            factory = PeerConnectionFactory.builder().setOptions(new PeerConnectionFactory.Options()).createPeerConnectionFactory();
            return factory;
        } catch (RuntimeException | LinkageError error) { // no native library for this ABI, or it would not load
            missing = true;
            throw new IOException("WebRTC is not available on this phone.");
        }
    }

    @Override public Peer start(String offer, List<String> stun, Events events) throws IOException { return start(offer, stun, null, events); }

    @Override public Peer start(String offer, List<String> stun, Pass pass, Events events) throws IOException {
        PeerConnectionFactory made = factory(context);
        Watch watch = new Watch(events);
        PeerConnection pc = made.createPeerConnection(WebRtcConfig.of(stun, pass), watch);
        if (pc == null) throw new IOException("WebRTC refused the configuration.");
        Session peer = new Session(pc, watch);
        try {
            SessionDescription local;
            if (offer == null) {
                DataChannel.Init options = new DataChannel.Init();
                options.ordered = true;
                DataChannel dc = pc.createDataChannel("autark", options);
                if (dc == null) throw new IOException("No data channel.");
                watch.onDataChannel(dc);
                local = step(done -> pc.createOffer(done, new MediaConstraints()));
            } else {
                step(done -> pc.setRemoteDescription(done, new SessionDescription(SessionDescription.Type.OFFER, offer)));
                local = step(done -> pc.createAnswer(done, new MediaConstraints()));
            }
            step(done -> pc.setLocalDescription(done, local));
            // No trickle. If a STUN server or the PC that passes on is silent, use the candidates gathered so far.
            try { watch.gathered.await(pass == null ? 3 : 4, TimeUnit.SECONDS); }
            catch (InterruptedException stopped) { Thread.currentThread().interrupt(); throw new IOException("Interrupted."); }
            SessionDescription gathered = pc.getLocalDescription();
            if (gathered == null) throw new IOException("No local description.");
            peer.sdp = gathered.description;
            return peer;
        } catch (IOException | RuntimeException error) {
            peer.close();
            throw new IOException("WebRTC could not start.");
        }
    }

    private interface Call { void run(SdpObserver done); }

    /** One SDP step of libwebrtc, waited for (on the connection worker, never libwebrtc's own). */
    private static SessionDescription step(Call call) throws IOException {
        CountDownLatch over = new CountDownLatch(1);
        AtomicReference<SessionDescription> made = new AtomicReference<>();
        AtomicReference<String> failure = new AtomicReference<>();
        call.run(new SdpObserver() {
            @Override public void onCreateSuccess(SessionDescription description) { made.set(description); over.countDown(); }
            @Override public void onSetSuccess() { over.countDown(); }
            @Override public void onCreateFailure(String error) { failure.set("create"); over.countDown(); }
            @Override public void onSetFailure(String error) { failure.set("set"); over.countDown(); }
        });
        try { if (!over.await(STEP_MS, TimeUnit.MILLISECONDS)) throw new IOException("WebRTC did not answer in time."); }
        catch (InterruptedException error) { Thread.currentThread().interrupt(); throw new IOException("Interrupted."); }
        if (failure.get() != null) throw new IOException("WebRTC could not " + failure.get() + " a description."); // its text may name an address
        return made.get();
    }

    /** One peer connection owns exactly one data channel. */
    private static final class Session implements Peer {
        final PeerConnection pc;
        final Watch watch;
        volatile String sdp;
        /** Held around every use of the data channel and its freeing: a send never meets freed native memory. */
        final Object lock = new Object();
        private boolean freed;

        Session(PeerConnection pc, Watch watch) { this.pc = pc; this.watch = watch; watch.owner = this; }

        @Override public void accept(String answer) throws IOException {
            synchronized (lock) {
                if (freed) throw new IOException("WebRTC already closed.");
                step(done -> pc.setRemoteDescription(done, new SessionDescription(SessionDescription.Type.ANSWER, answer)));
            }
        }

        @Override public String sdp() { return sdp; }

        @Override public void close() {
            FREE.execute(() -> {
                synchronized (lock) {
                    if (freed) return;
                    freed = true; // from here no send reaches the data channel
                }
                // Let ordered SCTP flush the last word. Never sleep on the signalling
                // thread or hold up freeing unrelated connections.
                DataChannel channel = watch.channel;
                try {
                    if (channel != null && channel.state() == DataChannel.State.OPEN) {
                        channel.close();
                        FREE.schedule(this::dispose, 2, TimeUnit.SECONDS);
                        return;
                    }
                } catch (RuntimeException ignored) { /* closed while ending */ }
                dispose();
            });
        }

        private void dispose() {
            try { pc.close(); } catch (RuntimeException ignored) { /* already closed */ }
            synchronized (lock) {
                DataChannel channel = watch.channel;
                try {
                    if (channel != null) { channel.unregisterObserver(); channel.dispose(); }
                    pc.dispose();
                } catch (RuntimeException ignored) { /* already gone */ }
            }
        }
    }

    /** libwebrtc's callbacks (its signaling thread) as RtcEngine events. */
    private static final class Watch implements PeerConnection.Observer {
        final Events events;
        volatile Session owner;
        volatile DataChannel channel;
        private boolean opened;
        final CountDownLatch gathered = new CountDownLatch(1);

        Watch(Events events) { this.events = events; }

        @Override public void onIceCandidate(IceCandidate candidate) { }

        @Override public void onIceGatheringChange(PeerConnection.IceGatheringState state) {
            if (state == PeerConnection.IceGatheringState.COMPLETE) gathered.countDown();
        }

        @Override public void onIceConnectionChange(PeerConnection.IceConnectionState state) {
            if (state == PeerConnection.IceConnectionState.FAILED || state == PeerConnection.IceConnectionState.CLOSED)
                events.closed();
        }

        @Override public void onDataChannel(DataChannel opened) {
            if (channel != null) { FREE.execute(() -> { opened.close(); opened.dispose(); }); return; } // one data channel per try
            channel = opened;
            opened.registerObserver(new DataChannel.Observer() {
                @Override public void onBufferedAmountChange(long previous) { }
                @Override public void onStateChange() { state(opened); }
                @Override public void onMessage(DataChannel.Buffer buffer) {
                    if (buffer.data.remaining() > 16385) { events.closed(); return; }
                    byte[] data = new byte[buffer.data.remaining()];
                    buffer.data.get(data);
                    events.message(data, !buffer.binary);
                }
            });
            state(opened); // it may be open already
        }

        private void state(DataChannel dc) {
            DataChannel.State now = dc.state();
            if (now == DataChannel.State.OPEN) {
                synchronized (this) { if (opened) return; opened = true; }
                events.open(dc.label(), wire(dc));
            } else if (now == DataChannel.State.CLOSED) events.closed();
        }

        private RtcPipe.Wire wire(DataChannel dc) {
            return new RtcPipe.Wire() {
                @Override public boolean send(byte[] data, boolean text) {
                    Session peer = owner;
                    if (peer == null) return false;
                    synchronized (peer.lock) {
                        if (peer.freed) return false;
                        try { return dc.send(new DataChannel.Buffer(ByteBuffer.wrap(data), !text)); }
                        catch (RuntimeException gone) { return false; }
                    }
                }
                @Override public long buffered() {
                    Session peer = owner;
                    if (peer == null) return 0;
                    synchronized (peer.lock) {
                        if (peer.freed) return 0;
                        try { return dc.bufferedAmount(); } catch (RuntimeException gone) { return 0; }
                    }
                }
                @Override public void close() {
                    Session peer = owner;
                    if (peer != null) peer.close(); // the data channel ends with its peer connection
                }
            };
        }

        @Override public void onSignalingChange(PeerConnection.SignalingState state) { }
        @Override public void onIceConnectionReceivingChange(boolean receiving) { }
        @Override public void onIceCandidatesRemoved(IceCandidate[] candidates) { }
        @Override public void onAddStream(MediaStream stream) { }
        @Override public void onRemoveStream(MediaStream stream) { }
        @Override public void onRenegotiationNeeded() { }
        @Override public void onAddTrack(RtpReceiver receiver, MediaStream[] streams) { }
    }
}
