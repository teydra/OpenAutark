// Owns: executable checks of the kept wish on its way to a PC and of a leave on its way to the phone (2.1.118), over real
// links to FakeMeeting: a PC takes phone.leave with the time of the wish, once; one that knows no `at` yet keeps the wish and
// the next PC is asked; nobody there, a PC that turns the phone away, a PC that knows the leave already; the connection on
// screen with the same device key keeps its one registration. {t:'removed'} counts from a pinned PC only (8.1.8). And {t:'left'} a courier carries: the desktop's own signature
// sample, the wrong signer, an unpinned one, another phone's, a bare frame, and the answer {t:'leftHeard'}. The look at a
// company behind the one on screen, and the leaves a PC names on the link on screen for companies with the same device key.
// And one phone's own goodbye (23.12.2026): phone.forget {gone}, and once more without it for a PC from before.
// Never: a real meeting server, or what the app deletes (LeaveWishesTest and LeaveTest).
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.BooleanSupplier;

public final class LeaveTellerTest {
    private static final long WISHED = 1_790_000_000_000L; // three weeks and more before any clock this runs on
    /** Made by the desktop's own code (shared/company/proofs.ts leaveText, leaveOk; node:crypto) with throwaway keys: the PC's seed is 33…, this phone's 11…. */
    private static final String SAMPLE = "{\"user\":\"per_ana0000000\",\"keys\":[\"11l5O7wTooGagnx2rbb7qKSa7gB_SfLQmS2ZuCWtLEg\",\"0EqyMnQrtKs6E2i9RhXk5tAiSrcaAWuvhSCjMsl3hzc\"],"
            + "\"at\":1790000000000,\"by\":\"F8t5-ytBIPKx7GXkGY1uCLKOgT_rAeSkAIObheGAgM4\",\"sig\":\"hbg7mplUDdD9ad2Cxo_cfDpbpwl6qsPGuHGi1S71WhSnQkqtXFXVsLpRDBoDpjaS0jQmtO5O2_nPQ3qfoaAyCQ\"}";
    private static int checks;

    public static void main(String[] args) throws Exception {
        taken();
        olderPc();
        thisPhoneAlone();
        nobodyThere();
        turnedAway();
        removed();
        alreadyLeft();
        oneRegistration();
        signature();
        carried();
        look();
        others();
        System.out.println("LeaveTellerTest: " + checks + " checks passed");
    }

    /** No PC at first; one comes three weeks later: it hears the wish once, with the time the person wished it. */
    private static void taken() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
            Told told = tell(paired(meeting, Crypto.newSeed(), null, pc), () -> true);
            check(waitFor(() -> meeting.registered.get() == 1) && told.end.poll(300, TimeUnit.MILLISECONDS) == null, "with no PC there it goes on trying");
            meeting.online(pc);
            check(told.end.poll(20, TimeUnit.SECONDS) == LeaveTeller.End.TOLD, "a PC that comes takes the wish");
            check(pc.calls.size() == 1, "it is asked once");
            Map<String, Object> call = pc.calls.poll();
            check("phone.leave".equals(call.get("method")) && Json.write(call.get("params")).equals("{\"at\":" + WISHED + "}"), "phone.leave with the time of the wish and nothing else: " + call);
            check(waitFor(() -> pc.channels.get() == 1), "over one channel");
        }
    }

    /** A PC from before `at` refuses the unknown field: the wish stays, that PC is not asked again in this try, and a PC beside it is. */
    private static void olderPc() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc old = new FakeMeeting.Pc(Crypto.newSeed()), fresh = new FakeMeeting.Pc(Crypto.newSeed());
            old.answers = call -> Json.map("error", Json.map("code", "bad_request", "message", "unknown field: at"));
            meeting.online(old);
            byte[] seed = Crypto.newSeed();
            Told alone = tell(paired(meeting, seed, null, old), () -> true);
            check(alone.end.poll(20, TimeUnit.SECONDS) == LeaveTeller.End.LATER && old.calls.size() == 1, "an older PC alone: asked once, the wish stays");
            meeting.online(fresh);
            Told both = tell(paired(meeting, seed, null, old, fresh), () -> true);
            check(both.end.poll(30, TimeUnit.SECONDS) == LeaveTeller.End.TOLD && fresh.calls.size() == 1 && old.calls.size() == 2, "with a newer one beside it: that one takes it");
        }
    }

    /** "Delete from this phone": phone.forget with the signed goodbye; a PC from before refuses it and hears the plain one at once. */
    private static void thisPhoneAlone() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
            meeting.online(pc);
            PhoneConnection.Paired paired = paired(meeting, Crypto.newSeed(), null, pc);
            check(tell(paired, true, () -> true).end.poll(20, TimeUnit.SECONDS) == LeaveTeller.End.TOLD && pc.calls.size() == 1, "a PC took it");
            Map<String, Object> call = pc.calls.poll();
            check("phone.forget".equals(call.get("method")), "it is one phone's goodbye, not a leave: " + call);
            check(Json.write(call.get("params")).equals(Json.write(Json.map("gone", Proofs.gone(paired, WISHED)))), "with the entry, the old key and the time, signed");
        }
        for (boolean takesPlain : new boolean[] { true, false }) try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc old = new FakeMeeting.Pc(Crypto.newSeed());
            old.answers = call -> takesPlain && "{}".equals(Json.write(call.get("params"))) ? Json.map("result", Json.map("ok", true)) : Json.map("error", Json.map("code", "bad_request", "message", "unknown field: gone"));
            meeting.online(old);
            check(tell(paired(meeting, Crypto.newSeed(), null, old), true, () -> true).end.poll(20, TimeUnit.SECONDS) == (takesPlain ? LeaveTeller.End.TOLD : LeaveTeller.End.LATER), "an older PC that takes the plain one: " + takesPlain);
            check(old.calls.size() == 2 && Json.write(old.calls.poll().get("params")).contains("gone") && "{}".equals(Json.write(old.calls.poll().get("params"))), "asked once more, without the goodbye");
        }
    }

    private static void nobodyThere() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
            AtomicBoolean goOn = new AtomicBoolean(true);
            Told told = tell(paired(meeting, Crypto.newSeed(), null, pc), goOn::get);
            check(waitFor(() -> meeting.registered.get() == 1), "it looks for one");
            goOn.set(false);
            check(told.end.poll(5, TimeUnit.SECONDS) == LeaveTeller.End.LATER, "its time is over or the wish was withdrawn: it ends at once, the wish waits");
        }
        PhoneConnection.Paired nowhere = new PhoneConnection.Paired("ws://127.0.0.1:1/relay", Crypto.b64url(Crypto.newSeed()), "dev_phone", Collections.singletonList(new FakeMeeting.Pc(Crypto.newSeed()).pinned()));
        long until = System.currentTimeMillis() + 1_000;
        check(tell(nowhere, () -> System.currentTimeMillis() < until).end.poll(20, TimeUnit.SECONDS) == LeaveTeller.End.LATER, "no network: the wish waits");
    }

    /** A PC that removed this phone ends the handshake; next to one that lets it in that says nothing. */
    private static void turnedAway() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc no = new FakeMeeting.Pc(Crypto.newSeed()), old = new FakeMeeting.Pc(Crypto.newSeed());
            no.turnsAway = true;
            old.answers = call -> Json.map("error", Json.map("code", "bad_request", "message", "unknown field: at"));
            meeting.online(no);
            Told told = tell(paired(meeting, Crypto.newSeed(), null, no), () -> no.turned.get() < 2); // the second try says the first is through
            check(told.end.poll(20, TimeUnit.SECONDS) == LeaveTeller.End.TURNED_AWAY && no.calls.isEmpty(), "an online PC that ends the handshake turns the phone away");
            check(told.away.equals(Collections.singleton(no.pinned().fingerprint)), "and is named, so the wish waits for the company's other PCs");
            meeting.online(old);
            Told beside = tell(paired(meeting, Crypto.newSeed(), null, no, old), () -> true);
            check(beside.end.poll(20, TimeUnit.SECONDS) == LeaveTeller.End.LATER && old.calls.size() == 1, "a PC of the company still lets it in: the wish stays");
        }
    }

    /** 8.1.8: {t:'removed'} from a PC this phone pins runs the listener; from another device of the company, or with nobody listening,
     *  nothing happens. 2.1.199: only with gone:true did the company let the phone go. */
    private static void removed() throws Exception {
        byte[] companySeed = Crypto.newSeed(), phoneSeed = seed(0x11);
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed)), phone = Crypto.b64url(Crypto.ed25519Public(phoneSeed));
        Membership member = Membership.of(Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "k"), "name", "Teydra Lab"), "cert", cert(companySeed, 3, phone),
                "row", Json.map("user", Json.map("name", "Ana", "ref", "per_other"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", "dev_p", "addedAt", 1), "by", "x", "sig", "y"),
                "me", Json.map("user", 2, "device", 3)))), phone);
        for (String who : new String[] { "pinned", "gone", "mate", "unheard" }) {
            FakeMeeting.Pc pinned = new FakeMeeting.Pc(Crypto.newSeed()), mate = new FakeMeeting.Pc(Crypto.newSeed()), says = who.equals("mate") ? mate : pinned;
            mate.cert = cert(companySeed, 2, mate.pub);
            says.says = who.equals("pinned") ? Json.map("t", "removed") : Json.map("t", "removed", "gone", true);
            try (FakeMeeting meeting = new FakeMeeting()) {
                meeting.online(says);
                AtomicInteger heard = new AtomicInteger(), letGo = new AtomicInteger();
                PhoneConnection link = new PhoneConnection(paired(meeting, phoneSeed, member, pinned), (text, connected) -> {});
                if (!who.equals("unheard")) { link.onRemoved(heard::incrementAndGet); link.onLetGo(letGo::incrementAndGet); }
                link.start();
                check(waitFor(() -> says.channels.get() >= 1), who + ": the channel stands");
                boolean counts = who.equals("pinned") || who.equals("gone");
                if (counts) check(waitFor(() -> heard.get() == 1), who + ": the pinned PC's word reaches the listener");
                if (who.equals("gone")) check(waitFor(() -> letGo.get() == 1), "gone:true: the company let this phone go");
                else { Thread.sleep(1_000); check(letGo.get() == 0 && (counts || heard.get() == 0), who + ": the phone is not taken for removed"); }
                check(waitFor(() -> link.pcName() != null), who + ": the link itself stays until the PC closes it");
                link.stop();
            }
        }
    }

    /** The PC holds this person's leave already (another device said it): the wish is over, and the PC hears that this phone knows. */
    private static void alreadyLeft() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
            pc.says = Json.map("t", "left");
            pc.answers = call -> null;
            meeting.online(pc);
            Told told = tell(paired(meeting, Crypto.newSeed(), null, pc), () -> true);
            check(told.end.poll(20, TimeUnit.SECONDS) == LeaveTeller.End.TOLD, "{t:'left'} ends the wish");
            check(heardBack(pc), "the phone answers {t:'leftHeard'}");
        }
    }

    /** One device key registers at the meeting server once: a wish of a company that shares it with the one on screen goes
     *  through that one's link, whose channel stays as it was. */
    private static void oneRegistration() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc shown = new FakeMeeting.Pc(Crypto.newSeed()), leaving = new FakeMeeting.Pc(Crypto.newSeed());
            meeting.online(shown);
            meeting.online(leaving);
            byte[] seed = Crypto.newSeed();
            PhoneConnection screen = new PhoneConnection(paired(meeting, seed, null, shown), (text, connected) -> {});
            screen.guests(Collections.singletonList(leaving.pinned()));
            screen.start();
            check(waitFor(() -> screen.pcName() != null), "the company on screen is connected");
            Told told = new Told();
            PhoneConnection.Paired gone = paired(meeting, seed, null, leaving);
            start(() -> told.end.offer(LeaveTeller.tell(gone, WISHED, false, new java.util.HashSet<>(), () -> screen, () -> true, line -> {})));
            check(told.end.poll(20, TimeUnit.SECONDS) == LeaveTeller.End.TOLD && leaving.calls.size() == 1, "the PC of the other company takes the wish");
            check(meeting.registered.get() == 1 && meeting.replaced.get() == 0, "without a second registration of the key");
            Thread.sleep(300);
            check(screen.pcName() != null && shown.channels.get() == 1 && meeting.registered.get() == 1, "the company on screen kept its link and its channel");
            check(shown.calls.stream().noneMatch(call -> "phone.leave".equals(call.get("method"))), "and its PC never heard of it");
            screen.stop();
        }
    }

    /** LeaveHeard.carried against what the desktop signed: every changed byte, every other signer and every other phone is no. */
    private static void signature() {
        FakeMeeting.Pc signer = new FakeMeeting.Pc(seed(0x33)), other = new FakeMeeting.Pc(seed(0x55));
        byte[] phone = Crypto.ed25519Public(seed(0x11));
        List<PhoneConnection.Pc> pinned = Arrays.asList(other.pinned(), signer.pinned());
        check(LeaveHeard.carried(sample(), pinned, phone), "the desktop's own sample counts");
        check(!LeaveHeard.carried(sample(), Collections.singletonList(other.pinned()), phone), "signed by a PC this phone does not pin: no");
        check(!LeaveHeard.carried(sample(), pinned, Crypto.ed25519Public(seed(0x12))), "it does not name this phone: no");
        check(!LeaveHeard.carried(leave(signer, other.pub, Crypto.b64url(phone)), pinned, phone), "another PC's signature under a pinned name: no");
        check(LeaveHeard.carried(leave(signer, signer.pub, Crypto.b64url(phone)), pinned, phone), "(the same made here is right)");
        for (Object[] change : new Object[][] { { "user", "per_ben0000000" }, { "at", WISHED + 1 }, { "at", 1.5 }, { "at", -1 }, { "at", "1790000000000" }, { "by", other.pub }, { "by", null },
                { "user", "a|b" }, { "user", "" }, { "keys", Collections.emptyList() }, { "keys", Crypto.b64url(phone) }, { "keys", Collections.singletonList(Crypto.b64url(phone)) },
                { "keys", Arrays.asList(Crypto.b64url(phone), 7) }, { "keys", Collections.nCopies(65, Crypto.b64url(phone)) }, { "sig", null }, { "sig", "" }, { "sig", sample().get("sig") + "A" } }) {
            Map<String, Object> bad = sample();
            bad.put((String) change[0], change[1]);
            check(!LeaveHeard.carried(bad, pinned, phone), "changed " + change[0] + " to " + change[1] + ": no");
        }
        check(!LeaveHeard.carried(null, pinned, phone) && !LeaveHeard.carried("left", pinned, phone) && !LeaveHeard.carried(Json.map(), pinned, phone), "nothing, a word, an empty one: no");
    }

    /** Over the link: the company is gone from its PC, a device of the company this phone does not pin brings the leave. */
    private static void carried() throws Exception {
        byte[] companySeed = Crypto.newSeed(), phoneSeed = seed(0x11);
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed)), phone = Crypto.b64url(Crypto.ed25519Public(phoneSeed));
        Membership member = Membership.of(Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "k"), "name", "Teydra Lab"), "cert", cert(companySeed, 3, phone),
                "row", Json.map("user", Json.map("name", "Ana", "ref", "per_other"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", "dev_p", "addedAt", 1), "by", "x", "sig", "y"),
                "me", Json.map("user", 2, "device", 3)))), phone);
        check(member != null, "this phone's membership");
        FakeMeeting.Pc pinned = new FakeMeeting.Pc(seed(0x33));
        for (int round = 0; round < 3; round++) {
            FakeMeeting.Pc courier = new FakeMeeting.Pc(Crypto.newSeed());
            courier.cert = cert(companySeed, 2, courier.pub);
            courier.says = round == 0 ? Json.map("t", "left", "left", sample()) : round == 1 ? Json.map("t", "left") : Json.map("t", "left", "left", leave(courier, courier.pub, phone));
            try (FakeMeeting meeting = new FakeMeeting()) {
                meeting.online(courier);
                LinkedBlockingQueue<Runnable> heard = new LinkedBlockingQueue<>();
                PhoneConnection link = new PhoneConnection(paired(meeting, phoneSeed, member, pinned), (text, connected) -> {});
                link.onLeft(heard::offer);
                link.start();
                Runnable sure = heard.poll(round == 0 ? 20 : 2, TimeUnit.SECONDS);
                check(waitFor(() -> courier.channels.get() >= 1), "the phone took the channel of a device of its company");
                if (round == 0) {
                    check(sure != null && courier.frames.stream().noneMatch(LeaveTellerTest::isHeard), "a leave its pinned PC signed counts; nothing is answered before the app made sure of the deletion");
                    sure.run();
                    sure.run();
                    check(heardBack(courier), "then {t:'leftHeard'} on the same channel");
                    Thread.sleep(200);
                    check(!heardBack(courier, 100), "once");
                } else check(sure == null, round == 1 ? "its bare {t:'left'} is worth nothing" : "nor one it signed itself");
                link.stop();
            }
        }
        try (FakeMeeting meeting = new FakeMeeting()) { // as before: the pinned PC's bare frame counts
            FakeMeeting.Pc pc = new FakeMeeting.Pc(seed(0x33));
            pc.says = Json.map("t", "left");
            meeting.online(pc);
            LinkedBlockingQueue<Runnable> heard = new LinkedBlockingQueue<>();
            PhoneConnection link = new PhoneConnection(paired(meeting, phoneSeed, member, pc), (text, connected) -> {});
            link.onLeft(heard::offer);
            link.start();
            check(heard.poll(20, TimeUnit.SECONDS) != null, "a pinned PC's bare {t:'left'} counts as before");
            link.stop();
        }
    }

    /** A company behind the one on screen: a short quiet connection hears its {t:'left'}, and ends by itself. */
    private static void look() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc left = new FakeMeeting.Pc(Crypto.newSeed()), quiet = new FakeMeeting.Pc(Crypto.newSeed()), off = new FakeMeeting.Pc(Crypto.newSeed());
            left.says = Json.map("t", "left");
            meeting.online(left);
            meeting.online(quiet);
            LinkedBlockingQueue<Runnable> heard = new LinkedBlockingQueue<>();
            long began = System.currentTimeMillis();
            LeaveTeller.look(paired(meeting, Crypto.newSeed(), null, left), 20_000, 1_000, () -> true, answer -> { heard.offer(answer); answer.run(); }, line -> {});
            Map<String, Object> marker = left.frames.poll(5, TimeUnit.SECONDS);
            check(marker != null && marker.size() == 2 && "callRun".equals(marker.get("t"))
                    && java.util.UUID.fromString(Json.str(marker, "run")).toString().equals(marker.get("run")), "the process UUID comes before even an immediate answer");
            check(heard.size() == 1 && heardBack(left), "a company behind hears its {t:'left'} and the PC hears that");
            check(System.currentTimeMillis() - began < 15_000 && left.calls.isEmpty(), "the look ends soon after, and asks nothing");
            LeaveTeller.look(paired(meeting, Crypto.newSeed(), null, quiet), 20_000, 500, () -> true, heard::offer, line -> {});
            check(marker.equals(quiet.frames.poll(5, TimeUnit.SECONDS)), "another connection in this process sends the same marker");
            check(heard.size() == 1 && quiet.channels.get() == 1 && quiet.calls.isEmpty() && quiet.frames.isEmpty(), "a PC with nothing to say: linked once, nothing else said, nothing heard");
            began = System.currentTimeMillis();
            LeaveTeller.look(paired(meeting, Crypto.newSeed(), null, off), 1_000, 500, () -> true, heard::offer, line -> {});
            long lasted = System.currentTimeMillis() - began;
            check(heard.size() == 1 && lasted >= 1_000 && lasted < 10_000, "no PC there: it ends after its time");
            began = System.currentTimeMillis();
            LeaveTeller.look(paired(meeting, Crypto.newSeed(), null, off), 60_000, 500, () -> false, heard::offer, line -> {});
            check(System.currentTimeMillis() - began < 10_000, "the company came to the front: it ends at once");
            check(waitFor(() -> meeting.registered.get() <= 4) && meeting.replaced.get() == 0, "each look registered its own key once at most");
        }
    }

    /** A company with the same device key as the one on screen: its leave comes on that link, from a pinned PC only. */
    private static void others() throws Exception {
        byte[] companySeed = Crypto.newSeed(), phoneSeed = seed(0x11);
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed)), phone = Crypto.b64url(Crypto.ed25519Public(phoneSeed));
        Membership member = Membership.of(Json.object(Json.write(Json.map("company", Json.map("key", Json.map("pub", company, "pkcs8", "k"), "name", "Teydra Lab"), "cert", cert(companySeed, 3, phone),
                "row", Json.map("user", Json.map("name", "Ana"), "device", Json.map("n", 3, "user", 2, "kind", "phone", "name", "Pixel", "key", phone, "ref", "dev_p", "addedAt", 1), "by", "x", "sig", "y"),
                "me", Json.map("user", 2, "device", 3)))), phone);
        Map<String, Object> leave = sample();
        leave.put("company", "the other company's key");
        for (boolean pinned : new boolean[] { true, false }) {
            FakeMeeting.Pc shown = new FakeMeeting.Pc(Crypto.newSeed()), stranger = new FakeMeeting.Pc(Crypto.newSeed()), says = pinned ? shown : stranger;
            stranger.cert = cert(companySeed, 2, stranger.pub);
            shown.companies = Json.map("t", "companies", "companies", new ArrayList<Object>());
            says.companies = Json.map("t", "companies", "companies", new ArrayList<Object>(), "left", new ArrayList<Object>(Arrays.asList(leave, "nonsense")));
            stranger.says = pinned ? null : stranger.companies; // unasked too
            try (FakeMeeting meeting = new FakeMeeting()) {
                meeting.online(shown);
                meeting.online(stranger);
                LinkedBlockingQueue<Map<String, Object>> heard = new LinkedBlockingQueue<>();
                LinkedBlockingQueue<Runnable> answers = new LinkedBlockingQueue<>();
                PhoneConnection link = new PhoneConnection(paired(meeting, phoneSeed, member, shown), (text, connected) -> {});
                link.onOthers((left, answer) -> { answers.offer(answer); heard.offer(left); });
                link.offers("Pixel", null, new Offers.Listener() {
                    @Override public void offered() {}
                    @Override public void added(String key, PhoneConnection.Paired paired) {}
                    @Override public void ask(String key, String code) {}
                    @Override public void off(String key, String on) {}
                    @Override public void failed(String key) {}
                });
                link.start();
                Map<String, Object> got = heard.poll(pinned ? 20 : 2, TimeUnit.SECONDS);
                check(waitFor(() -> shown.channels.get() >= 1), "connected to the PC on screen");
                if (!pinned) { check(got == null, "a device this phone does not pin says nothing about other companies"); link.stop(); continue; }
                check(got != null && Json.write(got).equals(Json.write(leave)) && heard.isEmpty(), "each leave comes as the PC wrote it, anything else is passed over");
                check(shown.frames.stream().noneMatch(frame -> "carriedHeard".equals(frame.get("t"))), "nothing is answered before the app made sure");
                answers.poll().run();
                check(waitFor(() -> shown.frames.stream().anyMatch(frame -> "carriedHeard".equals(frame.get("t")))), "then the PC hears it");
                Map<String, Object> back = null;
                for (Map<String, Object> frame : shown.frames) if ("carriedHeard".equals(frame.get("t"))) back = frame;
                check(Json.write(back).equals("{\"t\":\"carriedHeard\",\"user\":\"per_ana0000000\",\"at\":1790000000000,\"by\":\"" + leave.get("by") + "\"}"), "naming that leave and nothing else: " + back);
                check(meeting.registered.get() == 1 && link.pcName() != null, "without a second registration, and the link on screen stays");
                link.stop();
            }
        }
    }

    // ------------------------------------------------------------------ helpers

    private static final class Told {
        final LinkedBlockingQueue<LeaveTeller.End> end = new LinkedBlockingQueue<>();
        final java.util.Set<String> away = java.util.concurrent.ConcurrentHashMap.newKeySet();
    }

    private static Told tell(PhoneConnection.Paired paired, BooleanSupplier goOn) { return tell(paired, false, goOn); }

    private static Told tell(PhoneConnection.Paired paired, boolean alone, BooleanSupplier goOn) {
        Told told = new Told();
        start(() -> told.end.offer(LeaveTeller.tell(paired, WISHED, alone, told.away, () -> null, goOn, line -> {})));
        return told;
    }

    private static void start(Runnable task) {
        Thread thread = new Thread(task, "leave-teller-test");
        thread.setDaemon(true);
        thread.start();
    }

    private static PhoneConnection.Paired paired(FakeMeeting meeting, byte[] seed, Membership company, FakeMeeting.Pc... pcs) {
        List<PhoneConnection.Pc> pins = new ArrayList<>();
        for (FakeMeeting.Pc pc : pcs) pins.add(pc.pinned());
        return new PhoneConnection.Paired(meeting.url(), Crypto.b64url(seed), "dev_phone", pins, company);
    }

    private static Map<String, Object> cert(byte[] companySeed, int device, String key) {
        String company = Crypto.b64url(Crypto.ed25519Public(companySeed));
        return Json.map("company", company, "device", device, "user", 2, "key", key, "sig", Crypto.b64url(Crypto.sign(companySeed, Crypto.utf8(Proofs.certText(company, device, 2, key)))));
    }

    private static Map<String, Object> sample() { return Json.object(SAMPLE); }

    /** A leave of `keys` signed with the key of `signer`, said to be by `by`. */
    private static Map<String, Object> leave(FakeMeeting.Pc signer, String by, String... keys) {
        String text = "wf-left-v1|per_ana0000000|" + String.join(",", keys) + "|" + WISHED + "|" + by;
        return Json.map("user", "per_ana0000000", "keys", Arrays.asList((Object[]) keys), "at", WISHED, "by", by, "sig", Crypto.b64url(Crypto.sign(signer.seed, Crypto.utf8(text))));
    }

    private static byte[] seed(int value) { byte[] out = new byte[32]; Arrays.fill(out, (byte) value); return out; }

    private static boolean isHeard(Map<String, Object> frame) { return "leftHeard".equals(frame.get("t")); }

    private static boolean heardBack(FakeMeeting.Pc pc) throws InterruptedException { return heardBack(pc, 5_000); }

    private static boolean heardBack(FakeMeeting.Pc pc, long ms) throws InterruptedException {
        for (long until = System.currentTimeMillis() + ms; System.currentTimeMillis() < until;) {
            Map<String, Object> frame = pc.frames.poll(50, TimeUnit.MILLISECONDS);
            if (frame != null && isHeard(frame)) return frame.size() == 1;
        }
        return false;
    }

    private static boolean waitFor(BooleanSupplier condition) throws InterruptedException {
        for (int i = 0; i < 500; i++) { if (condition.getAsBoolean()) return true; Thread.sleep(20); }
        return condition.getAsBoolean();
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
