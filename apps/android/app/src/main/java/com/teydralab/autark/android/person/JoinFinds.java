// Owns: the shape of the two ways on which a new device finds the devices of a number (My ID, joining): the meeting server (JoinLine) and
// the own network (NearAsk). A test puts its own in their place. Never: when it searches (JoinSearch), whom it asks (JoinRequest).
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

final class JoinFinds {
    private JoinFinds() {}

    /** Somebody has the number, checked (Found.in), and this is the way to ask one of those devices. */
    interface Each { void found(Found found, JoinRequest.By by, JoinRequest.Ask way); }

    /** What the server says to a number; one of the three comes, once. */
    interface Answer extends Each {
        void nobody();
        /** `code` null: no answer came. `wait`: the seconds the server asks to wait; 0: it said none. */
        void no(String code, long wait);
    }

    /** The new device's own connection to the server while it asks to join. */
    interface Server {
        /** False: there is no connection within `ms`. */
        void ready(long ms, Consumer<Boolean> then);
        void find(String number, Answer then);
        /** The phone woke or changed its network. */
        void wake();
        void stop();
    }

    /** One look around the own network; `done` runs once nobody else will be found by it. */
    interface Around {
        void look(Each each, Runnable done);
        /** One look that only says where somebody of that number listens, "address:port". */
        default void places(Consumer<String> place, Runnable done) { done.run(); }
        /** Stop discovery and release lines not taken by a request. */
        default void stop() {}
    }

    /** Devices that answered together for one number, and the way to ask one of them. */
    static final class Met {
        final Found found;
        final JoinRequest.Ask way;
        Met(Found found, JoinRequest.Ask way) { this.found = found; this.way = way; }
    }

    /** Everybody who answers for the number now, by both ways (`near` null: there is no own network). `over`: nobody waits for it any more. */
    static void everybody(Around near, Server line, String number, BooleanSupplier over, Consumer<List<Met>> then) {
        List<Met> all = new ArrayList<>();
        int[] left = { near == null ? 1 : 2 };
        Runnable done = () -> { if (--left[0] == 0) then.accept(all); };
        if (near != null) near.look((found, by, way) -> all.add(new Met(found, way)), done);
        line.ready(JoinSearch.CONNECT_MS, there -> {
            if (!there || over.getAsBoolean()) { done.run(); return; }
            line.find(number, new Answer() {
                @Override public void found(Found found, JoinRequest.By by, JoinRequest.Ask way) { all.add(new Met(found, way)); done.run(); }
                @Override public void nobody() { done.run(); }
                @Override public void no(String code, long wait) { done.run(); }
            });
        });
    }
}
