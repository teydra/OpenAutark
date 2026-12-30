// Owns: My ID in the running app, as the desktop's runtime/person/service.ts: when this phone speaks for its record, what starts and ends its
// connections, and the answers to the page. One of these from the start of My ID to its stop, on My ID's one thread (Loop) alone.
// - A key that does not open now is not a lost key: it is tried again after SEALED_MS, then every BUSY_MS, and nothing is written meanwhile.
//   A copied one is tried again only when the phone wakes; the person decides. A press goes on without the key of a My ID only with `instead`,
//   and tries it once more first.
// - One change at a time: what the person presses waits for the change before it and is told how it ended.
// - Out of the list: it tells nothing more and lets nobody in, but the line with its last word stays until the other side has it (Links.end).
// - A phone that left comes to rest: it speaks only while somebody does not know it yet, and for Acts.TELLS_MS at most. Then nothing of it
//   stays open, and a later start opens nothing.
// - Joining: the last press counts. Whoever is in a My ID leaves it only with `instead`. While a request runs the key stays with it, also when
//   the lines of the old My ID end; and a word that went out is followed up at every start and with every new network.
// - Letting in: only digits typed by a finger on this screen, for the entry the page was at. Whoever calls says so, and it is not taken for granted.
// - What goes wrong here ends here. The companies on this phone never hear of it.
// Never: a first device without the person's press; a key, digit or name in a log; a rule of joining (JoinRun, JoinRequest, Desk).
package com.teydralab.autark.android.person;

import java.io.File;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Consumer;
import java.util.function.DoubleSupplier;
import java.util.function.LongSupplier;
import java.util.function.Supplier;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import com.teydralab.autark.android.relay.Pipe;
import com.teydralab.autark.android.relay.ProofV2;
import com.teydralab.autark.android.relay.find.Qr;

public final class MyIdService {
    static final long BUSY_MS = 30_000;
    static final long SEALED_MS = 5_000;
    /** So many looks, LEAVE_MS apart, a leaving waits for the others to know of it. Counted, so that no clock can hold it. */
    static final int LEAVE_LOOKS = 50;
    static final long LEAVE_MS = 100;
    /** So often a phone that left looks whether its time is over, while it reaches nobody. */
    static final long TOLD_MS = 3_600_000;

    /** What this phone knows beside My ID. */
    public interface Host {
        Notes.Card card();
        int companies();
        /** The page has something new to show. */
        void changed();
        /** A new device asks ("pc", "phone", or "both" for a shared notice); null: take the notice away. */
        default void ring(String kind) {}
        /** The keys of the companies on this phone. */
        default Collection<String> held() { return Collections.emptyList(); }
        /** Another device gave this company for the key of `seed` and the number `ref`: checks the grant and stores it beside the others. `stored` hears its id here, or null, once and on any thread. */
        default void store(Object grant, String company, byte[] seed, String ref, Consumer<String> stored) { stored.accept(null); }
        /** The PC this phone is linked to now, and its line; null: none. */
        default Pc pc() { return null; }
        /** The keys of this person's companies on this phone; null: one of them has none that is known. */
        default Collection<String> mine() { return null; }
        /** Who the person is, as another of their devices says. `picture`: the one of its digest, or null while it is not here. True: it is wanted. */
        default boolean person(Profile said, String picture) { return false; }
        /** What the person is called, for their friends; null: nobody said. */
        default String myName() { return null; }
        /** For the page as it is: {t: 'myId.friends' | 'myId.friendLine' | 'myId.friendCall', ...}. */
        default void friends(Map<String, Object> event) {}
        /** For whoever does not see the page (FriendDesk.Host.notice). */
        default void friendNotice(String kind, String friend, String name, String text) {}
        /** What another of this person's devices says of its clipboard. */
        default void clip(Object body) {}
    }

    public interface Pc {
        /** Null: not known. */
        String name();
        /** `answer` hears once, on any thread, or never. */
        void call(String method, Map<String, Object> params, PageLink.Answer answer);
    }

    /** One notification for all requests. Its words must still fit if either device withdraws. */
    public static String noticeTitle(String kind) {
        if (Notes.Card.PC.equals(kind)) return "A new PC wants to join";
        if (Notes.Card.PHONE.equals(kind)) return "A new phone wants to join";
        return "A new device wants to join";
    }

    /** Hears once how it ended. */
    public interface Answer {
        void is(Map<String, Object> answer);
        void no(PersonError why);
    }

    private interface Work { void run(Turn turn); }

    private static final class Turn {
        final Work work;
        final Consumer<PersonError> no;
        Turn(Work work, Consumer<PersonError> no) { this.work = work; this.no = no; }
    }

    /** In no My ID, so without a friend: the app then need not stay reachable for them. */
    private static final Map<String, Object> NO_FRIENDS = Json.map("t", "myId.friends", "state", FriendDesk.nobody());

    private final Parts parts;
    private final LongSupplier clock;
    private final Timers timers;
    private final Chance chance;
    private final DoubleSupplier random;
    private final Host host;
    private final Meeting.Server server;
    private final Supplier<Net> nets;
    private final byte[][] box = Crypto.x25519Pair();

    private final ArrayDeque<Turn> waiting = new ArrayDeque<>();
    private Turn turn;
    /** Null while this phone is silent. */
    private Open now;
    /** SEALED or COPIED since `sealedAt`; null: the key opens, or nobody tried yet. */
    private PersonStore.Silent sealed;
    private long sealedAt;
    private boolean opened;
    /** So often in a row it could not speak. */
    private int held;
    private Object timer;
    private boolean stopped;
    private final Joining joining;
    private final Joining.Ways joins;
    /** The PC this phone is linked to. */
    private final Linked linked;
    /** The companies on this person's other devices. */
    private final TheirCompanies theirs;
    /** It has the key for a request to join, and no lines. */
    private Speaker joiner;
    /** Whom this phone asks, and whether the person said that it may leave its My ID for that one. */
    private JoinRequest.To to;
    private boolean instead;
    /** So often somebody pressed join, again or cancel. */
    private int asked;

    /** `nets`: a new own network for every start of the connections; null in it: there is none. */
    MyIdService(Parts parts, LongSupplier clock, Timers timers, Chance chance, DoubleSupplier random, Host host, Meeting.Server server, Supplier<Net> nets) {
        this(parts, clock, timers, chance, random, host, server, nets, Joining.Doors.NONE);
    }

    /** `doors`: how devices find each other without the server. */
    MyIdService(Parts parts, LongSupplier clock, Timers timers, Chance chance, DoubleSupplier random, Host host, Meeting.Server server, Supplier<Net> nets, Joining.Doors doors) {
        this.parts = parts;
        this.clock = clock;
        this.timers = timers;
        this.chance = chance;
        this.random = random;
        this.host = host;
        this.server = server;
        this.nets = nets;
        this.joins = new Joining.Ways(server, nets, timers, chance, random, doors);
        this.joining = new Joining(parts, clock, joins, new Joins());
        this.theirs = new TheirCompanies(parts.companies, new Mine(), timers, clock);
        this.linked = new Linked(new Beside(), timers);
        parts.notes.hold(timers, new Missed.Healing() {
            @Override public void sure() { look(); }
            @Override public void written() { if (now == null) host.changed(); else now.noted(); }
        });
    }

    /** Nothing on the screen waits for it. */
    public void start() { next(turn -> { begin(); ended(turn); }, failed -> later(BUSY_MS)); }

    /** For good. What waits is told so, the connections end and the key is given back. */
    public void stop() {
        if (stopped) return;
        stopped = true;
        linked.stop();
        asked++;
        if (timer != null) timers.clear(timer);
        timer = null;
        List<Turn> left = new ArrayList<>(waiting);
        if (turn != null) left.add(0, turn);
        turn = null;
        waiting.clear();
        try { joining.run.stop(); quiet(false); let(); } finally { try { parts.notes.rest(); } finally { for (Turn one : left) one.no.accept(closing()); } }
    }

    /** The phone woke, or its network changed. */
    public void wake() {
        boolean out = out();
        if (!out) joining.run.wake();
        if (now == null || out) start();
        if (now == null) return;
        if (now.looks != null) { // the clock may have gone on while the timers slept
            told(now, true);
            if (now == null) return;
        }
        now.meeting.wake();
        if (now.near != null) now.near.refresh();
        now.links.probe();
        now.links.wake();
        joining.wake();
    }

    /** The line to a PC of a company on this phone is there. */
    public void linked() { if (!stopped) linked.wake(); }

    /** Its word to join went out, and no list came yet. */
    private boolean out() { try { return look().joinsBy != null; } catch (RuntimeException notNow) { return false; } }

    /** This phone has another name now: its others hear it. */
    public void renamed() { if (now != null) spread(now); }

    /** The answer to myId.get, without digits. */
    public void get(Answer answer) { get(false, answer); }

    /** `digits`: for the page that shows them. */
    public void get(boolean digits, Answer answer) {
        Map<String, Object> view;
        try {
            if (sealed == PersonStore.Silent.SEALED && joiner == null && Math.abs(clock.getAsLong() - sealedAt) > SEALED_MS) start(); // the page opened: try again
            view = view(digits);
        } catch (RuntimeException failed) { answer.no(said(failed)); return; }
        answer.is(view);
    }

    /** Who would go with this device: only it let them in. */
    public List<Object> falls(String key) { return new View(look(), parts.notes.read(), host.card()).falls(key); }

    /** "Yes, this is my first device", or with `instead` a new My ID in the place of the present one. */
    public void first(boolean instead, Answer answer) {
        next(turn -> {
            if (joining.run.busy()) Acts.leavesFirst(look(), sealed, instead, joining.run.bound()); // what is refused ends no request
            joining.run.cancel();
            boolean silent = now == null;
            if (sealed != null) try { begin(); } catch (RuntimeException failed) { later(BUSY_MS); throw failed; } // a key that opens now is kept
            boolean leaves = Acts.leavesFirst(look(), sealed, instead, false);
            joining.run.stop(); // the My ID that begins now takes the place of the one it asked for
            if (leaves) leave(turn, silent, () -> begins(turn, answer));
            else begins(turn, answer);
        }, answer::no);
    }

    /** This phone asks to join the My ID that was typed (`number`) or scanned (`url`), one of the two: {ok: true} at once. The digits and the
     *  rest show in `get`. */
    public void join(String number, String url, boolean instead, Answer answer) {
        Qr qr = url == null ? null : Qr.read(url.trim());
        ScanCode code = url == null || qr != null ? null : ScanCode.read(url.trim());
        String typed = number == null ? "" : number.replaceAll("[\\s-]", "");
        if (url != null && code == null && (qr == null || !qr.want.equals(ProofV2.DEVICE))) { answer.no(new PersonError("bad_request", "This is not the code of a My ID. On your other device, open My ID and use the code there.")); return; }
        if (qr != null && !joining.asks()) { answer.no(new PersonError("unavailable", "This phone cannot use the code right now. Type the My ID of your other device.")); return; }
        if (url == null && !PersonProof.isNumber(typed)) { answer.no(new PersonError("bad_request", "This is no My ID. Look at the nine digits on your other device again.")); return; }
        JoinRequest.To to = qr != null ? JoinRequest.To.qr(qr) : code == null ? JoinRequest.To.number(typed) : JoinRequest.To.code(code);
        pressed(answer, () -> {
            // The old key may open again at this press. Speak with it even when the person did not agree to leave.
            if (sealed != null && !joining.run.busy()) begin();
            Look look = look();
            if (look.is == Look.Is.NEWER) throw new RecordError(RecordError.Unusable.NEWER);
            PersonError no = stays(look, to, instead);
            if (no != null) throw no;
            this.to = to;
            this.instead = instead;
            joining.run.start(to);
        });
    }

    /** "New numbers", or once more for a list that never came. */
    public void joinAgain(Answer answer) {
        pressed(answer, () -> {
            Look look = look();
            if (look.joinsBy != null) resumes(look); else joining.run.again();
        });
    }

    /** Ends the request of this phone, also one that waits for its turn. */
    public void joinCancel() {
        asked++;
        joining.run.cancel();
    }

    /** Lets the new device in that shows these four digits, or two in an older version: {ok: true, device}, or {no: "no-match" | "two" |
     *  "full" | "none" | "scan", left?: how many tries are left}.
     *  `here`: a finger typed them on this screen; what cannot say so brings no digits. `group`: the entry the page was at; null: the present one. */
    public void enter(String digits, String group, boolean here, Answer answer) {
        String typed = digits == null ? "" : digits.trim();
        if (!here) { answer.no(new PersonError("forbidden", "Only you can do this, in Autark on this phone.")); return; }
        if (!typed.matches("[0-9]{4}|[0-9]{2}")) { answer.no(new PersonError("bad_request", "Type the digits your new device shows.")); return; }
        String at = group == null ? joining.group() : group;
        next(turn -> {
            if (now == null && look().is == Look.Is.IN) speak(lock(false));
            ended(turn); // the entry has a line of its own (Desk), and it can wait there for minutes
            if (Objects.equals(at, joining.group())) joining.enter(typed, new Entering(answer));
            else answer.is(Json.map("no", Desk.No.NONE.word));
        }, answer::no);
    }

    private static final class Entering implements Desk.Then {
        private final Answer answer;
        Entering(Answer answer) { this.answer = answer; }
        @Override public void entered(Desk.Entered now) {
            String device = now.name != null ? now.name : Notes.Card.PC.equals(now.kind) ? "PC" : "Phone";
            Map<String, Object> said = now.no == null ? Json.map("ok", true, "device", device) : Json.map("no", now.no.word);
            if (now.left != null) said.put("left", now.left);
            answer.is(said);
        }
        @Override public void refused(PersonError why) { answer.no(why); }
    }

    /** Whether the device that came with the copied link (`asking.tap`) is the person's own. The answer is that of `enter`. */
    public void own(String id, boolean yes, boolean here, Answer answer) {
        if (!here) { answer.no(new PersonError("forbidden", "Only you can do this, in Autark on this phone.")); return; }
        next(turn -> { ended(turn); joining.answer(id, yes, new Entering(answer)); }, answer::no);
    }

    /** Takes back digits that still wait (`entry.waiting`). */
    public void cancelEntry(String waiting) { joining.cancelEntry(waiting); }

    /** "Not yours?": ends every request that waits here. */
    public void decline() { joining.decline(); }

    /** The page comes from an app that knows two digits alone: this phone then asks as such an app does. A scan needs no digits. */
    public void pageIsOlder(boolean older) { joining.older = older; }

    /** The nine digits; null: none yet. */
    public String number() { return joining.number(); }
    /** What the QR code says; null: there is no number yet. */
    public String openCode() { return joining.openCode(); }
    /** The link to copy as text; null: there is none. Who comes with it needs a yes here (`own`). */
    public String link() { return joining.link(); }
    public void codeClosed() { joining.codeClosed(); }

    /** One call of the People screen (`FRIEND_CALLS` of the desktop's shared/model/friends.ts). */
    public void friend(String call, Map<String, Object> params, Answer answer) {
        guarded(answer, () -> {
            boolean in = now != null && look().is == Look.Is.IN;
            if (in && now.friends != null) { now.friends.call(call, params, answer); return; }
            if (call.equals("friends") && !in) answer.is(FriendDesk.nobody());
            else if (call.equals("friendCodeOff")) answer.is(Json.map());
            else answer.no(new PersonError("unavailable", in ? "Your friends cannot be read right now. Try again in a moment." : "This phone needs a My ID first."));
        });
    }

    /** What was pressed after it takes its place, also while it waits for its turn. */
    private void pressed(Answer answer, Runnable work) {
        int mine = ++asked;
        next(turn -> {
            if (mine == asked) work.run();
            ended(turn);
            answer.is(Json.map("ok", true));
        }, answer::no);
    }

    /** Why this phone stays in its My ID; null: it is in none, or leaves it for `to`. */
    private PersonError stays(Look look, JoinRequest.To to, boolean instead) {
        if (look.is != Look.Is.IN) return null;
        if (sealed == null) return Joining.staysIn(look, to, instead);
        if (instead) return null; // the person saw that there is one
        return sealed == PersonStore.Silent.SEALED ? PersonError.shut() : PersonError.refuse("This phone already has a My ID.");
    }

    private void resumes(Look look) { joining.run.resume(look.joins, look.joinsRoot, look.joinsBy); }

    /** Takes a device out: {ok: true}, or {no: "changed" | "full"} (Acts.remove). */
    public void remove(String key, List<String> mine, List<String> asked, Answer answer) {
        next(turn -> {
            if (look().is != Look.Is.IN) throw new PersonError("not_found", "This device is not in your list any more.");
            if (now == null) speak(lock(false));
            Speaker.NotRemoved why = new Acts(now.speaker, parts.notes).remove(key, mine, asked);
            if (why == null) { spread(now); host.changed(); }
            ended(turn);
            answer.is(why == null ? Json.map("ok", true) : Json.map("no", why == Speaker.NotRemoved.FULL ? "full" : "changed"));
        }, answer::no);
    }

    // ------------------------------------------------------------------ one change at a time

    private void next(Work work, Consumer<PersonError> no) {
        if (stopped) { no.accept(closing()); return; }
        waiting.add(new Turn(work, no));
        if (turn == null) timers.set(this::follow, 0);
    }

    private void follow() {
        if (stopped || turn != null || waiting.isEmpty()) return;
        Turn one = turn = waiting.remove();
        step(one, () -> one.work.run(one));
    }

    /** A piece of the change under way. One that throws ends the change. */
    private void step(Turn one, Runnable piece) {
        if (turn != one) return;
        try { piece.run(); } catch (RuntimeException failed) {
            if (turn != one) throw failed; // it had ended: whoever got the answer threw
            ended(one);
            one.no.accept(said(failed));
        }
    }

    private void ended(Turn one) {
        if (turn != one) return;
        turn = null;
        if (!waiting.isEmpty()) timers.set(this::follow, 0);
    }

    private static PersonError closing() { return new PersonError("unavailable", "Autark is closing."); }

    private static PersonError said(RuntimeException failed) {
        return failed instanceof PersonError ? (PersonError) failed : new PersonError("unavailable", "The list of your devices cannot be read right now.");
    }

    // ------------------------------------------------------------------ who speaks

    private Look look() { return parts.store.look(); }

    /** What this phone is decides whether it speaks at all. */
    private void begin() {
        Look look = look();
        boolean joins = look.joinsBy != null; // its word went out, and no list came
        if (now != null || joiner != null) {
            if (joins) resumes(look);
            return;
        }
        try { Acts.mend(look, parts.notes); } catch (RuntimeException notNow) { /* at the next start; it only tells the page more */ }
        Acts.Start start = Acts.start(look, parts.notes, clock.getAsLong());
        if (start == Acts.Start.QUIET) {
            if (sealed != null) { sealed = null; host.changed(); } // what it is now needs no key
            return;
        }
        // A silent key in a list stays silent. Once the word of a new one is out, that one is waited for, and the old one is not in its way.
        PersonStore.Speaking speaking = parts.store.speak(joins, joins);
        if (speaking.speaker != null) {
            if (!speaking.speaker.isSilent() && (look.is == Look.Is.IN || look.is == Look.Is.LEFT)) speak(speaking.speaker);
            else holds(speaking.speaker, look);
            if (joins) resumes(look);
            return;
        }
        PersonStore.Silent before = sealed;
        boolean same = opened;
        opened = true;
        if (speaking.why != PersonStore.Silent.BUSY) { sealed = speaking.why; sealedAt = clock.getAsLong(); }
        if (speaking.why != PersonStore.Silent.COPIED) later(held++ > 0 ? BUSY_MS : SEALED_MS);
        if (!same || sealed != before) host.changed();
    }

    /** It has the key and no lines. A silent one goes on saying why until a new one takes its place. */
    private void holds(Speaker speaker, Look look) {
        opened = true;
        if (look.is != Look.Is.IN || !speaker.isSilent()) sealed = null;
        else if (sealed == null) { sealed = PersonStore.Silent.SEALED; sealedAt = clock.getAsLong(); }
        joiner = speaker;
    }

    /** Gives the key back that a request had. */
    private void let() {
        Speaker was = joiner;
        joiner = null;
        if (was != null) was.release();
    }

    /** Who signs for the request to join. `resumes`: its word is out, and the key that gave it is waited for. */
    private Speaker forJoining(boolean resumes) {
        if (stopped) throw closing();
        if (now != null) return now.speaker;
        if (joiner != null) return joiner;
        Speaker speaker = parts.store.speak(true, resumes).speaker;
        if (speaker == null) throw PersonError.shut();
        Look look;
        try {
            look = look();
            if (look.is == Look.Is.LOST || look.is == Look.Is.DAMAGED) speaker.startOver();
        } catch (RuntimeException failed) { speaker.release(); throw failed; }
        if (look.is != Look.Is.IN || speaker.isSilent()) holds(speaker, look);
        else speak(speaker); // the key opens again: it speaks for the My ID it is in, and leaves that one like any other
        PersonError no = resumes ? null : stays(look, to, instead);
        if (no != null) throw no;
        return speaker;
    }

    private Speaker lock(boolean anew) {
        Speaker speaker = parts.store.speak(anew).speaker;
        if (speaker == null) throw PersonError.shut();
        return speaker;
    }

    private void begins(Turn turn, Answer answer) {
        try {
            quiet(false);
            let();
            Speaker speaker = lock(true);
            try { Acts.begin(speaker, look()); } catch (RuntimeException failed) { speaker.release(); throw failed; }
            speak(speaker);
        } catch (RuntimeException failed) { later(BUSY_MS); throw failed; } // whatever it is now has to speak again
        Map<String, Object> view = view(false);
        ended(turn);
        answer.is(view);
    }

    /** This phone leaves its list and gives the others a moment to hear it. Whom it does not reach now hears it later (Acts.start),
     *  but not once this phone is in another My ID: its key in the old one is gone then.
     *  `silent`: until this press it did not speak, so no line can stand yet and it waits for all of them, not only for those online. */
    private void leave(Turn turn, boolean silent, Runnable then) {
        if (now == null) speak(lock(false));
        Acts acts = new Acts(now.speaker, parts.notes);
        String id = acts.leave();
        joining.close();
        List<String> there = new ArrayList<>();
        for (Whom.Pin pin : now.links.pins()) if (silent || now.links.online(pin.pub)) there.add(pin.pub);
        spread(now);
        host.changed();
        known(turn, acts, id, there, silent, LEAVE_LOOKS, then);
    }

    private void known(Turn turn, Acts acts, String id, List<String> there, boolean silent, int looks, Runnable then) {
        if (looks == 0 || acts.known(id, there, key -> now != null && (silent || now.links.online(key)))) { then.run(); return; }
        timers.set(() -> step(turn, () -> known(turn, acts, id, there, silent, looks - 1, then)), LEAVE_MS);
    }

    private void speak(Speaker speaker) {
        sealed = null;
        opened = true;
        held = 0;
        try { now = new Open(speaker); now.open(); } catch (RuntimeException failed) {
            if (now == null) speaker.release(); else quiet(false);
            throw failed;
        }
        told(now, false);
        theirs();
        host.changed();
    }

    /** `keep`: the key stays with whoever calls. A request that runs keeps it too. */
    private void quiet(boolean keep) {
        joining.close();
        Open was = now;
        now = null;
        theirs.lines(null);
        if (was == null) return;
        try { was.stop(); } finally {
            if (!keep && joining.run.busy()) joiner = was.speaker;
            else if (!keep) was.speaker.release();
        }
    }

    private void later(long ms) {
        if (stopped) return;
        if (timer != null) timers.clear(timer);
        timer = timers.set(() -> { timer = null; start(); }, ms);
    }

    /** What stands to the other devices may be another one now. Out of the list nothing of theirs stays here. */
    private void theirs() {
        if (now == null) return;
        try {
            Look look = look();
            if (look.is != Look.Is.IN) { theirs.end(); return; }
            if (lines == null || lines.open != now) theirs.lines(lines = new TheirLines(now)); else theirs.look();
        } catch (RuntimeException notNow) { /* the record cannot be read now: the next line or list says it again */ }
    }

    private TheirLines lines;

    private final class TheirLines implements TheirCompanies.Lines {
        final Open open;
        TheirLines(Open open) { this.open = open; }
        @Override public String root() { return look().root; }
        @Override public String me() { return look().me; }
        @Override public Collection<String> others() {
            Look look = look();
            List<String> others = new ArrayList<>(look.list.standing().in);
            others.remove(look.me);
            return others;
        }
        @Override public Object line(String peer) { return open.links.line(peer); }
        @Override public boolean say(Object line, Map<String, Object> message) { return ((Line) line).further(message); }
        @Override public void close(String peer) { Line line = open.links.line(peer); if (line != null) line.close(); }
        @Override public String name(String peer) { Notes.Card card = parts.notes.read().cards.get(peer); return card == null ? "" : card.name; }
        @Override public String sign(byte[] text) { return open.speaker.sign(text, Speaker.As.NOW); }
    }

    private final class Mine implements TheirCompanies.Here {
        @Override public Collection<String> held() { return host.held(); }
        @Override public String name() { return host.card().name; }
        @Override public void store(Object grant, String company, byte[] seed, String ref, Consumer<String> stored) { host.store(grant, company, seed, ref, id -> timers.set(() -> stored.accept(id), 0)); }
        @Override public void changed() { host.changed(); }
        @Override public boolean person(Profile said, String picture) { return host.person(said, picture); }
    }

    /** The shared clipboard's word to every other device of this person that has a line now; answers how many it reached. */
    public int clip(Object body) {
        Open open = now;
        if (open == null) return 0;
        Look look = look();
        if (look.is != Look.Is.IN) return 0;
        int reached = 0;
        for (String peer : look.list.standing().in) {
            Line line = peer.equals(look.me) ? null : open.links.line(peer);
            if (line != null && line.further(Json.map("t", "clip", "v", 1, "b", body))) reached++;
        }
        return reached;
    }

    /** What is on this person's other devices: {rows, older, loads}. */
    public Map<String, Object> companies() { return theirs.companies(); }

    /** "Add to this device", pressed here: {ok, id}, {reason, on, ...}, or {going} while it runs (`loading` says the end). */
    public void load(String company, Answer answer) {
        guarded(answer, () -> {
            if (now != null) { now.links.probe(); now.links.wake(); } // a line that died without a word must not take the tap
            theirs.load(company, answer);
        });
    }

    public void loading(String company, Answer answer) { guarded(answer, () -> theirs.loading(company, answer)); }

    /** "New company" on one of this person's PCs, pressed here; it ends as load does. making: its end, {going, name} or {idle}. */
    public void make(String name, Answer answer) { guarded(answer, () -> theirs.made.make(name, answer)); }

    public void making(Answer answer) { guarded(answer, () -> theirs.made.making(answer)); }

    private static void guarded(Answer answer, Runnable work) { try { work.run(); } catch (RuntimeException failed) { answer.no(said(failed)); } }

    /** Whoever calls this goes on first. Not at all once this phone speaks anew or not any more. */
    private void soon(Open open, long ms, Runnable work) { timers.set(() -> { if (now == open) work.run(); }, ms); }

    /** The list is another one: everybody hears it. What cannot be read now is told in a moment. */
    private void spread(Open open) {
        try { open.links.tell(); open.meeting.refresh(); open.follow(); joining.listed(); if (open.friends != null) open.friends.listed(); } catch (RuntimeException notNow) { soon(open, SEALED_MS, () -> spread(open)); }
        told(open, false);
    }

    /** A phone that left ends its connections as soon as nobody is left to tell. `ends`: now; else whoever calls this goes on first. */
    private void told(Open open, boolean ends) {
        if (open.looks != null) timers.clear(open.looks);
        open.looks = null;
        long ms;
        try {
            Look look = look();
            if (look.is != Look.Is.LEFT) return;
            ms = Math.min(TOLD_MS, Acts.tellsFor(look, parts.notes.read(), clock.getAsLong()));
        } catch (RuntimeException notNow) { ms = SEALED_MS; } // the record cannot be read at the moment
        if (ms == 0 && ends) { quiet(false); host.changed(); return; }
        open.looks = timers.set(() -> { open.looks = null; if (now == open) told(open, true); }, ms);
    }

    private Map<String, Object> view(boolean digits) {
        View.Now is = new View.Now();
        Open open = now;
        is.companies = host.companies();
        is.silent = sealed;
        is.opened = opened;
        is.waits = open == null ? View.SOON : open.meeting.waits();
        if (open != null) is.online = open.links::online;
        is.asking = joining.asking();
        is.quiet = joining.quiet();
        is.group = joining.group();
        is.number = joining.number();
        is.waiting = joining.waits();
        is.checking = joining.checking();
        is.joining = joining.run.state();
        is.digits = digits;
        Look look = look();
        is.from = linked.from();
        is.twin = look.is == Look.Is.IN ? linked.twin(look.root) : null;
        return new View(look, parts.notes.read(), host.card()).of(is);
    }

    private final class Beside implements Linked.Host {
        @Override public Host phone() { return host; }
        @Override public Look look() { return MyIdService.this.look(); }
        /** After what the person pressed: that counts, and then there may be nothing left to join. */
        @Override public void join(String root, String by, JoinRun.Knows knows) {
            next(turn -> {
                Look look = look();
                if (look.is == Look.Is.NONE && look.joinsBy == null && !joining.run.busy()) joining.run.known(root, by, knows);
                ended(turn);
            }, failed -> {});
        }
    }

    /** What a request to join, and the rounds after it, need of this phone. */
    private final class Joins implements Joining.Host {
        @Override public Notes.Card card() { return host.card(); }
        @Override public Speaker speaker(boolean resumes) { return forJoining(resumes); }
        /** In a turn of its own. Without lines there is nothing to sign with: its key in that My ID is silent. */
        @Override public void leave(Consumer<RuntimeException> then) {
            next(turn -> {
                Runnable left = () -> { ended(turn); then.accept(null); };
                if (now == null || look().is != Look.Is.IN) left.run();
                else MyIdService.this.leave(turn, false, left);
            }, then::accept);
        }
        @Override public void came() {
            Speaker speaker = now != null ? now.speaker : joiner;
            joiner = null;
            quiet(true);
            try { speak(speaker); } catch (RuntimeException failed) { later(BUSY_MS); throw failed; }
        }
        @Override public void idle() {
            if (joiner == null) return;
            let();
            try {
                Look look = look();
                if (look.joinsBy == null && Acts.start(look, parts.notes, clock.getAsLong()) != Acts.Start.QUIET) start(); // a look at the old key found it in use
            } catch (RuntimeException notNow) { later(BUSY_MS); }
        }
        @Override public void listChanged() {
            Open open = now;
            if (open == null) return;
            open.listed();
            if (now == open) open.links.wake();
            host.changed();
        }
        @Override public void changed() { host.changed(); }
        @Override public void ring(String kind) { host.ring(kind); }
    }

    /** This phone speaks: its lines, and the two ways to the others. */
    private final class Open implements Line.Around, Near.Hear {
        final Speaker speaker;
        final Links links;
        final Meeting meeting;
        Near near;
        /** The public relays; null: this process has none, or nobody is in a My ID. */
        FoundOthers found;
        /** Null: in no My ID, or the friends cannot be read now. */
        FriendDesk friends;
        private final List<Links.Way> ways = new ArrayList<>();
        /** The next look of a phone that left (`told`); null: it did not leave. */
        Object looks;

        Open(Speaker speaker) {
            this.speaker = speaker;
            links = new Links(new Line.Deps(parts.store, speaker, parts.notes, clock, this), timers, ways, this::others);
            meeting = new Meeting(server, parts.store, speaker, parts.notes, clock, timers, random, box, new Server());
        }

        void open() {
            Look look = look();
            if (look.is == Look.Is.IN) {
                try { friends = new FriendDesk(parts, new FriendDesk.Me(() -> look().list, speaker, look.root, look.me), joins, clock, new People()); }
                catch (RuntimeException notNow) { friends = null; } // the person's devices go on without them
                joining.open(speaker, meeting, look.root, look.me, this::places, friends == null ? null : friends.meet);
            } else host.friends(NO_FRIENDS);
            if (look.me != null && look.root != null) {
                FoundOthers relays = new FoundOthers(parts, speaker, links, timers, look.me, look.is == Look.Is.IN, () -> { if (now == this) changed(); });
                if (relays.there()) found = relays;
            }
            if (friends != null) posts(look.me);
            if (found != null) ways.add(found::made);
            Net net = look.me == null || look.root == null ? null : nets.get();
            if (net != null) ways.add(near = new Near(net, timers, clock, chance, PersonProof.longOf(look.root), Whom.fingerprintOf(look.me), this));
            if (found != null) ways.add(found::waits);
            ways.add(meeting);
            meeting.start();
            follow();
            links.reach();
        }

        /** Before the relays follow anybody: from then on they carry the friends' messages too. */
        private void posts(String me) {
            FriendPost post = joins.doors.post(me, friends.friends);
            if (post == null && found != null && parts.friends.folder() != null) post = found.post(new File(parts.friends.folder(), FriendTexts.FOLDER), friends.friends);
            try { friends.friends.opens(post == null ? FriendPost.NONE : post); }
            catch (RuntimeException notNow) { /* what is owed goes out at the next start */ }
        }

        private List<String> places() { return near == null ? Collections.emptyList() : near.places(); }

        void stop() {
            if (looks != null) timers.clear(looks);
            looks = null;
            if (friends != null) friends.close();
            try { if (near != null) near.stop(); } finally { try { links.stop(); } finally { try { if (found != null) found.close(); } finally { meeting.stop(); } } }
        }

        private void others() { meeting.refresh(); follow(); }

        /** The relays hear whom Links has now, and to whom a line stands. */
        private void follow() {
            if (found == null) return;
            try { found.follow(); } catch (RuntimeException notNow) { soon(this, SEALED_MS, this::follow); }
        }

        @Override public void further(Line line, Map<?, ?> said) {
            if (now != this) return;
            if ("clip".equals(said.get("t"))) host.clip(said.get("b"));
            else theirs.hears(line.peer, line, said);
        }

        @Override public Notes.Card card() { return host.card(); }
        @Override public void noted() {
            if (looks != null) told(this, false);
            if (now == this) { follow(); theirs(); }
            host.changed();
        }
        /** The list is another one. */
        @Override public void changed() {
            if (now != this) return;
            listed();
            theirs();
            host.changed();
        }

        /** Another device took this one out: it has nothing left to tell and lets nobody in. */
        private void listed() {
            Look look;
            try { look = look(); } catch (RuntimeException notNow) { soon(this, SEALED_MS, this::listed); return; }
            if (look.is != Look.Is.OUT && look.is != Look.Is.FINISHED) { spread(this); return; }
            joining.close();
            if (friends != null) friends.close();
            friends = null;
            host.friends(NO_FRIENDS);
            links.end(look, () -> soon(this, 0, () -> quiet(false)));
        }

        // the own network
        @Override public List<String> known() { return links.known(); }
        @Override public void incoming(Pipe pipe, String address, Consumer<Boolean> proven) { links.answer(pipe, address, proven); }
        @Override public void found(String fp) { links.found(fp); }
        @Override public String number() { return joining.number(); }
        @Override public boolean takeAsk(String address) { return links.takeAsk(address); }
        @Override public Map<String, Object> me() { return joining.me(); }
        @Override public void knock(Desk.Knocked knock) { joining.hear(knock); }
        @Override public void full(String address) { joining.full(address); }

        private final class People implements FriendDesk.Host {
            @Override public String name() { String name = host.myName(); return name == null ? host.card().name : name; }
            @Override public List<String> places() { return Open.this.places(); }
            @Override public JoinFinds.Around near(String number) { return joining.near(number, new ArrayList<>()); }
            @Override public void says(Map<String, Object> event) { host.friends(event); }
            @Override public void notice(String kind, String friend, String name, String text) { host.friendNotice(kind, friend, name, text); }
        }

        private final class Server implements Meeting.Around {
            @Override public List<Whom.Pin> pins() { return links.pins(); }
            @Override public void presence() { links.wake(); }
            @Override public void incoming(Pipe tunnel) { links.answer(tunnel, Knocks.MEETING, proven -> {}); }
            @Override public void changed() { host.changed(); }
            @Override public void ask(ServerTalks.Knock knock) { joining.hear(new Desk.Knocked(knock.talk, knock.e, knock.c, null)); }
            @Override public void full() { joining.full(null); }
            @Override public void reached(boolean at) { joining.reached(at); }
            /** The number is somebody else's: this phone began anew and speaks as that. */
            @Override public void other() {
                soon(Open.this, 0, () -> {
                    quiet(true);
                    try { speak(speaker); } catch (RuntimeException failed) { later(BUSY_MS); }
                });
            }
        }
    }
}
