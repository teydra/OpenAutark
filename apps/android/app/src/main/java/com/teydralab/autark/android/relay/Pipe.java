// Owns: what PeerChannel runs over (F29 stage 1, 16.11.2026) – a tunnel through the meeting server (Tunnel) or this
// phone's own socket straight to the PC's peer listener (DirectPipe): text frames for the handshake, binary frames for
// the encrypted channel, close, and the liveness checks a direct socket needs itself.
// Never: decides trust (the pinned handshake in PeerChannel does) or which pipe is used (Route does).
package com.teydralab.autark.android.relay;

public interface Pipe {
    interface Listener {
        void message(byte[] data, boolean text);
        void closed();
    }

    void listen(Listener listener);

    boolean isClosed();

    void sendText(String text);

    void sendBinary(byte[] data);

    void close();

    /** True for a socket straight to the PC, false for a tunnel through the meeting server. */
    default boolean direct() { return false; }

    /** True for the small tunnel the meeting server still gives once its daily total is spent or its tunnels are switched off: enough to agree on a direct way, not for a page. */
    default boolean small() { return false; }

    /** Once closed: why, as one of Ended's kinds. */
    default String why() { return Ended.HERE; }

    /** Pings now and ends the pipe when nothing answers for as long as Probe allows (a tunnel's server link is probed itself). */
    default void probe() {}

    /** The answer to that ping is late (Probe.LATE_MS): it may still come, and what takes the pipe's place may be opened meanwhile. */
    default boolean late() { return false; }

    /** Ends a pipe silent for longer than its other end's pings allow (a tunnel's server link has its own watchdog). */
    default void checkAlive() {}
}
