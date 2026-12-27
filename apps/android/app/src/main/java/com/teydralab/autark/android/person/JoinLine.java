// The new device's connection to the meeting server while it asks to join, like the desktop's runtime/person/join/server-line.ts. It is one of
// its own and registers with the key the device wants to join with, so it never borrows a company's connection or the one of the My ID the
// device may still be in. The server shows it to nobody and it accepts no tunnel. It is there only while a request or its list is on the way.
// Owns: that connection, and what the server answers to a number and to a request. Never: which answer is right (Found, SealedTalk), a
// number, digit or key in a log. On My ID's one thread.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.phoneuse.Again;
import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.DeviceKey;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.RelayLink;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.DoubleSupplier;

final class JoinLine implements JoinFinds.Server {
    private final Meeting.Server server;
    private final DeviceKey key;
    private final Timers timers;
    private final DoubleSupplier random;
    private final byte[][] box = Crypto.x25519Pair();
    private final ServerFinds finds;
    private final List<Waiter> waiting = new ArrayList<>();
    private RelayLink link;
    private boolean up;
    /** Counts the tries to connect: what an older one still says is not heard any more. */
    private int dial;
    private int tries;
    private int refs;
    private boolean stopped;
    private Object late;
    private Object again;
    private Object looks;

    private static final class Waiter {
        final Consumer<Boolean> then;
        Object timer;
        Waiter(Consumer<Boolean> then) { this.then = then; }
    }

    JoinLine(Meeting.Server server, DeviceKey key, Timers timers, DoubleSupplier random) {
        this.server = server;
        this.key = key;
        this.timers = timers;
        this.random = random;
        this.finds = new ServerFinds(() -> up ? link : null, timers, null);
    }

    @Override public void ready(long ms, Consumer<Boolean> then) {
        if (up || stopped) { then.accept(up); return; }
        Waiter one = new Waiter(then);
        waiting.add(one);
        one.timer = timers.set(() -> { if (waiting.remove(one)) then.accept(false); }, ms);
        if (dial == 0) { looks(); connect(); }
    }

    @Override public void find(String number, JoinFinds.Answer then) { finds.find(number, then); }

    /** The phone woke or changed its network: a line that is dead is noticed now, a rest is over. */
    @Override public void wake() {
        if (stopped || dial == 0) return;
        if (link != null) link.probe();
        else if (again != null) { timers.clear(again); connect(); }
    }

    @Override public void stop() {
        if (stopped) return;
        stopped = true;
        up = false;
        dial++;
        for (Object timer : new Object[] { late, again, looks }) timers.clear(timer);
        RelayLink old = link;
        link = null;
        finds.dropped();
        if (old != null) old.close();
        release(false);
    }

    private void release(boolean there) {
        List<Waiter> all = new ArrayList<>(waiting);
        waiting.clear();
        for (Waiter one : all) { timers.clear(one.timer); one.then.accept(there); }
    }

    // ------------------------------------------------------------------ the connection

    private void looks() {
        looks = timers.set(() -> {
            looks();
            if (link != null) link.checkAlive();
        }, Meeting.LOOK_MS);
    }

    private void connect() {
        again = null;
        int one = ++dial;
        late = timers.set(() -> failed(one), Meeting.DIAL_MS);
        server.dial(pipe -> {
            if (one != dial) { if (pipe != null) pipe.close(); return; }
            timers.clear(late);
            if (pipe == null) { failed(one); return; }
            late = timers.set(() -> { if (link != null) link.close(); else failed(one); }, Meeting.READY_MS);
            try { link = new RelayLink(key, box, pipe, new Now(one)); }
            catch (RuntimeException notNow) { pipe.close(); failed(one); } // the key does not sign at the moment
        });
    }

    /** The try or the connection `one` is over: another after a rest that grows, not to the same second on every device. */
    private void failed(int one) {
        if (one != dial) return;
        dial++;
        link = null;
        up = false;
        timers.clear(late);
        again = timers.set(this::connect, Math.round(Again.againIn(++tries, Again.LINK) * (0.8 + 0.4 * random.getAsDouble())));
        finds.dropped();
    }

    private final class Now implements RelayLink.Person {
        private final int one;
        Now(int one) { this.one = one; }
        private boolean old() { return one != dial; }

        @Override public Map<String, byte[]> pins() { return Collections.emptyMap(); }
        @Override public int ref() { return ++refs; }
        @Override public void ready() {
            if (old()) return;
            timers.clear(late);
            tries = 0;
            up = true;
            release(true);
        }
        @Override public void presence(boolean online) {}
        @Override public void incoming(Pipe tunnel) { tunnel.close(); }
        @Override public void talks(Map<String, Object> frame) { if (!old()) finds.frame(frame); }
        @Override public void down(String reason) { failed(one); }
    }
}
