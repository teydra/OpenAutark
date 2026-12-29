// Owns: pairing in the home network, also without internet (29.12.2026), as the PC's shared/link/typed/home.ts: every open socket
// between two devices here (ws://<ip>:<port>/pair) stands beside the relays as one more of them. One text frame is the sealed content
// of one event, with the same roots, messages and words; there is no topic and no signature, and the clocks of the two are not
// compared. Also a limit for each socket: how many frames, how long it stands. On Due's thread, but for the sockets themselves.
// What is sent goes to the sockets a root was heard from; until then to all of them, as a relay would pass it on.
// Never: finding or dialing a device, how many sockets there are (Pairing).
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Pipe;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

final class Home implements Paths.Ground {
    /** The longest frame; the listener of the socket takes no longer one either. */
    static final int MAX_FRAME = Roots.CHARS[Roots.CHARS.length - 1];
    /** No socket stands longer than the request it is for. */
    private static final long STANDS_FOR = Rules.REQUEST_FOR + 60_000;
    private static final long MINUTE = 60_000;
    /** Frames a socket may send in a minute; a long word is 20. As many may wait to go out. */
    private static final int PER_MINUTE = 300;
    /** Frames of one socket that wait to be looked at, and how long it is kept waiting for that. */
    private static final int WAITING = 8, WAIT_S = 15;

    private final Due due;
    /** The number of this run: a frame with it is our own. */
    private final String run = Words.doc();
    private final Set<Wire> wires = new LinkedHashSet<>();
    private final Set<Stand> stands = new LinkedHashSet<>();

    Home(Due due) { this.due = due; }

    /** A socket that was dialed or came in. `gone` runs once when it is closed, on any thread. */
    Wire join(Pipe pipe, Runnable gone) {
        Wire wire = new Wire(pipe, gone);
        wires.add(wire);
        wire.until = due.after(STANDS_FOR, wire::end);
        pipe.listen(wire);
        if (pipe.isClosed()) wire.closed(); // before anybody listened
        // Whoever asks need not wait for the next time: the socket may stand seconds after the first `ask`.
        for (Stand one : stands) if (one.asked != null && due.time.elapsed() - one.askedAt < Rules.ASK_EVERY) wire.say(one.sealed(one.asked));
        return wire;
    }

    @Override public Paths.Way open(Roots.Meeting at, boolean known, Collection<String> takes, Consumer<Map<String, Object>> heard) {
        Stand stand = new Stand(Roots.derive(at.root, "seal"), takes, heard);
        stands.add(stand);
        return stand;
    }

    /** One root. */
    private final class Stand implements Paths.Way {
        final byte[] key;
        final Collection<String> takes;
        final Consumer<Map<String, Object>> heard;
        final Set<Wire> from = new LinkedHashSet<>();
        final Seen seen = new Seen(due);
        Map<String, Object> asked;
        long askedAt;

        Stand(byte[] key, Collection<String> takes, Consumer<Map<String, Object>> heard) { this.key = key; this.takes = takes; this.heard = heard; }

        @Override public void send(Map<String, Object> body) {
            if (!stands.contains(this)) return;
            if (body.get("t").equals("ask")) { asked = body; askedAt = due.time.elapsed(); }
            Set<Wire> to = from.isEmpty() ? wires : from;
            if (to.isEmpty()) return;
            String frame = sealed(body);
            for (Wire wire : new ArrayList<>(to)) wire.say(frame);
        }

        String sealed(Map<String, Object> body) {
            Map<String, Object> message = Strict.map("v", (long) Messages.VERSION, "m", Words.doc(), "f", run, "ts", due.time.wall() / 1000);
            message.putAll(body);
            return Roots.seal(key, Messages.write(message), Crypto.random(Roots.IV));
        }

        @Override public void close() { stands.remove(this); }
    }

    /** A frame belongs to the first root whose key opens it; what no key opens is nobody's here. */
    private void heard(Wire wire, String content) {
        for (Stand one : new ArrayList<>(stands)) {
            byte[] json = Roots.open(one.key, content);
            if (json == null) continue;
            Map<String, Object> message = Messages.read(json, null).message;
            if (message == null || !one.takes.contains(message.get("t")) || run.equals(message.get("f")) || !one.seen.isNew((String) message.get("m"))) return;
            one.from.add(wire);
            one.heard.accept(message);
            return;
        }
    }

    /** One socket. What it says is counted on the thread that reads it, what goes out waits for a thread that may block. */
    final class Wire implements Pipe.Listener {
        private final Pipe pipe;
        private final Runnable gone;
        private final AtomicBoolean told = new AtomicBoolean();
        private final Semaphore room = new Semaphore(WAITING);
        private final ArrayDeque<String> out = new ArrayDeque<>();
        private Due.Timer until;
        private boolean writing;
        private long since = due.time.elapsed();
        private int count;

        private Wire(Pipe pipe, Runnable gone) { this.pipe = pipe; this.gone = gone; }

        @Override public void message(byte[] data, boolean text) {
            long now = due.time.elapsed();
            if (now - since >= MINUTE) { since = now; count = 0; }
            if (!text || data.length > MAX_FRAME || ++count > PER_MINUTE || !hasRoom()) { pipe.close(1008); return; }
            String content = new String(data, StandardCharsets.UTF_8);
            due.post(() -> {
                room.release();
                if (wires.contains(this)) heard(this, content);
            });
        }

        /** Whoever sends faster than this phone can look has to wait, and nothing piles up here. */
        private boolean hasRoom() {
            try { return room.tryAcquire(WAIT_S, TimeUnit.SECONDS); } catch (InterruptedException over) { return false; }
        }

        @Override public void closed() {
            if (told.getAndSet(true)) return;
            due.post(this::leave);
            gone.run();
        }

        private void leave() {
            due.off(until); // else whoever opens and closes sockets fills the memory with them
            wires.remove(this);
            for (Stand one : stands) one.from.remove(this);
        }

        /** Closes it; `gone` follows. */
        void end() {
            leave();
            if (!told.get() && !due.io(() -> pipe.close(1000))) due.after(1_000, this::end);
        }

        private void say(String frame) {
            synchronized (out) {
                if (out.size() < PER_MINUTE) {
                    out.add(frame);
                    if (writing || (writing = due.io(this::write))) return;
                }
            }
            end();
        }

        private String next() {
            synchronized (out) {
                String next = out.poll();
                writing = next != null;
                return next;
            }
        }

        private void write() { for (String next = next(); next != null; next = next()) pipe.sendText(next); }
    }
}
