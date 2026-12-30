// Owns: a pairing request while the connection comes and goes. In a clock of the test's own (RemotePair's `now` and `sleep`,
// RemotePairTest's stand-in as the accepting PC): a break ends no wait before the request's time is over, how the rests grow,
// that an answer which got lost is asked for again, which sentence each end has, and what a phone that slept deeply asks and says. Over FakeWs as the meeting server
// (PairWay): the new connection, the same device looked up again – and no other –, a server that wants fewer requests, and
// Back while the phone has no way to the PC.
// Never: how long the PC keeps a request (the desktop's own tests), or a phone whose network really changes.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;

public final class PairWayTest {
    private static int assertions;
    private static final byte[] COMPANY_SEED = fill(0xc1), PC_SEED = fill(0x22), PHONE_SEED = fill(0x11), OTHER_PC_SEED = fill(0x33);
    private static final String COMPANY = pub(COMPANY_SEED), PC = pub(PC_SEED);
    private static final long NEVER = Long.MAX_VALUE / 2;
    private static final String TOO_OLD = "too old for an account with several companies";
    /** Two companies with the same nine digits. */
    private static PairTargetTest.Company own, other;

    public static void main(String[] args) throws Exception {
        away();
        afterABreak();
        asleep();
        rests();
        answerLost();
        inTime();
        forgotten();
        itsOwnNo();
        searchLimit();
        tooOld();
        backWhileAway();
        PairTargetTest.Company[] same = PairTargetTest.sameDigits();
        own = same[0];
        other = same[1];
        linkBreaks();
        codeWhileAsleep();
        pcStartsAgain();
        noOtherDevice();
        serverIsBusy();
        updateRequired();
        backWithoutAWay();
        piecesOverTwoLinks();
        backDuringPacing();
        System.out.println(assertions + " pairing way assertions passed.");
    }

    // ------------------------------------------------------------------ in the test's own time

    /** Airplane mode: the acceptance waits at the PC, the phone gets it once it is back. */
    private static void away() throws Exception {
        for (Time t : new Time[] { new Time(false, true), new Time(true, true), new Time(false, false) }) {
            t.away = new long[][] { { 10_000, 270_000 } };
            t.typed = 20_000;
            t.decided = 30_000;
            equal("paired", t.ends(), "accepted while the phone was away");
            equal(281_000L, t.clock, "with the first question after it");
        }
        Time five = new Time(false, true); // five minutes and a little: the PC gave the request up meanwhile
        five.away = new long[][] { { 20_000, 320_000 } };
        equal(RemotePair.LOST, five.ends(), "five minutes away");
        check(five.clock >= 320_000 && five.clock <= 350_000, "said soon after it is back: " + five.clock);
        Time gone = new Time(false, true);
        gone.away = new long[][] { { 10_000, NEVER } };
        equal(RemotePair.LOST, gone.ends(), "away for good");
        equal(RemotePair.REQUEST_MS, gone.clock, "when the request's time is over, no later");
        equal("remoteCancel", gone.last(), "and the PC is told, should that still get through");
        Time slow = new Time(false, true); // choosing took 100 s: the PC counts from remote2 on, and so does the phone
        slow.away = new long[][] { { 1, NEVER } };
        slow.pause = 100_000;
        equal(RemotePair.LOST, slow.ends(), "away for good, after a pause");
        equal(RemotePair.REQUEST_MS, slow.clock, "counted from remote2 on");
    }

    /** The reason after a break: a device that could accept meanwhile may list this phone now, and the person reads where to remove it.
     *  With digits only this phone knows, none could before they were typed there. */
    private static void afterABreak() throws Exception {
        Time accepted = new Time(true, true);
        accepted.away = new long[][] { { 60_000, 320_000 } };
        accepted.typed = 20_000;
        accepted.decided = 100_000;
        equal(RemotePair.LOST, accepted.ends(), "accepted in the break, and given up there before the phone was back");
        equal("remoteCancel", accepted.last(), "the PC is told");
        Time older = new Time(false, false);
        older.away = new long[][] { { 20_000, 320_000 } };
        equal(RemotePair.LOST, older.ends(), "an older device, where a person only accepts");
        Time untyped = new Time(true, true);
        untyped.away = new long[][] { { 20_000, 320_000 } };
        equal("Nobody typed the code in time.", untyped.ends(), "eight digits, and none was typed");
        Time nobody = new Time(true, true);
        nobody.away = new long[][] { { 10_000, NEVER } };
        equal(RemotePair.NO_WAY, nobody.ends(), "eight digits, away for good: nothing was added there");
        equal(RemotePair.REQUEST_MS, nobody.clock, "when the request's time is over");
        Time over = new Time(false, true);
        over.away = new long[][] { { 10_000, 40_000 } };
        equal("Nobody typed the code in time.", over.ends(), "a break that was over long before");
        Time late = new Time(false, true); // the connection ends once the time is over: one question more, and it is answered
        late.gone = NEVER;
        late.away = new long[][] { { 365_000, 365_000 } };
        late.decided = 365_000;
        equal("paired", late.ends(), "the first question after a break goes out past the end");
        equal(365_000L, late.waits.get(late.waits.size() - 1), "at once");
    }

    /** The phone sleeps deeply in an open wait: the request's time goes on, and what the other device said meanwhile was not heard. */
    private static void asleep() throws Exception {
        for (boolean cut : new boolean[] { true, false }) {
            String how = cut ? "the connection ended meanwhile" : "the connection stands, and brings an old 'pending'";
            Time accepted = new Time(true, true), untyped = new Time(true, true), kept = new Time(true, true);
            accepted.typed = kept.typed = 10_000;
            accepted.decided = kept.decided = 130_000; // after the wait that was open
            kept.gone = NEVER;
            for (Time t : new Time[] { accepted, untyped, kept }) { t.sleeps = new long[] { 70_000, 400_000 }; t.cut = cut; }
            equal(RemotePair.LOST, accepted.ends(), "accepted while the phone slept, " + how);
            equal("Nobody typed the code in time.", untyped.ends(), "nobody typed the code, " + how);
            equal("paired", kept.ends(), "accepted, and still kept there, " + how);
            for (Time t : new Time[] { accepted, untyped, kept }) equal(400_000L, t.clock, "over as soon as it wakes, " + how);
        }
        Time older = new Time(false, false);
        older.sleeps = new long[] { 70_000, 200_000 };
        older.cut = true;
        older.decided = 210_000;
        equal("paired", older.ends(), "an older device is not blamed for the time the phone slept");
    }

    /** The questions while the way is gone: 1, 2, 4, 8, 16 and then 30 s apart, from the start again after an answer. */
    private static void rests() throws Exception {
        Time t = new Time(false, true);
        t.away = new long[][] { { 10_000, NEVER } };
        t.ends();
        List<Long> apart = new ArrayList<>();
        for (int i = 2; i < t.waits.size(); i++) apart.add(t.waits.get(i) - t.waits.get(i - 1));
        equal(Arrays.asList(2_000L, 4_000L, 8_000L, 16_000L, 30_000L), apart.subList(0, 5), "growing");
        equal(11_000L, t.waits.get(1), "the first after a second");
        equal(Collections.singletonList(30_000L), new ArrayList<>(new java.util.TreeSet<>(apart.subList(4, apart.size()))), "then every 30 s");
        for (int i = 10; i < t.waits.size(); i++) check(t.waits.get(i) - t.waits.get(i - 10) > 60_000, "at most ten in a minute: the server's limit for lookups");
        Time twice = new Time(false, true);
        twice.away = new long[][] { { 10_000, 12_000 }, { 100_000, 100_500 } };
        twice.typed = twice.decided = 130_000;
        equal("paired", twice.ends(), "two breaks");
        equal(Arrays.asList(0L, 11_000L, 13_000L, 68_000L, 101_000L), twice.waits, "the second break starts with a second again");
    }

    /** The PC answered, and the answer got lost: it says the same again. */
    private static void answerLost() throws Exception {
        for (int lost = 0; lost < 2; lost++) {
            Time t = new Time(true, true);
            t.typed = t.decided = 0;
            t.lose = lost; // 0: the proof of the eight digits, 1: the acceptance right after it
            equal("paired", t.ends(), "answer " + lost + " lost");
            List<Map<String, Object>> waits = t.asked("remote3");
            equal(3, waits.size(), "one question more: " + waits.size());
            equal(lost == 0 ? Arrays.asList(false, false, true) : Arrays.asList(false, true, true), Arrays.asList(proved(waits.get(0)), proved(waits.get(1)), proved(waits.get(2))), "'proved' only once the proof was here");
            for (Map<String, Object> wait : waits) check(wait.containsKey("about") == proved(wait), "nothing about this phone before the proof");
            if (lost == 1) equal(waits.get(1).get("about"), waits.get(2).get("about"), "the same sealed text again");
        }
    }

    /** What did not happen: by what is still open when the time is over – said by the PC or by this phone's own clock. */
    private static void inTime() throws Exception {
        for (boolean told : new boolean[] { true, false }) {
            String how = told ? "the PC says so" : "by the phone's clock";
            Time eight = new Time(true, true), typed = new Time(true, true), four = new Time(false, true), older = new Time(false, false);
            typed.typed = 20_000;
            for (Time t : new Time[] { eight, typed, four, older }) if (!told) t.gone = NEVER;
            equal("Nobody typed the code in time.", eight.ends(), "eight digits nobody typed, " + how);
            equal("Nobody accepted it in time.", typed.ends(), "eight digits that were typed, " + how);
            equal("Nobody typed the code in time.", four.ends(), "four digits nobody typed, " + how);
            equal("Nobody accepted it in time.", older.ends(), "an older device, where nobody types, " + how);
            for (Time t : new Time[] { eight, typed, four, older }) check(told ? t.clock == 300_000 : t.clock >= RemotePair.REQUEST_MS && t.clock <= RemotePair.REQUEST_MS + 55_000, how + ": " + t.clock);
        }
    }

    /** An Autark that started again answers, and knows nothing of the request. */
    private static void forgotten() throws Exception {
        for (Time t : new Time[] { new Time(true, true), new Time(false, true), new Time(false, false) }) {
            t.away = new long[][] { { 20_000, 40_000 } };
            t.gone = 20_000;
            equal(RemotePair.FORGOTTEN, t.ends(), "started again");
            check(t.clock < 60_000, "said at once: " + t.clock);
        }
    }

    /** The PC's own no is no break. */
    private static void itsOwnNo() throws Exception {
        Time t = new Time(false, true);
        t.typed = t.decided = 0;
        t.pc.declined = Json.map("ok", false, "error", Json.map("code", "forbidden", "message", "No."));
        equal("No.", t.ends(), "refused there");
        equal(Arrays.asList(0L), t.waits, "asked once");
        equal(0L, t.clock, "and over at once");
    }

    /** A search refusal is final, whether waiting for the decision or a piece. */
    private static void searchLimit() throws Exception {
        for (boolean part : new boolean[] { false, true }) {
            Time t = new Time(false, true);
            t.typed = t.decided = 0;
            if (part) t.pc.partSize = 1_000;
            t.blockedAt = part ? 1 : 0;
            equal(new RelayLink.SearchLimit(17).getMessage(), t.ends(), "the server's wait, not a lost connection");
            equal(t.blockedAt + 1, t.waits.size(), "no retry");
        }
    }

    /** An older Autark's long answer never arrives: the phone names that cause, where it can be the cause. */
    private static void tooOld() throws Exception {
        for (boolean digitsAlone : new boolean[] { false, true }) {
            Time t = new Time(digitsAlone, false);
            t.typed = t.decided = 0;
            t.silent = 70_000;
            String why = t.ends();
            check(why.startsWith("No answer came from " + (digitsAlone ? "your other device" : "Büro-PC") + ". ") && why.contains(TOO_OLD), "its name only where the company's key named it: " + why);
            equal("remoteCancel", t.last(), "and the PC is told");
        }
        Time brief = new Time(false, false);
        brief.typed = brief.decided = 0;
        brief.silent = 5_000;
        equal("paired", brief.ends(), "an older one, and only a short silence");
        Time today = new Time(false, true);
        today.typed = today.decided = 0;
        today.silent = 70_000;
        equal("paired", today.ends(), "one of today sends its long answer in pieces: silence is the way's");
    }

    /** Back, and the thread's own end, while the phone rests. */
    private static void backWhileAway() throws Exception {
        Time t = new Time(false, true);
        t.away = new long[][] { { 10_000, NEVER } };
        t.back = 30_020; // in the rest from 25 to 41 s
        equal("Cancelled.", t.ends(), "Back during a rest");
        check(t.clock < 30_100, "the rest ends with it: " + t.clock);
        equal("remoteCancel", t.last(), "the PC is told, should that get through");
        Time ended = new Time(false, true);
        ended.away = new long[][] { { 10_000, NEVER } };
        ended.interrupted = true;
        equal("Interrupted", ended.ends(), "the thread is to end");
        check(Thread.interrupted(), "and still knows it");
        equal(1, ended.waits.size(), "nothing is asked any more");
    }

    private static boolean proved(Map<String, Object> wait) { return Boolean.TRUE.equals(wait.get("proved")); }

    /** One request in a clock of its own: when the way is there, when a person types and accepts, and how long the PC keeps it. */
    private static final class Time implements RemotePair.Transport {
        final RemotePairTest.StandIn pc = new RemotePairTest.StandIn(Crypto.companyId(COMPANY), "company", 0);
        final RemotePair pair = new RemotePair(this, PHONE_SEED, "dev_phone0000000000001", "Pixel 8");
        final boolean eight;
        final List<Map<String, Object>> seen = new ArrayList<>();
        /** When each wait began. */
        final List<Long> waits = new ArrayList<>();
        long clock;
        /** From and to: no way to the PC, and an open wait ends. */
        long[][] away = {};
        /** When a person types the eight digits, when one accepts, when the PC forgets the request (0: as requests.ts), when the
         *  phone's person goes back, how long the phone waits before it asks for the answer. */
        long typed = NEVER, decided = NEVER, gone, back = NEVER, pause;
        /** The answer to the wait of this number is lost (-1: none); the first wait's answer is lost after so long a silence. */
        int lose = -1, blockedAt = -1;
        long silent;
        /** From and to: the phone sleeps deeply and hears only then what the open wait brought (`cut`: that its connection ended). */
        long[] sleeps = { NEVER, NEVER };
        boolean cut;
        private long slept;
        boolean interrupted;

        Time(boolean eight, boolean types) {
            this.eight = eight;
            pair.digitsAlone = eight;
            pair.have = Collections.singletonList(pub(OTHER_PC_SEED));
            pc.types = types ? true : null;
            pair.now = () -> clock;
            pair.awake = () -> clock - slept;
            pair.sleep = (ms) -> { if (interrupted) throw new InterruptedException(); clock += ms; };
        }

        /** "paired", or the sentence it ended with. */
        String ends() throws Exception {
            RemotePair.Asked asked = pair.ask(Crypto.companyId(COMPANY), PC, COMPANY);
            check((eight && pc.types != null) == (asked.last != null), "eight digits or four");
            pc.hand = asked.shown(); // counts from `typed` on
            clock += pause;
            try { pair.await(asked, () -> clock >= back); return "paired"; }
            catch (IOException error) { return String.valueOf(error.getMessage()); }
        }

        String last() { return String.valueOf(seen.get(seen.size() - 1).get("kind")); }

        List<Map<String, Object>> asked(String kind) {
            List<Map<String, Object>> out = new ArrayList<>();
            for (Map<String, Object> body : seen) if (kind.equals(body.get("kind"))) out.add(body);
            return out;
        }

        @Override public Map<String, Object> send(Map<String, Object> body, long timeoutMs) throws IOException {
            seen.add(body);
            boolean wait = "remote3".equals(body.get("kind"));
            if (wait) waits.add(clock);
            for (long[] none : away) if (clock >= none[0] && clock < none[1]) throw new IOException("The meeting server connection ended.");
            if (!wait) return pc.send(body, timeoutMs);
            if (waits.size() - 1 == blockedAt) throw new RelayLink.SearchLimit(17);
            if (silent > 0) { clock += silent; silent = 0; throw new IOException("No answer in time."); }
            boolean proves = pc.types != null && eight && !Boolean.TRUE.equals(body.get("proved"));
            long decides = proves ? typed : decided, forgets = gone > 0 ? gone : Math.max(300_000, decided == NEVER ? 0 : decided + 60_000);
            long until = Math.max(clock, Math.min(clock + 55_000, Math.min(decides, forgets)));
            for (long[] none : away) if (none[0] > clock && none[0] <= until) { clock = none[0]; throw new IOException("The meeting server connection ended."); }
            boolean sleep = sleeps[0] >= clock && sleeps[0] < until;
            clock = until;
            Map<String, Object> answer = clock >= forgets ? Json.map("ok", true, "status", "expired")
                    : clock < decides ? Json.map("ok", true, "status", "pending") : pc.send(body, timeoutMs);
            if (sleep) { clock = sleeps[1]; slept = sleeps[1] - sleeps[0]; }
            if (sleep && cut || lose == waits.size() - 1) throw new IOException("The meeting server connection ended.");
            return answer;
        }
    }

    // ------------------------------------------------------------------ over a meeting server

    /** The connection ends in the open wait: a new one, the same device under its company's key, and the answer. */
    private static void linkBreaks() throws Exception {
        for (boolean typed : new boolean[] { false, true }) try (Run run = new Run()) {
            run.pc.types = typed ? true : null;
            run.meanwhile = (body) -> {
                if (run.waits != 1) return true;
                run.found(entry(OTHER_PC_SEED, other), entry(PC_SEED, own)); // by now another company with these digits is there too
                run.server.several = true;
                run.server.last.close();
                return false;
            };
            run.pair(typed ? own.digits : PairTarget.company(own.key)).ends();
            check(run.paired != null && fp(PC_SEED).equals(run.paired.answered), "the wait goes on: " + run.why);
            equal(2, run.server.accepted.get(), "over a new connection");
            equal(run.frames("intro").size(), run.finds().size(), "a fresh lookup for each introduction");
            equal(own.key, run.finds().get(1).get("company"), "with the company's key");
            equal(Collections.singleton(fp(PC_SEED)), run.asked(), "and no other device was asked");
        }
    }

    /** The code's time is the app's clock, which goes on in deep sleep: a phone that wakes after it asks once more and says how it ended. */
    private static void codeWhileAsleep() throws Exception {
        try (Run run = new Run()) {
            java.util.concurrent.atomic.AtomicLong clock = new java.util.concurrent.atomic.AtomicLong();
            run.pairing.clock = clock::get;
            run.meanwhile = (body) -> {
                if (run.waits != 1) return true;
                clock.set(RemotePair.REQUEST_MS);
                run.pc.declined = Json.map("ok", true, "status", "expired");
                run.server.last.close();
                return false;
            };
            run.pair(PairTarget.company(own.key)).ends();
            equal(RemotePair.LOST, run.why, "the code is over");
            equal(Arrays.asList("remote1", "remote2", "remote3", "remoteCancel"), run.kinds(), "one question after the sleep, and told that it is over");
        }
    }

    /** Autark on the PC starts again: another box key, nothing known of the request. */
    private static void pcStartsAgain() throws Exception {
        try (Run run = new Run()) {
            run.meanwhile = (body) -> {
                if (!"remote2".equals(body.get("kind"))) return true;
                run.server.refusals.add("unavailable"); // the first wait finds it gone
                run.server.box = Crypto.x25519Pair();
                run.found(entry(PC_SEED, own));
                run.pc.declined = Json.map("ok", true, "status", "expired");
                return true;
            };
            run.pair(PairTarget.company(own.key)).ends();
            equal(RemotePair.FORGOTTEN, run.why, "it is heard under its new key");
            equal(Arrays.asList("remote1", "remote2", "remote3", "remoteCancel"), run.kinds(), "asked there once, and told that it is over");
            equal(2, run.server.accepted.get(), "a refusal alone starts afresh too: the connection may be one the server took for another place");
        }
    }

    /** The lookup names a few devices, and the one that was asked is not among them: no other one takes its place. */
    private static void noOtherDevice() throws Exception {
        try (Run run = new Run()) {
            run.meanwhile = (body) -> {
                if (run.waits != 1) return true;
                run.found(entry(OTHER_PC_SEED, own));
                run.server.last.close();
                return false;
            };
            run.pair(PairTarget.company(own.key));
            eventually(() -> run.finds().size() >= 4, "the phone looks for the original PC again");
            run.back("Back while only the other PC is online");
            equal(Collections.singleton(fp(PC_SEED)), run.asked(), "no introduction to the other device");
        }
    }

    /** The server wants fewer requests: a rest, then another single-use lookup on the same connection. */
    private static void serverIsBusy() throws Exception {
        try (Run run = new Run()) {
            run.meanwhile = (body) -> { if ("remote2".equals(body.get("kind"))) run.server.refusals.add("rate_limited"); return true; };
            run.pair(PairTarget.company(own.key)).ends();
            check(run.paired != null && run.server.refusals.isEmpty(), "the wait goes on: " + run.why);
            equal(1, run.server.accepted.get(), "over the same connection");
            equal(run.frames("intro").size(), run.finds().size(), "even the busy offer spent its lookup");
        }
    }

    private static void updateRequired() throws Exception {
        for (boolean afterCode : new boolean[] {false, true}) try (Run run = new Run()) {
            if (!afterCode) run.server.refusals.add("update_required");
            else run.meanwhile = body -> {
                if ("remote2".equals(body.get("kind"))) run.server.refusals.add("update_required");
                return true;
            };
            run.pair(PairTarget.company(own.key)).ends();
            equal(RelayLink.UPDATE_DEVICES, run.why, "the introduction refusal reaches the person, even while waiting for acceptance");
            check(run.paired == null && (afterCode || run.kinds().isEmpty()), "no data on an incompatible route");
        }
    }

    private static void backWithoutAWay() throws Exception {
        try (Run run = new Run()) { // the new connection hangs: the server never gets to its greeting
            run.meanwhile = (body) -> {
                if (run.waits != 1) return true;
                run.server.challenge = "{}";
                run.server.last.close();
                return false;
            };
            run.pair(PairTarget.company(own.key));
            eventually(() -> run.server.accepted.get() == 2, "the phone connects again");
            run.back("Back during a new connection");
        }
        try (Run run = new Run()) { // the PC is not there: the phone rests
            run.meanwhile = (body) -> { if ("remote2".equals(body.get("kind"))) for (int i = 0; i < 9; i++) run.server.refusals.add("unavailable"); return true; };
            run.pair(PairTarget.company(own.key));
            eventually(() -> run.server.refusals.size() == 7, "two waits found nobody");
            run.server.refusals.clear();
            run.back("Back during a rest");
            equal(Arrays.asList("remote1", "remote2", "remoteCancel"), run.kinds(), "the PC is told, and asked nothing more");
        }
    }

    /** A long acceptance in pieces, and the connection ends between two of them. */
    private static void piecesOverTwoLinks() throws Exception {
        try (Run run = new Run()) {
            run.pc.partSize = 1_000;
            java.util.concurrent.atomic.AtomicLong clock = new java.util.concurrent.atomic.AtomicLong();
            run.pairing.clock = clock::get;
            boolean[] cut = { false };
            run.meanwhile = (body) -> {
                clock.addAndGet(10_000); // time on the wire, so the minute's searches replenish
                if (cut[0] || Json.num(body, "part", -1) != 1) return true;
                cut[0] = true;
                run.server.last.close();
                return false;
            };
            run.pair(PairTarget.company(own.key)).ends();
            check(run.paired != null && cut[0], "the rest comes over a new connection: " + run.why);
            equal(2, run.server.accepted.get(), "one more");
        }
    }

    /** A fast multipart answer runs into pacing. Back still gets its own lookup immediately. */
    private static void backDuringPacing() throws Exception {
        try (Run run = new Run()) {
            run.pc.partSize = 1_000;
            run.pairing.clock = () -> 0;
            run.pair(PairTarget.company(own.key));
            eventually(() -> run.kinds().size() == 7, "seven requests got through");
            run.back("Back during multipart pacing");
            equal(8, run.finds().size(), "only cancel got another lookup");
            equal("remoteCancel", run.kinds().get(7), "the PC hears it");
        }
    }

    /** Before the PC gets a message; false: it does not get it. */
    private interface Meanwhile { boolean reaches(Map<String, Object> body) throws IOException; }

    /** One pairing on its own thread, as PhoneConnection starts it. */
    private static final class Run implements AutoCloseable {
        final FakeWs server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS);
        final RemotePairTest.StandIn pc = new RemotePairTest.StandIn(own.digits, "company", 0);
        final List<String> kinds = new CopyOnWriteArrayList<>();
        final PhoneConnection.Pairing pairing = new PhoneConnection.Pairing();
        volatile Meanwhile meanwhile = (body) -> true;
        /** The waits that came as far as the PC. */
        volatile int waits;
        Thread thread;
        volatile PhoneConnection.Paired paired;
        volatile String why;

        Run() throws IOException {
            pc.certSeed = pc.grantSeed = own.seed;
            found(entry(PC_SEED, own));
            server.device = (body) -> {
                if ("remote1".equals(body.get("kind"))) pc.grantFor = Json.str(device(body), "pub");
                if ("remote3".equals(body.get("kind"))) waits++;
                try {
                    if (!meanwhile.reaches(body)) return null;
                    kinds.add(String.valueOf(body.get("kind")));
                    return pc.send(body, 0);
                } catch (IOException failed) { return null; }
            };
        }

        /** What the meeting server finds under the digits, with the device's box key of now. */
        @SafeVarargs final void found(Map<String, Object>... entries) {
            String box = Crypto.b64url(server.box[1]);
            for (Map<String, Object> entry : entries) {
                entry.put("box", box);
                entry.put("boxSig", signed(PC.equals(entry.get("pub")) ? PC_SEED : OTHER_PC_SEED, "wf-relay-v1|box|" + box));
            }
            server.foundEntries = Json.write(Arrays.asList(entries));
        }

        Run pair(String wanted) {
            thread = new Thread(() -> {
                try {
                    paired = PhonePairing.pair(server.url(), wanted, "Pixel 8", pairing, new PhoneConnection.Codes() {
                        @Override public void code(String code, String pcName, String joining) { /* a person accepts there */ }
                        @Override public void type(String code, String pcName, String joining) { pc.hand = code; }
                    });
                } catch (IOException | RuntimeException failed) { why = failed.getMessage(); }
            }, "pair-way-test");
            thread.setDaemon(true);
            thread.start();
            return this;
        }

        void ends() throws InterruptedException {
            // Even a split grant needs a lookup, a new channel and a sealed exchange per piece.
            thread.join(15_000);
            check(!thread.isAlive(), "the pairing ends: " + kinds() + ", lookups: " + finds().size());
        }

        /** The person goes back: over within the 3 s the cancel may take, and nothing holds the connection. */
        void back(String what) throws InterruptedException {
            pairing.cancel();
            thread.join(5_000);
            check(!thread.isAlive(), what + ": the pairing ends");
            equal("Cancelled.", why, what);
            eventually(() -> server.last.isClosed(), what + ": the link closes");
        }

        List<String> kinds() { return new ArrayList<>(kinds); }

        List<Map<String, Object>> finds() { return frames("find"); }

        /** The fingerprints the pairing's messages went to. */
        java.util.Set<String> asked() {
            java.util.Set<String> out = new java.util.TreeSet<>();
            for (Map<String, Object> frame : frames("intro")) out.add(Json.str(frame, "to"));
            return out;
        }

        private List<Map<String, Object>> frames(String type) {
            List<Map<String, Object>> out = new ArrayList<>();
            for (String text : server.texts) { Map<String, Object> frame = Json.object(text); if (type.equals(frame.get("t"))) out.add(frame); }
            return out;
        }

        @Override public void close() throws IOException { server.close(); }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> device(Map<String, Object> remote1) { return (Map<String, Object>) remote1.get("device"); }

    private static Map<String, Object> entry(byte[] seed, PairTargetTest.Company company) {
        String key = pub(seed);
        return Json.map("pub", key, "cert", Json.map("company", company.key, "device", 1, "user", 1, "key", key, "sig", signed(company.seed, Proofs.certText(company.key, 1, 1, key))));
    }

    private static void eventually(BooleanSupplier condition, String what) throws InterruptedException {
        long end = System.nanoTime() + 5_000_000_000L;
        while (!condition.getAsBoolean() && System.nanoTime() < end) Thread.sleep(5);
        check(condition.getAsBoolean(), what);
    }

    private static String fp(byte[] seed) { return Crypto.fingerprint(Crypto.ed25519Public(seed)); }
    private static String signed(byte[] seed, String text) { return Crypto.b64url(Crypto.sign(seed, Crypto.utf8(text))); }
    private static byte[] fill(int value) { byte[] out = new byte[32]; Arrays.fill(out, (byte) value); return out; }
    private static String pub(byte[] seed) { return Crypto.b64url(Crypto.ed25519Public(seed)); }
    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual, String what) { check(expected.equals(actual), what + " – expected " + expected + ", got " + actual); }
}
