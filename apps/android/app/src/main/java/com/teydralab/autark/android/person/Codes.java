// Owns: what this phone shows for others to scan or to pass on (My ID, 29.12.2026): the QR code and the link copied from it, each with a
//   secret of its own that lets in one device (Arrivals) or one friend (FriendMeet), and the tap that whoever comes with a link needs.
// The link is another secret than the code, because it can be passed on: who scans stands in front of this screen, who has a link may not.
// Never: the proof (relay/find), what being let in means. On My ID's one thread; what the door says comes on its own and changes over first.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.find.Qr;
import com.teydralab.autark.android.relay.find.Rules;
import com.teydralab.autark.android.relay.find.Taker;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.LongSupplier;

final class Codes {
    /** How long the code still counts after its view was closed. */
    static final long STAYS_MS = 5 * 60_000;
    /** A used value is listened to a little longer: the other side may not have heard the answer. */
    static final long LINGERS_MS = 60_000;

    interface Host {
        /** Where the own network finds this phone, `ip:port`. */
        List<String> places();
        String id();
        /** On the door's thread. */
        List<?> chain();
        void changed();
        /** Somebody came with the copied link and waits for a yes. */
        void taps(Rules.Asked asked);
        /** What whoever came with the link calls itself; null: nothing. */
        String nameOf(Map<String, Object> mine);
        /** The proof was right, and the person agreed where that is needed. */
        void admit(Rules.Asked asked, Map<String, Object> mine, Rules.Met on, Taker.Answer answer);
        default void back(Map<String, Object> note) {}
        /** That request has ended, one way or the other. */
        default void over(String q) {}
    }

    /** The secret of a code or a link. */
    private static final class Value {
        final byte[] value = Crypto.random(16);
        final long ends;
        Arrivals.Listening listening;
        Object until, closes;
        boolean over;
        Value(long ends) { this.ends = ends; }
    }

    /** Who came with the copied link and waits for a yes. */
    static final class Tap {
        final Rules.Asked asked;
        final String name;
        final long until;
        private final Consumer<Boolean> then;
        private Object timer;
        private Tap(Rules.Asked asked, String name, long until, Consumer<Boolean> then) { this.asked = asked; this.name = name; this.until = until; this.then = then; }
    }

    private interface Admits { void admit(Value one, Rules.Asked asked, Map<String, Object> mine, Rules.Met on, Taker.Answer answer); }

    private final Arrivals.Door door;
    private final String want;
    private final Rules.Self self;
    private final LongSupplier clock;
    private final Timers timers;
    private final Host host;
    private Value code, link;
    private Tap tap;
    private final Set<Arrivals.Listening> open = new HashSet<>();
    private final Set<Object> running = new HashSet<>();
    private boolean stopped;

    /** `want`: the one thing its codes let in for, ProofV2.DEVICE or PERSON. */
    Codes(Arrivals.Door door, String want, Rules.Self self, LongSupplier clock, Timers timers, Host host) {
        this.door = door;
        this.want = want;
        this.self = self;
        this.clock = clock;
        this.timers = timers;
        this.host = host;
    }

    /** What the open view shows. The same value until somebody came in with it, so a screen may ask at every change. */
    String code() {
        if (code == null) code = value((one, asked, mine, on, answer) -> { use(one); host.admit(asked, mine, on, answer); });
        clear(code.closes);
        code.closes = null;
        return text(code);
    }

    /** Until then the code counts; asked right after `code`. */
    long until() { return code.ends; }

    void codeClosed() {
        Value shown = code;
        if (shown != null && shown.closes == null) shown.closes = later(() -> drop(shown), STAYS_MS);
    }

    String link() {
        if (link == null) link = value((one, asked, mine, on, answer) -> {
            if (tap != null) { answer.no("ended"); return; }
            ask(asked, host.nameOf(mine), yes -> {
                if (yes == null) { answer.no("ended"); return; }
                use(one);
                if (yes) { host.admit(asked, mine, on, answer); return; }
                answer.no("declined");
                host.over(asked.q);
            });
        });
        return text(link);
    }

    /** Null: nobody waits for a yes. */
    Tap tap() { return tap; }

    /** The person's answer to `tap()`. */
    void answer(boolean yes) { if (tap != null) say(tap, yes); }

    void stop() {
        if (stopped) return;
        if (tap != null) say(tap, null);
        stopped = true;
        for (Arrivals.Listening one : open) one.close();
        for (Object timer : running) timers.clear(timer);
    }

    private void ask(Rules.Asked one, String name, Consumer<Boolean> then) {
        Tap now = tap = new Tap(one, name, clock.getAsLong() + Rules.REQUEST_FOR, then);
        now.timer = later(() -> say(now, null), Rules.REQUEST_FOR);
        host.changed();
        host.taps(one);
    }

    /** Null: nobody answered, or the other side has gone. */
    private void say(Tap one, Boolean yes) {
        if (tap != one) return;
        tap = null;
        clear(one.timer);
        one.then.accept(yes);
        host.changed();
    }

    private void here(Runnable work) { timers.set(() -> { if (!stopped) work.run(); }, 0); }

    private Value value(Admits admits) {
        Value one = new Value(clock.getAsLong() + Rules.CODE_FOR);
        one.listening = door.code(one.value, want, self, new Arrivals.App() {
            @Override public String id() { return host.id(); }
            @Override public List<?> chain() { return host.chain(); }
            @Override public void admit(Rules.Asked asked, Map<String, Object> mine, Rules.Met on, Taker.Answer answer) {
                here(() -> { if (one.over) answer.no("ended"); else admits.admit(one, asked, mine, on, answer); });
            }
            @Override public void back(Map<String, Object> note) { here(() -> host.back(note)); }
            @Override public void over(Rules.Asked asked, String why) {
                here(() -> {
                    if (tap != null && tap.asked.q.equals(asked.q)) say(tap, null);
                    host.over(asked.q);
                });
            }
        });
        open.add(one.listening);
        one.until = later(() -> { drop(one); host.changed(); }, Rules.CODE_FOR);
        return one;
    }

    private String text(Value one) {
        return new Qr(want, Crypto.sha256(Crypto.fromB64url(self.key())), one.value, Qr.places(host.places())).text();
    }

    /** Somebody proved it: nobody else comes in with it, and an open view gets a fresh one. */
    private void use(Value one) {
        forget(one);
        later(() -> shut(one), LINGERS_MS);
        host.changed();
    }

    private void drop(Value one) {
        if (one.over) return;
        forget(one);
        shut(one);
    }

    private void forget(Value one) {
        one.over = true;
        clear(one.until);
        clear(one.closes);
        if (code == one) code = null;
        if (link == one) link = null;
    }

    private void shut(Value one) {
        open.remove(one.listening);
        one.listening.close();
    }

    private Object later(Runnable work, long ms) {
        Object[] timer = {null};
        timer[0] = timers.set(() -> { running.remove(timer[0]); work.run(); }, ms);
        if (timer[0] != null) running.add(timer[0]);
        return timer[0];
    }

    private void clear(Object timer) {
        if (timer == null) return;
        timers.clear(timer);
        running.remove(timer);
    }
}
