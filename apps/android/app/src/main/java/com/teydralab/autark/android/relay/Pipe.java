// Owns: what PeerChannel runs over (F29 stage 1, 16.11.2026) – a tunnel through the meeting server (Tunnel) or this
// phone's own socket straight to the PC's peer listener (DirectPipe): text frames for the handshake, binary frames for
// the encrypted channel, close, and the liveness checks a direct socket needs itself.
// Never: decides trust (the pinned handshake in PeerChannel does) or which pipe is used (Route does).
package com.teydralab.autark.android.relay;

public interface Pipe {
    /** What a message may measure while the other end has not proved its key: more than any word of the handshake. */
    int UNPROVED = 4096;

    interface Listener {
        void message(byte[] data, boolean text);
        void closed();
        /** Only a pipe between a person's own devices asks, for a message longer than UNPROVED and before it takes memory for it: true once the other end has proved its key. */
        default boolean takes(long bytes) { return false; }
    }

    void listen(Listener listener);

    boolean isClosed();

    /** True when a shared connection is gone, even before this pipe receives its own close notice.
     *  Wrappers on the page's route must pass this on. */
    default boolean linkDown() { return false; }

    void sendText(String text);

    void sendBinary(byte[] data);

    void close();

    /** Closes and names why (4003: this device is not known here), where the way can carry a number; a tunnel's end says none. */
    default void close(int code) { close(); }

    /** More waits to go out than the other end takes: whoever has much to say through it stops. */
    default boolean full() { return false; }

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
