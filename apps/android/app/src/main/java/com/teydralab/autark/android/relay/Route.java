// Owns: which pipe a channel to one PC runs over (F29 stage 1, 16.11.2026), like the PC's devices/reach.ts: the PC's
// direct addresses one after another (Einfach-Runde 2, point 6, 30.11.2026 ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Å“ all at once made every loser a "phone
// handshake failed" line on the PC): the address that last carried a channel first, the next one when the one before
// failed or after STAGGER_MS without a socket; the first socket that opens within the window runs the pinned handshake,
// a later one closes as it opens, and addresses not started yet are never dialed. The tunnel through the meeting server
// when none opens in time or the handshake over the direct socket fails (another device on that address, a refusal). One
// pipe per PC at a time: the direct socket replaces the tunnel, it is never added to it. The addresses that last carried
// a channel are remembered in memory only (WON_KEPT of them, for every PC of this phone).
// Never: retries or decides trust (the handshake does).
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;

final class Route {
    interface Opener {
        Pipe open() throws IOException;
        /** What names this way across calls (a direct address); null: not remembered. */
        default String key() { return null; }
    }

    interface Handshake<C> { C run(Pipe pipe) throws IOException; }

    /** How long the direct addresses get before the tunnel is opened (a LAN answers in milliseconds). */
    static final long DIRECT_MS = DirectPipe.CONNECT_MS;
    /** The window of a direct try while the tunnel already carries the page (PhoneConnection.tryDirect): nobody waits on it,
     *  so a busy PC's late upgrade answer still counts (08.12.2026). */
    static final long UPGRADE_MS = DirectPipe.CONNECT_MS + DirectPipe.UPGRADE_ANSWER_MS;
    /** How long one address dials alone before the next one starts too (the PC's devices/reach.ts STAGGER_MS). */
    static final long STAGGER_MS = 250;
    /** Addresses remembered as the last that carried a channel (a phone has a few PCs, each a few addresses). */
    static final int WON_KEPT = 16;

    /** The addresses that last carried a channel, the newest last. */
    private static final LinkedHashSet<String> WON = new LinkedHashSet<>();

    private Route() {}

    /** An opener remembered by `key` (DirectPipe.openers: the address's URL). */
    static Opener keyed(String key, Opener open) {
        return new Opener() {
            @Override public Pipe open() throws IOException { return open.open(); }
            @Override public String key() { return key; }
        };
    }

    /** The channel over the first direct pipe that opens and passes the handshake, else over `tunnel` (null: direct only, then it throws). */
    static <C> C open(List<Opener> direct, long windowMs, Opener tunnel, Handshake<C> handshake) throws IOException {
        String[] wonKey = new String[1];
        Pipe pipe = direct.isEmpty() ? null : first(direct, windowMs, STAGGER_MS, wonKey);
        IOException failure = null;
        if (pipe != null) {
            try {
                C channel = handshake.run(pipe);
                remember(wonKey[0], true);
                return channel;
            } catch (IOException | RuntimeException error) {
                pipe.close();
                remember(wonKey[0], false); // another device answers on that address: it is not tried first again
                failure = error instanceof IOException ? (IOException) error : new IOException(error.getMessage());
            }
        }
        if (tunnel == null) throw failure != null ? failure : new IOException("No direct address of the PC answered.");
        return handshake.run(tunnel.open());
    }

    /** The first of `opens` that opens within `windowMs`, dialed one after another every STAGGER_MS, or null. */
    static Pipe first(List<Opener> opens, long windowMs) {
        return first(opens, windowMs, STAGGER_MS, new String[1]);
    }

    /** `opens` with the ones that last carried a channel first (the newest first), the others in the PC's order. */
    static List<Opener> ordered(List<Opener> opens) {
        List<Opener> out = new ArrayList<>(opens.size());
        List<String> won;
        synchronized (WON) { won = new ArrayList<>(WON); }
        for (int i = won.size() - 1; i >= 0; i--) {
            for (Opener open : opens) if (won.get(i).equals(open.key()) && !out.contains(open)) out.add(open);
        }
        for (Opener open : opens) if (!out.contains(open)) out.add(open);
        return out;
    }

    /** Forgets every remembered address (tests). */
    static void forget() { synchronized (WON) { WON.clear(); } }

    private static void remember(String key, boolean won) {
        if (key == null) return;
        synchronized (WON) {
            WON.remove(key);
            if (!won) return;
            WON.add(key);
            while (WON.size() > WON_KEPT) WON.remove(WON.iterator().next());
        }
    }

    /**
     * The first of `opens` (in `ordered` order) that opens within `windowMs`, or null: one starts, the next when every
     * started one failed or `staggerMs` passed; each dials on a thread of its own, and a later one closes as it opens.
     * `wonKey[0]`: the key of the one that opened.
     */
    static Pipe first(List<Opener> opens, long windowMs, long staggerMs, String[] wonKey) {
        List<Opener> order = ordered(opens);
        Object lock = new Object();
        Pipe[] won = new Pipe[1];
        boolean[] over = new boolean[1];
        int[] failed = new int[1];
        long deadline = System.currentTimeMillis() + windowMs;
        synchronized (lock) {
            int started = 0;
            long nextAt = 0;
            try {
                while (won[0] == null && failed[0] < order.size()) {
                    long now = System.currentTimeMillis();
                    if (now >= deadline) break;
                    if (started < order.size() && (failed[0] == started || now >= nextAt)) {
                        dial(order.get(started++), lock, won, over, failed, wonKey);
                        nextAt = now + staggerMs;
                        continue;
                    }
                    long until = started < order.size() ? Math.min(deadline, nextAt) : deadline;
                    lock.wait(Math.max(1, until - now));
                }
            } catch (InterruptedException error) { Thread.currentThread().interrupt(); }
            over[0] = true;
            return won[0];
        }
    }

    private static void dial(Opener open, Object lock, Pipe[] won, boolean[] over, int[] failed, String[] wonKey) {
        Thread dial = new Thread(() -> {
            Pipe pipe = null;
            try { pipe = open.open(); } catch (IOException | RuntimeException ignored) { /* this address did not answer */ }
            synchronized (lock) {
                if (pipe != null && won[0] == null && !over[0]) { won[0] = pipe; wonKey[0] = open.key(); pipe = null; }
                else if (pipe == null) failed[0]++;
                lock.notifyAll();
            }
            if (pipe != null) pipe.close(); // a later one, or the window ended
        }, "autark-direct-dial");
        dial.setDaemon(true);
        dial.start();
    }
}
