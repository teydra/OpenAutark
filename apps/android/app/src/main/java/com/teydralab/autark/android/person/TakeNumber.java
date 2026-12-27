// How this person gets a number, as the desktop's runtime/person/number.ts. `take` = "I take this number", `have` = "I have it, I am set up"; it
// is shown after the second yes, and `have` is said again on every new connection, because by it other devices find this one.
// - A no: somebody else has this number. A new root and again, five times at most; that is counted on the disk, so a restart in the middle
//   neither counts anew nor makes a second one. While the notes were never read, a no counts for nothing: this number may be the phone's own.
// - No connection, a busy or a resting server, a lost answer: neither yes nor no. The same question is asked again later.
// Owns: these steps and what they wait for. Never: the connection, anything on a screen, the number in a log. On My ID's one thread.
package com.teydralab.autark.android.person;

import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

public final class TakeNumber {
    public static final int MAX_TAKEN = 5;
    private static final long DAY_MS = 86_400_000;
    private static final long LATER_MS = 30_000;
    private static final long OFFLINE_MS = 5_000;
    private static final long LONGEST_MS = 3_600_000;

    /** The server's word: `yes` null: neither, then `wait` is how many seconds it asks for (0: it named none). */
    public static final class Reply {
        final Boolean yes;
        final double wait;
        public Reply(Boolean yes, double wait) { this.yes = yes; this.wait = wait; }

        /** The server's answer to `take` and `have`. */
        public static Reply in(Map<String, Object> reply) {
            if ("number".equals(reply.get("t")) && reply.get("yes") instanceof Boolean) return new Reply((Boolean) reply.get("yes"), 0);
            Object wait = reply.get("wait");
            return new Reply(null, wait instanceof Double && !((Double) wait).isNaN() ? (Double) wait : 0);
        }
    }

    /** The connection that stands. The answer comes once, on My ID's thread; null: the connection ended, or no answer came. */
    public interface Ask { void ask(String command, Map<String, Object> person, Consumer<Reply> answer); }

    /**
     * HAVE: the server knows this phone under the number. OTHER: a new root and key, so the connection has to begin anew. OFFLINE, SOON:
     * once more after `ms`. NONE: this phone is in no My ID, so there is nothing to ask.
     */
    public enum Is { HAVE, OTHER, OFFLINE, SOON, NONE }

    public static final class Took {
        public final Is is;
        public final long ms;
        Took(Is is, long ms) { this.is = is; this.ms = ms; }
    }

    private final PersonStore store;
    private final Speaker speaker;
    private final Notes notes;
    private final LongSupplier clock;
    private final Ask ask;

    public TakeNumber(PersonStore store, Speaker speaker, Notes notes, LongSupplier clock, Ask ask) {
        this.store = store;
        this.speaker = speaker;
        this.notes = notes;
        this.clock = clock;
        this.ask = ask;
    }

    /** One round on a connection that stands. `done` hears exactly one word, also when the record cannot be read or written now (SOON). */
    public void round(Consumer<Took> done) {
        step(done, () -> {
            Look look = store.look();
            PersonProof proof = look.root == null ? null : speaker.proof();
            if (proof == null) return new Took(Is.NONE, 0);
            Round round = new Round(look, proof.map(), done);
            return look.root.equals(notes.read().number) || !look.me.equals(look.list.standing().first) ? round.have() : round.take();
        });
    }

    /** Null: the server was asked, and the word comes with its answer. */
    private static void step(Consumer<Took> done, Supplier<Took> work) {
        Took took;
        try { took = work.get(); } catch (RuntimeException notNow) { took = soon(LATER_MS); }
        if (took != null) done.accept(took);
    }

    private static Took soon(long ms) { return new Took(Is.SOON, ms); }

    private final class Round {
        private final Look look;
        private final Map<String, Object> person;
        private final Consumer<Took> done;

        Round(Look look, Map<String, Object> person, Consumer<Took> done) { this.look = look; this.person = person; this.done = done; }

        Took take() {
            boolean known = notes.known();
            Notes.Others taken = notes.read().taken;
            int count = taken != null && clock.getAsLong() - taken.at < DAY_MS ? taken.count : 0;
            if (count >= MAX_TAKEN) return soon(LONGEST_MS);
            return said("take", yes -> {
                if (yes) return have();
                if (!known) return soon(LATER_MS);
                Notes.Others more = new Notes.Others(count + 1, clock.getAsLong());
                notes.change("taken", kept -> kept.taken = more);
                if (count + 1 >= MAX_TAKEN || look.list.entries.size() > 1) return soon(LONGEST_MS); // another device is in: its My ID is not thrown away
                speaker.begin(true);
                return new Took(Is.OTHER, 0);
            });
        }

        Took have() {
            return said("have", yes -> {
                if (!yes) return soon(LONGEST_MS);
                notes.change("number", kept -> { kept.number = look.root; kept.taken = null; });
                return new Took(Is.HAVE, 0);
            });
        }

        private Took said(String command, Function<Boolean, Took> next) {
            ask.ask(command, person, reply -> step(done, () -> {
                if (reply == null) return new Took(Is.OFFLINE, OFFLINE_MS);
                if (reply.yes != null) return next.apply(reply.yes);
                return soon(Math.min(LONGEST_MS, Math.max(1_000, reply.wait > 0 ? (long) (reply.wait * 1_000) : LATER_MS)));
            }));
            return null;
        }
    }
}
