// Owns: a pairing's roots on the public relays (29.12.2026), over the lines the app holds anyway: one inbox for each root, and which
// message there is new, meant for us and of a kind that is waited for.
// Never: sockets (Lines), what a message leads to (Paths, Asker, Desk).
package com.teydralab.autark.android.relay.find;

import java.util.Collection;
import java.util.Collections;
import java.util.Map;
import java.util.function.Consumer;

final class OnRelays implements Paths.Ground {
    /** How long a message may wait for its turn on a line: an `ask` or `take` is said again by then. */
    private static final long BRIEF_MS = 10_000, WORD_MS = 20_000;

    private final Due due;
    private final Clock clock;
    private final Lines lines;
    /** The number of this run: what comes back from a relay with it is our own. */
    private final String run = Words.doc();

    OnRelays(Due due, Clock clock, Lines lines) { this.due = due; this.clock = clock; this.lines = lines; }

    @Override public Paths.Way open(Roots.Meeting at, boolean known, Collection<String> takes, Consumer<Map<String, Object>> heard) {
        Lines.Way way = new Lines.Way(at.root, known);
        Seen seen = new Seen(due);
        Lines.Inbox inbox = new Lines.Inbox() {
            @Override public byte[] place() { return at.place; }
            @Override public Collection<Lines.Way> ways() { return Collections.singleton(way); }
            @Override public void stands(boolean stands) {}
            @Override public void heard(Lines.Way on, byte[] json) {
                if (way.closed) return;
                Messages.Read read = Messages.read(json, clock.seconds());
                if ("time".equals(read.refused) && !known) clock.check(); // under a number anybody may say any time
                Map<String, Object> message = read.message;
                if (message != null && takes.contains(message.get("t")) && !run.equals(message.get("f")) && seen.isNew((String) message.get("m"))) heard.accept(message);
            }
        };
        lines.stand(inbox);
        return new Paths.Way() {
            @Override public void send(Map<String, Object> body) {
                if (way.closed) return;
                Map<String, Object> message = Strict.map("v", (long) Messages.VERSION, "m", Words.doc(), "f", run);
                message.putAll(body);
                boolean brief = body.get("t").equals("ask") || body.get("t").equals("take");
                lines.send(at.place, way, topic -> message, brief ? BRIEF_MS : WORD_MS, null);
            }
            @Override public void close() {
                if (way.closed) return;
                way.closed = true;
                lines.leave(inbox);
            }
        };
    }
}
