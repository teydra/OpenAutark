// Owns: the app's lines to the public relays, one per relay for everything in it (29.12.2026): where an inbox stands (the first 3 of
// its order that answer, and back up when an earlier one returns), what is heard there, and sending to the first 5 of the other's
// order that answer, as slowly as these free servers want it (Relays). A line that died shows only when nobody answers on it, so one
// that was silent is asked with a ping, at the latest when the phone wakes or its network changes.
// A flood cannot keep the phone awake for long: a door is no longer listened at there for half an hour, and for any other topic an inbox leaves a flooded relay for the next one, as long as two remain where it is looked for.
// Never: what a message means (Finder), or anything that wakes the phone.
package com.teydralab.autark.android.relay.find;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.WebSocketClient;
import java.io.IOException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Function;

public final class Lines {
    private static final int CONNECT_MS = 8_000, ANSWER_MS = 8_000, LARGEST = 64 * 1024;
    /** Some relays never say that a subscription stands: after this long without a no it does. */
    private static final long STANDS_MS = 1_500;
    private static final long PING_ANSWER_MS = 10_000, SILENT_MS = 150_000, LOOK_MS = 60_000, IDLE_MS = 60_000;
    private static final long COOL_MS = 30_000, COOL_MOST_MS = 30 * 60_000, REFUSED_MS = 10 * 60_000;
    /** So many dials in a row without one that stood: the phone itself has no way out, and the rest of the list can wait. */
    private static final int LOST = 6;
    private static final long LOST_MS = 15_000, LOST_MOST_MS = 5 * 60_000;
    /** Minutes in a row above Relays.FLOOD before an inbox leaves that relay. */
    private static final int FLOODED = 3;
    /** Characters a minute that nobody asked for before a relay is left alone. */
    private static final long JUNK = 512 * 1024;

    /** One root as one of the two sides uses it. */
    static final class Way {
        final byte[] topic, seal;
        /** Whoever knows the device's public key has this root too (its door), so it is the first to go in a flood. */
        final boolean open;
        /** Its other side is no longer one of ours: what still waits for its turn stays here. */
        boolean closed;
        private long hour = Long.MIN_VALUE;
        private List<String> topics;

        Way(byte[] root, boolean open) {
            this.open = open;
            topic = Roots.derive(root, "topic");
            seal = Roots.derive(root, "seal");
        }

        /** The last, the current and the next hour's, for who listens. */
        private List<String> topics(long now) {
            if (now != hour) {
                List<String> three = new ArrayList<>();
                for (long at = now - 1; at <= now + 1; at++) three.add(Roots.topic(topic, at));
                topics = three;
                hour = now;
            }
            return topics;
        }
    }

    /** One place where messages are waited for. Asked on Due's thread. */
    interface Inbox {
        /** The SHA-256 that puts the relays into this inbox's order. */
        byte[] place();
        Collection<Way> ways();
        /** Something for `way`, opened; from a stranger as well as from the other side. */
        void heard(Way way, byte[] json);
        /** The first line stands, or the last one is gone. */
        void stands(boolean stands);
    }

    private static final class Box {
        final List<String> order;
        boolean stood;
        Box(List<String> order) { this.order = order; }
    }

    private final Due due;
    private final Clock clock;
    private final List<String> hosts;
    private final Function<String, String> url;
    private final Map<Inbox, Box> inboxes = new LinkedHashMap<>();
    private final Map<String, Line> lines = new HashMap<>();
    /** Topic -> the ways and inboxes it is for, of this hour. */
    private Map<String, List<Object[]>> heardBy = new HashMap<>();
    private int lost;
    private long waitUntil, checkedAt = Long.MIN_VALUE / 2;
    private Due.Timer arranging;
    private boolean closed;

    /** `url`: the address of a relay by its host; the app gives "wss://" + host. */
    public Lines(Due due, Clock clock, List<String> hosts, Function<String, String> url) {
        this.due = due;
        this.clock = clock;
        this.hosts = hosts;
        this.url = url;
        clock.moved = this::arrange;
        due.after(LOOK_MS, this::look);
    }

    // ------------------------------------------------------------------ what others ask of the lines (Due's thread)

    /** Adds the inbox, or reads its ways again. */
    void stand(Inbox inbox) {
        if (!inboxes.containsKey(inbox)) inboxes.put(inbox, new Box(Roots.order(inbox.place(), hosts)));
        arrange();
    }

    void leave(Inbox inbox) {
        inboxes.remove(inbox);
        arrange();
    }

    boolean stands(Inbox inbox) {
        Box box = inboxes.get(inbox);
        return box != null && box.stood;
    }

    /** Sends to who listens at `place`; `message` is asked for each copy as it leaves, with the topic it leaves under. `end` is told, once, how many relays took it before `ttl` ms were over; it may be null. */
    void send(byte[] place, Way way, Function<String, Map<String, Object>> message, long ttl, java.util.function.IntConsumer end) {
        if (closed) return;
        Sending sending = new Sending(Roots.order(place, hosts), way, message, due.time.elapsed() + ttl, end);
        for (int i = 0; i < Relays.SEND; i++) sending.next();
        arrange();
        due.after(ttl, sending::over);
    }

    /** The phone woke, or the app came to the front: every line that was silent proves itself. */
    public void check() {
        long now = due.time.elapsed();
        if (now - checkedAt < PING_ANSWER_MS) return;
        checkedAt = now;
        lost = 0;
        waitUntil = 0;
        for (Line line : new ArrayList<>(lines.values())) line.prove(PING_ANSWER_MS);
        arrange();
    }

    /** The phone's network changed: what stood on the old one is gone, whether the sockets know it or not. */
    public void moved() {
        lost = 0;
        waitUntil = 0;
        for (Line line : new ArrayList<>(lines.values())) {
            line.coolUntil = 0;
            line.cooled = 0;
            line.drop();
            line.keep();
        }
        clock.check();
        arrange();
    }

    void close() {
        closed = true;
        inboxes.clear();
        for (Line line : lines.values()) line.drop();
        lines.clear();
    }

    // ------------------------------------------------------------------ which lines there are

    private void look() {
        for (Line line : new ArrayList<>(lines.values())) line.prove(SILENT_MS);
        arrange();
        if (!closed) due.after(LOOK_MS, this::look);
    }

    private Line line(String host) {
        Line line = lines.get(host);
        if (line == null) lines.put(host, line = new Line(host));
        return line;
    }

    /** Once after everything that happens now. */
    private void arrange() {
        if (arranging != null || closed) return;
        arranging = due.after(0, () -> { arranging = null; arranged(); });
    }

    private void arranged() {
        long now = due.time.elapsed(), hour = Roots.hour(clock.seconds());
        Map<String, List<Object[]>> heard = new HashMap<>();
        Map<String, Set<String>> wanted = new LinkedHashMap<>();
        for (Map.Entry<Inbox, Box> entry : inboxes.entrySet()) {
            Collection<Way> ways = entry.getKey().ways();
            for (Way way : ways) for (String topic : way.topics(hour)) heard.computeIfAbsent(topic, any -> new ArrayList<>()).add(new Object[] {entry.getKey(), way});
            for (String host : places(entry.getValue().order, now)) {
                Set<String> topics = wanted.computeIfAbsent(host, any -> new TreeSet<>());
                Line line = line(host);
                for (Way way : ways) if (line.muted.getOrDefault(way, 0L) <= now) topics.addAll(way.topics(hour));
            }
        }
        heardBy = heard;
        for (Map.Entry<String, Set<String>> entry : wanted.entrySet()) line(entry.getKey()).topics = entry.getValue();
        for (Line line : new ArrayList<>(lines.values())) {
            if (!wanted.containsKey(line.host)) line.topics = new HashSet<>();
            line.go(now);
        }
        for (Map.Entry<Inbox, Box> entry : new ArrayList<>(inboxes.entrySet())) {
            boolean stands = false;
            for (String host : entry.getValue().order) {
                Line line = lines.get(host);
                if (line != null && line.stands && wanted.containsKey(host)) { stands = true; break; }
            }
            if (stands == entry.getValue().stood) continue;
            entry.getValue().stood = stands;
            entry.getKey().stands(stands);
        }
    }

    /** Where an inbox of this order should be: down the list until 3 stand. One that is tried again does not take the place of one that stands. */
    private List<String> places(List<String> order, long now) {
        List<String> out = new ArrayList<>();
        int standing = 0, spare = 0;
        for (int i = 0; i < Math.min(Relays.SEND, order.size()); i++) {
            Line line = lines.get(order.get(i));
            if (line == null || line.coolUntil <= now && line.leftUntil <= now) spare++;
        }
        for (String host : order) {
            Line line = lines.get(host);
            if (line != null && (line.coolUntil > now || line.leftUntil > now && spare >= 2)) continue;
            boolean stands = line != null && line.stands;
            if (!stands && out.size() >= Relays.STAND) continue;
            out.add(host);
            if (stands && ++standing == Relays.STAND) break;
        }
        return out;
    }

    // ------------------------------------------------------------------ one message on its way out

    private final class Sending {
        final List<String> order;
        final Way way;
        final Function<String, Map<String, Object>> message;
        final long until;
        final java.util.function.IntConsumer end;
        private int at, open, taken;
        private boolean told;

        Sending(List<String> order, Way way, Function<String, Map<String, Object>> message, long until, java.util.function.IntConsumer end) {
            this.order = order;
            this.way = way;
            this.message = message;
            this.until = until;
            this.end = end;
        }

        /** Gives it to the next relay that is not known to be away. */
        void next() {
            long now = due.time.elapsed();
            while (!told && at < order.size()) {
                Line line = line(order.get(at++));
                if (line.coolUntil > now || line.refusesUntil > now) continue;
                open++;
                line.queue.add(this);
                line.go(now);
                return;
            }
            if (open == 0) over();
        }

        /** The time and the topic are those of the moment it leaves, so waiting makes nothing stale. */
        Event event() {
            long now = clock.seconds();
            String topic = Roots.topic(way.topic, Roots.hour(now));
            Map<String, Object> dated = new LinkedHashMap<>(message.apply(topic));
            dated.put("ts", now);
            // What the relay reads as the time is up to 10 s early: a clock that is always 7 s off would else mark this phone on every topic.
            return Event.of(topic, Roots.seal(way.seal, Messages.write(dated), Crypto.random(Roots.IV)), now - Math.floorMod(Crypto.random(1)[0], 11));
        }

        void took() {
            open--;
            taken++;
            if (open == 0) over();
        }

        void failed() {
            open--;
            next();
        }

        void over() {
            if (told) return;
            told = true;
            if (end != null) end.accept(taken);
        }
    }

    // ------------------------------------------------------------------ one relay

    private final class Line {
        final String host;
        Set<String> topics = new HashSet<>();
        final ArrayDeque<Sending> queue = new ArrayDeque<>();
        /** Sent and not answered yet, by the event's id. */
        private final Map<String, Sending> unanswered = new LinkedHashMap<>();
        private final ArrayDeque<Long> sentAt = new ArrayDeque<>();
        private WebSocketClient socket;
        private Out out;
        /** Counts the connections: what an old one still says is not heard. */
        private int run;
        private boolean dialing, pumping;
        boolean stands;
        private String subscribed = "";
        /** Said no to what was asked, on this connection; `complained`: said something else before it answered. */
        private boolean refused, complained;
        /** Characters of this minute that nobody here asked for. */
        private long junk;
        private long openedAt, usedAt = due.time.elapsed(), heardAt;
        /** `leftUntil`: flooded, so an inbox stands elsewhere until then. */
        long coolUntil, refusesUntil, leftUntil;
        int cooled;
        private final Map<String, Integer> counts = new HashMap<>();
        private long minute;
        /** Ways above Relays.FLOOD in this minute, and for how many minutes in a row. */
        private final Set<Way> flooding = new HashSet<>();
        private final Map<Way, Integer> floods = new HashMap<>();
        /** Open ways this relay is not asked for, until then. */
        final Map<Way, Long> muted = new HashMap<>();

        Line(String host) { this.host = host; }

        /** Does what is due here: dial, subscribe, send, or close. */
        void go(long now) {
            if (closed) return;
            boolean wanted = !topics.isEmpty() || !queue.isEmpty() || !unanswered.isEmpty();
            if (wanted) usedAt = now;
            if (socket == null) {
                if (wanted && !dialing) dial(now);
                return;
            }
            if (!wanted && now - usedAt >= IDLE_MS) { drop(); return; }
            subscribe();
            pump();
        }

        private void dial(long now) {
            if (coolUntil > now || waitUntil > now) return; // arrange() is due again when either is over
            dialing = true;
            int mine = ++run;
            boolean runs = due.io(() -> {
                WebSocketClient[] opened = new WebSocketClient[1];
                try {
                    opened[0] = WebSocketClient.connect(url.apply(host), new Heard(this, mine), LARGEST, CONNECT_MS, ANSWER_MS);
                } catch (IOException | RuntimeException away) { /* counted below */ }
                due.post(() -> dialed(mine, opened[0]));
            });
            if (!runs) dialed(mine, null);
        }

        private void dialed(int mine, WebSocketClient opened) {
            if (mine != run || closed) {
                if (opened != null) opened.kill();
                return;
            }
            dialing = false;
            if (opened == null || opened.isClosed()) { fell(); return; }
            socket = opened;
            out = new Out(opened);
            openedAt = heardAt = due.time.elapsed();
            subscribed = "";
            refused = complained = false;
            arrange();
        }

        private void subscribe() {
            if (topics.isEmpty()) {
                if (!subscribed.isEmpty()) say("[\"CLOSE\",\"f\"]");
                subscribed = "";
                stands = false;
                return;
            }
            StringBuilder text = new StringBuilder("[\"REQ\",\"f\"");
            int at = 0;
            for (String topic : topics) {
                if (at % Relays.TOPICS_PER_FILTER == 0) text.append(at == 0 ? "" : "],\"limit\":0}").append(",{\"kinds\":[").append(Event.KIND).append("],\"#p\":[");
                else text.append(',');
                text.append('"').append(topic).append('"');
                at++;
            }
            String next = text.append("],\"limit\":0}]").toString();
            if (next.equals(subscribed)) return;
            subscribed = next;
            complained = false;
            say(next);
            int mine = run;
            if (!stands) due.after(STANDS_MS, () -> { if (mine != run || !next.equals(subscribed) || stands) return; if (complained) refused(); else standing(); });
        }

        private void standing() {
            if (stands || socket == null || subscribed.isEmpty()) return;
            stands = true;
            lost = 0;
            arrange();
        }

        private void pump() {
            if (pumping || socket == null || queue.isEmpty()) return;
            long now = due.time.elapsed();
            while (!sentAt.isEmpty() && now - sentAt.peekFirst() >= Relays.MINUTE_MS) sentAt.pollFirst();
            long wait = sentAt.isEmpty() ? 0 : Math.max(sentAt.peekLast() + Relays.EVERY_MS, sentAt.size() < Relays.PER_MINUTE ? 0 : sentAt.peekFirst() + Relays.MINUTE_MS) - now;
            if (wait > 0) {
                pumping = true;
                due.after(wait, () -> { pumping = false; pump(); });
                return;
            }
            Sending next = queue.poll();
            if (next.told || next.way.closed || next.until <= now) { pump(); return; }
            Event event = next.event();
            sentAt.add(now);
            unanswered.put(event.id, next);
            say(event.text);
            due.after(ANSWER_MS, () -> { if (unanswered.remove(event.id) != null) next.took(); }); // many a relay says nothing; its line stood until here
            pump();
        }

        private void say(String text) { if (out != null) out.say(text); }

        /** A line silent for `ms` is asked, and one that does not answer within 10 s is over. */
        void prove(long ms) {
            WebSocketClient asked = socket;
            if (asked == null || due.time.elapsed() - heardAt < ms) return;
            long before = asked.lastFrameAt();
            due.io(() -> { try { asked.ping(); } catch (IOException | RuntimeException gone) { asked.kill(); } });
            due.after(PING_ANSWER_MS, () -> {
                if (socket != asked) return;
                if (asked.lastFrameAt() == before) ended(run);
                else heardAt = due.time.elapsed();
            });
        }

        void heard(String text) {
            heardAt = due.time.elapsed();
            List<Object> said;
            try { said = Strict.list(Strict.read(text)); } catch (IllegalArgumentException none) { said = null; }
            if (said == null || said.size() < 2) { junk(text.length()); return; }
            Object what = said.get(0);
            if ("EVENT".equals(what) && said.size() > 2) { if (!event(Strict.object(said.get(2)))) junk(text.length()); }
            else if ("EOSE".equals(what)) standing();
            else if ("CLOSED".equals(what)) {
                refused();
            } else if ("NOTICE".equals(what)) {
                complained = !stands; // a greeting, or its no: what answers what was asked decides
                junk(text.length());
            } else if ("OK".equals(what) && said.size() > 2) {
                Sending sending = unanswered.remove(said.get(1));
                if (sending == null) return;
                if (!Boolean.FALSE.equals(said.get(2))) { sending.took(); return; }
                String why = said.size() > 3 && said.get(3) instanceof String ? ((String) said.get(3)).toLowerCase(Locale.ROOT) : "";
                if (why.startsWith("duplicate")) { sending.took(); return; }
                if (why.contains("created") || why.contains("timestamp") || why.contains("future") || why.contains("too old") || why.contains("clock")) clock.check();
                refusesUntil = due.time.elapsed() + REFUSED_MS;
                sending.failed();
                while (!queue.isEmpty()) queue.poll().failed();
            }
        }

        /** Refused here: the inbox goes to the next one, and comes back later each time. The line itself stays for what is sent. */
        private void refused() {
            refused = true;
            cool();
            subscribed = "";
            stands = false;
            topics = new HashSet<>();
            arrange();
        }

        /** A relay that keeps sending what nobody asked for costs a phone's data: it is left alone for as long as one can be. */
        private void junk(int size) {
            minute(due.time.elapsed());
            junk += size;
            if (junk < JUNK) return;
            drop();
            cooled = 10;
            cool();
            again();
            arrange();
        }

        /** False: not for this phone. */
        private boolean event(Map<String, Object> event) {
            if (event == null || !(event.get("content") instanceof String)) return false;
            String topic = null;
            List<Object> tags = Strict.list(event.get("tags"));
            if (tags != null) for (Object value : tags) {
                List<Object> tag = Strict.list(value);
                if (tag != null && tag.size() > 1 && "p".equals(tag.get(0)) && heardBy.containsKey(tag.get(1))) { topic = (String) tag.get(1); break; }
            }
            if (topic == null) return false;
            if (flood(topic)) return true;
            String content = (String) event.get("content");
            if (content.length() > Roots.CHARS[Roots.CHARS.length - 1]) return true; // no junk: whoever knows a topic could end the line with it
            for (Object[] by : heardBy.get(topic)) {
                byte[] json = Roots.open(((Way) by[1]).seal, content);
                if (json != null) ((Inbox) by[0]).heard((Way) by[1], json);
            }
            return true;
        }

        private void minute(long now) {
            if (now - minute >= Relays.MINUTE_MS) {
                junk = 0;
                if (now - minute >= 2 * Relays.MINUTE_MS) floods.clear();
                else floods.keySet().retainAll(flooding);
                minute = now;
                counts.clear();
                flooding.clear();
            }
        }

        private boolean flood(String topic) {
            long now = due.time.elapsed();
            minute(now);
            int count = counts.merge(topic, 1, Integer::sum);
            Way way = (Way) heardBy.get(topic).get(0)[1];
            if (count == Relays.FLOOD + 1 && flooding.add(way) && floods.merge(way, 1, Integer::sum) >= FLOODED) {
                floods.remove(way);
                if (way.open) muted.put(way, now + COOL_MOST_MS);
                else leftUntil = now + COOL_MOST_MS;
                due.after(COOL_MOST_MS, Lines.this::arrange);
                arrange();
            }
            return count > Relays.OPENED;
        }

        /** The connection `which` is over, or did not come about. */
        void ended(int which) {
            if (which != run || dialing) return;
            boolean good = !refused && due.time.elapsed() - openedAt >= Relays.MINUTE_MS;
            drop();
            if (good) { cooled = 0; keep(); } // at once again, once
            else { cool(); again(); }
            arrange();
        }

        private void fell() {
            if (++lost >= LOST) {
                waitUntil = due.time.elapsed() + Math.min(LOST_MOST_MS, LOST_MS * (lost / LOST));
                due.after(waitUntil - due.time.elapsed(), Lines.this::arrange);
            }
            cool();
            again();
            arrange();
        }

        /** Sent and not answered: again on this relay's next line. Who has it already knows its `m`. */
        void keep() {
            List<Sending> open = new ArrayList<>(unanswered.values());
            unanswered.clear();
            for (int i = open.size() - 1; i >= 0; i--) queue.addFirst(open.get(i));
        }

        /** What waited here goes to the next relay of its order. */
        private void again() {
            List<Sending> all = new ArrayList<>(unanswered.values());
            all.addAll(queue);
            unanswered.clear();
            queue.clear();
            for (Sending sending : all) sending.failed();
        }

        private void cool() {
            long ms = Math.min(COOL_MOST_MS, COOL_MS << Math.min(cooled, 10));
            // Without any line that stands the phone may be offline itself, which says nothing about this relay.
            boolean any = false;
            for (Line line : lines.values()) any |= line.stands;
            if (any) cooled++;
            coolUntil = due.time.elapsed() + ms;
            due.after(ms, Lines.this::arrange);
        }

        void drop() {
            WebSocketClient old = socket;
            run++;
            socket = null;
            out = null;
            dialing = false;
            stands = false;
            subscribed = "";
            if (old != null) due.io(old::close);
        }
    }

    /** What goes out on one connection, in order, on a thread that may wait: a line that hangs must not hold the others. */
    private final class Out {
        private final WebSocketClient to;
        private final ArrayDeque<String> texts = new ArrayDeque<>();
        private boolean writing;
        Out(WebSocketClient to) { this.to = to; }

        synchronized void say(String text) {
            texts.add(text);
            if (writing) return;
            writing = due.io(this::write);
            if (!writing) to.kill();
        }

        private synchronized String next() {
            String next = texts.poll();
            writing = next != null;
            return next;
        }

        private void write() {
            for (String next = next(); next != null; next = next()) {
                try { to.sendText(next); } catch (IOException | RuntimeException gone) { to.kill(); }
            }
        }
    }

    /** What one connection says, brought to Due's thread. */
    private final class Heard implements WebSocketClient.Listener {
        private final Line line;
        private final int run;
        Heard(Line line, int run) { this.line = line; this.run = run; }
        @Override public void text(String text) { due.post(() -> { if (line.run == run) line.heard(text); }); }
        @Override public void binary(byte[] data) { /* no relay sends any */ }
        @Override public void pinged() { due.post(() -> { if (line.run == run) line.heardAt = due.time.elapsed(); passing(); }); }
        @Override public void closed(String reason) { due.post(() -> line.ended(run)); }
    }

    private long passedAt;

    /** A relay's ping woke the phone: the other lines are looked at in the same moment, so none of them needs a wake of its own. */
    private void passing() {
        long now = due.time.elapsed();
        if (now - passedAt < LOOK_MS) return;
        passedAt = now;
        for (Line line : new ArrayList<>(lines.values())) line.prove(SILENT_MS);
        arrange();
    }
}
