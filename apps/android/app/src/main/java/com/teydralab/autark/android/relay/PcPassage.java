// Owns: a room at one of the company's PCs for a link of this phone to another phone whose network blocks it (29.12.2026): asked for
// with `phone.pass` over the link this phone already has to its PC, held every four minutes, and given back.
// Never: who may have one (the PC decides), or which PC passes on (pass.ts there).
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Finder;
import com.teydralab.autark.android.relay.find.Pass;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

public final class PcPassage implements Finder.Passage {
    public static final String METHOD = "phone.pass";
    /** One of these may fail before the PC takes the room away (its ten minutes). */
    private static final long HOLD_MS = 4 * 60_000;

    /** One METHOD call to the PC; `answer` hears its result, or null when there was none. */
    public interface Ask { void call(Map<String, Object> params, Consumer<Object> answer); }

    private final Ask ask;
    private final String id;
    private final Pass mine, theirs;
    private final ScheduledFuture<?> hold;

    private PcPassage(Ask ask, String id, Pass mine, Pass theirs) {
        this.ask = ask;
        this.id = id;
        this.mine = mine;
        this.theirs = theirs;
        hold = RelayLink.LATER.scheduleWithFixedDelay(() -> ask.call(Json.map("id", id), held -> {}), HOLD_MS, HOLD_MS, TimeUnit.MILLISECONDS);
    }

    /** `then` gets null when no PC passes on: none is linked, it is older, or its switch is off. */
    public static void get(Ask ask, Consumer<Finder.Passage> then) {
        ask.call(Json.map(), result -> {
            Object id = result instanceof Map ? ((Map<?, ?>) result).get("id") : null, logins = result instanceof Map ? ((Map<?, ?>) result).get("logins") : null;
            List<?> both = logins instanceof List && ((List<?>) logins).size() == 2 ? (List<?>) logins : null;
            Pass mine = both == null ? null : Pass.of(both.get(0)), theirs = both == null ? null : Pass.of(both.get(1));
            then.accept(!(id instanceof String) || mine == null || theirs == null ? null : new PcPassage(ask, (String) id, mine, theirs));
        });
    }

    @Override public Pass mine() { return mine; }
    @Override public Pass theirs() { return theirs; }

    @Override public void end() {
        if (hold.cancel(false)) ask.call(Json.map("id", id, "end", true), over -> {});
    }
}
