// Owns: checks of a request to join a company that goes both ways at once (PairLanes): by number, QR code and join code; an older PC
// behind our server beside a newer one over the public relays; whichever has the claim first, the other keeps nothing; and the
// sentence at each end. The server is FakeWs with RemotePairTest's PC behind it; the new way's other side is played here at its door.
// Never: a real network, or the new way's own proof (find/PairingTest, find/PairWithPc).
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Asker;
import com.teydralab.autark.android.relay.find.Pairing;
import com.teydralab.autark.android.relay.find.Qr;
import com.teydralab.autark.android.relay.find.Rules;
import java.io.IOException;
import java.lang.reflect.Constructor;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;

public final class PairLanesTest {
    private static final byte[] PC_SEED = fill(0x22);
    private static final String PC = pub(PC_SEED), FOUR = "4536";
    private static PairTargetTest.Company own, other;
    private static int assertions;

    private PairLanesTest() {}

    public static void main(String[] args) throws Exception {
        PairTargetTest.Company[] both = PairTargetTest.sameDigits();
        own = both[0];
        other = both[1];
        byNumber();
        withoutServer();
        byQrCode();
        byJoinCode();
        olderPc();
        oldestPc();
        olderPcWithJoinCode();
        joinCodeOnce();
        newFirst();
        oldFirst();
        declined();
        wrongDigits();
        nobody();
        olderComesLater();
        cancelled();
        heldAlready();
        notThisCompany();
        olderMyId();
        System.out.println(assertions + " assertions about both ways of joining a company passed.");
        System.exit(0); // the waiting searches of a scene are of no more use
    }

    private static void byNumber() throws Exception {
        try (Run run = new Run()) {
            run.join(own.digits).begun();
            equal(Arrays.asList("digits " + FOUR), run.shown, "the four digits show at once, without a device");
            equal(own.digits + " " + FOUR, run.door.to, "asked for by the number");
            Map<String, Object> dev = map(run.door.about.get("dev"));
            check(run.door.me.key().equals(dev.get("pub")) && "phone".equals(dev.get("kind")) && "Pixel 8".equals(dev.get("name")), "it says which phone asks");
            equal("Isa", run.door.about.get("name"), "and who joins");
            run.door.app.found(met(own.key));
            equal(Arrays.asList("digits " + FOUR, "right false"), run.shown, "now somebody there presses Accept");
            run.keep(own).ends();
            check(run.paired != null && own.key.equals(run.paired.company.companyPub), "joined: " + run.why);
            check(run.paired.answered.equals(Crypto.fingerprint(Crypto.fromB64url(PC))) && "dev_phone0000000000001".equals(run.paired.deviceId), "with the device that answered, under the name the company gave");
            check(run.paired.seed.equals(Crypto.b64url(run.lanes.seed)), "the key that was accepted is the key it keeps");
            equal("", run.word, "the other device hears nothing before the phone stored it");
            run.pairing.stored(true);
            run.pairing.stored(false);
            equal("yes", run.word, "and hears it once");
        }
    }

    /** Our server is away for good: nobody notices. */
    private static void withoutServer() throws Exception {
        try (Run run = new Run()) {
            run.server.close();
            run.join(own.digits).begun();
            run.door.app.found(met(own.key));
            run.keep(own).ends();
            check(run.paired != null, "joined without our server: " + run.why);
            equal(Arrays.asList("digits " + FOUR, "right false"), run.shown, "not a word about the server");
        }
    }

    private static void byQrCode() throws Exception {
        Qr code = new Qr(ProofV2.COMPANY, sha(PC), fill16(7), Collections.singletonList("192.168.1.2:47900"));
        try (Run run = new Run()) {
            run.join(code.text()).begun();
            equal(Collections.singletonList("192.168.1.2:47900"), run.door.places, "it asks in the own network too");
            check(run.shown.isEmpty(), "no digits with a QR code");
            run.door.app.found(met(own.key));
            equal(Arrays.asList("right true"), run.shown, "the QR code fits, Accept stays");
            run.keep(own).ends();
            check(run.paired != null, "joined: " + run.why);
            check(run.server.texts.isEmpty(), "our server hears nothing of it");
        }
        try (Run run = new Run()) {
            run.join(code.text()).ends();
            equal(PairLanes.NO_QR_DEVICE, run.why, "the one device that shows it does not answer");
            check(run.door.stopped, "nothing asks on");
        }
        try (Run run = new Run()) {
            run.join(code.text()).begun();
            run.door.app.end("ended");
            run.ends();
            equal(PairLanes.CODE_OVER, run.why, "the QR code has ended");
        }
    }

    private static void byJoinCode() throws Exception {
        try (Run run = new Run()) {
            run.join(invite(own, PC)).begun();
            check(!run.door.about.containsKey("name") && !run.asked, "the code says who joins, nobody is asked");
            run.door.app.found(met(own.key));
            check(run.shown.isEmpty(), "nothing to compare and nothing to accept");
            run.keep(own).ends();
            check(run.paired != null, "joined: " + run.why);
        }
        try (Run run = new Run()) {
            run.join(invite(own, PC)).ends();
            equal(PairLanes.NO_INVITE_DEVICE, run.why, "the device that made it is off");
        }
    }

    /** Only an older PC is there: it asks for eight digits, and they end in the four that stand on the screen. */
    private static void olderPc() throws Exception {
        try (Run run = new Run()) {
            run.pc.types = true;
            run.online();
            run.join(own.digits);
            eventually(() -> run.shown.size() == 2, "both kinds of digits show");
            String eight = run.pc.code + FOUR;
            check(run.shown.contains("digits " + FOUR) && run.shown.contains("older " + eight), "the four, and the eight of the older version: " + run.shown);
            eventually(() -> run.kinds().contains("remote2"), "the older PC shows it");
            equal("q1|rk1", Json.str(run.body("remote2"), "ask2"), "a PC that hears both can tell they are one");
            run.pc.hand = eight;
            run.ends();
            check(run.paired != null && own.key.equals(run.paired.company.companyPub), "joined: " + run.why);
            check(run.door.stopped, "the new way ends");
            run.pairing.stored(true); // the old way waits for no word
        }
    }

    /** An even older one shows four digits of its own, and they are typed here. */
    private static void oldestPc() throws Exception {
        try (Run run = new Run()) {
            run.online();
            run.join(own.digits);
            eventually(() -> run.check != null, "it asks for the other device's digits");
            check(run.shown.contains("digits " + FOUR), "the four of the newer version stand there too");
            equal(CodeCheck.Answer.SAME, run.check.type(run.pc.code), "they fit");
            run.ends();
            check(run.paired != null, "joined: " + run.why);
        }
        try (Run run = new Run()) {
            run.online();
            run.join(own.digits);
            eventually(() -> run.check != null, "it asks for the other device's digits");
            run.door.app.found(met(own.key)); // meanwhile the four were typed on a newer PC
            run.keep(own).ends();
            check(run.paired != null && run.check.type(run.pc.code) == CodeCheck.Answer.ENDED, "the question for the older one is over");
        }
    }

    private static void olderPcWithJoinCode() throws Exception {
        try (Run run = new Run()) {
            run.pc.invites = true;
            run.online();
            run.join(invite(own, PC)).ends();
            check(run.paired != null, "joined through our server: " + run.why);
            check(run.kinds().contains("remoteInvite") && run.shown.isEmpty() && run.door.stopped, "the code was enough");
        }
        try (Run run = new Run()) { // it knows no join codes
            run.online();
            run.join(invite(own, PC)).ends();
            check(run.paired == null && !run.kinds().contains("remoteInvite"), "the secret stays here: " + run.why);
        }
    }

    /** The code works once. When the new way has it, the secret does not go out through our server as well. */
    private static void joinCodeOnce() throws Exception {
        try (Run run = new Run()) {
            run.pc.invites = true;
            run.online();
            run.hold = "remote1";
            run.join(invite(own, PC)).begun();
            eventually(() -> run.kinds().contains("remote1"), "our server's PC was reached");
            run.door.app.found(met(own.key));
            run.hold = null;
            run.keep(own).ends();
            Thread.sleep(300);
            check(run.paired != null && !run.kinds().contains("remoteInvite"), "one way alone gave the code");
        }
    }

    /** Both are there and both show the request; the digits are typed on the newer PC. */
    private static void newFirst() throws Exception {
        try (Run run = new Run()) {
            run.pc.types = true;
            run.online();
            run.join(own.digits);
            eventually(() -> run.shown.size() == 2 && run.kinds().contains("remote3"), "both wait");
            run.door.app.found(met(own.key));
            eventually(() -> run.kinds().contains("remoteCancel"), "the older PC hears that it is over: " + run.kinds());
            run.pc.hand = run.pc.code + FOUR; // too late
            run.keep(own).ends();
            check(run.paired != null && run.paired.seed.equals(Crypto.b64url(run.lanes.seed)), "joined: " + run.why);
            run.pairing.stored(true);
            equal("yes", run.word, "one company, stored once");
        }
    }

    private static void oldFirst() throws Exception {
        try (Run run = new Run()) {
            run.pc.types = true;
            run.online();
            run.join(own.digits);
            eventually(() -> run.shown.size() == 2, "both wait");
            run.pc.hand = run.pc.code + FOUR;
            run.ends();
            check(run.paired != null && run.door.stopped, "joined through the older PC: " + run.why);
            run.door.app.found(met(own.key));
            run.keep(own);
            equal("no", run.word, "the newer PC takes back what came too late");
            run.pairing.stored(true);
            equal("no", run.word, "and nothing changes that");
        }
    }

    private static void declined() throws Exception {
        try (Run run = new Run()) {
            run.pc.types = true;
            run.online();
            run.join(own.digits);
            eventually(() -> run.shown.size() == 2 && run.kinds().contains("remote3"), "both wait");
            run.door.app.end("declined");
            run.ends();
            equal(PairLanes.DECLINED, run.why, "declined on the newer PC");
            eventually(() -> run.kinds().contains("remoteCancel"), "the older one stops showing it");
        }
        try (Run run = new Run()) {
            run.pc.types = true;
            run.pc.declinedThen = Json.map("ok", true, "status", "declined");
            run.online();
            run.join(own.digits);
            eventually(() -> run.shown.size() == 2, "both wait");
            run.pc.hand = run.pc.code + FOUR;
            run.ends();
            check(run.paired == null && run.why.contains("declined") && run.door.stopped, "declined on the older PC: " + run.why);
        }
    }

    private static void wrongDigits() throws Exception {
        try (Run run = new Run()) {
            run.join(own.digits).begun();
            run.door.app.end("wrong");
            run.ends();
            equal(PairLanes.WRONG, run.why, "wrong three times");
        }
    }

    private static void nobody() throws Exception {
        try (Run run = new Run()) {
            run.join(own.digits).begun();
            Thread.sleep(700);
            check(run.thread.isAlive() && run.shown.size() == 1, "nobody yet: the digits stand, and no word that nobody is there");
            run.door.app.end("late");
            run.ends();
            equal(PairLanes.NOTHING, run.why, "nobody until the end");
        }
        try (Run run = new Run()) {
            run.join(own.digits).begun();
            run.door.app.found(met(own.key));
            run.door.app.end("late");
            run.ends();
            equal(PairLanes.NOT_IN_TIME, run.why, "the digits were right, Accept never came");
        }
    }

    /** The older PC is turned on while the digits stand. */
    private static void olderComesLater() throws Exception {
        try (Run run = new Run()) {
            run.pc.types = true;
            run.join(own.digits).begun();
            Thread.sleep(400);
            run.online();
            eventually(() -> run.shown.size() == 2, "its eight digits join the four");
            run.pc.hand = run.pc.code + FOUR;
            run.ends();
            check(run.paired != null, "joined: " + run.why);
        }
    }

    private static void cancelled() throws Exception {
        try (Run run = new Run()) {
            run.pc.types = true;
            run.online();
            run.join(own.digits);
            eventually(() -> run.shown.size() == 2 && run.kinds().contains("remote3"), "both wait");
            run.pairing.cancel();
            run.ends();
            check(run.paired == null && run.door.stopped, "over at once");
            eventually(() -> run.kinds().contains("remoteCancel"), "the older PC hears it");
        }
        try (Run run = new Run()) { // left while the phone still asks who joins
            run.pairing.whoJoins = () -> run.asked = true;
            run.join(own.digits);
            eventually(() -> run.asked, "it asks who joins");
            run.pairing.cancel();
            run.ends();
            check(run.door.app == null && run.shown.isEmpty(), "nothing went out");
        }
    }

    private static void heldAlready() throws Exception {
        try (Run run = new Run()) {
            run.pairing.have = Collections.singletonList(own.key);
            run.join(own.digits).begun();
            run.door.app.found(met(own.key));
            run.ends();
            check(PairLanes.HERE.equals(run.why) && run.door.stopped, "it is here already: " + run.why);
        }
    }

    /** Another company with the same nine digits, or a device that gives another company than it proved. */
    private static void notThisCompany() throws Exception {
        try (Run run = new Run()) {
            run.join(own.digits).begun();
            run.door.app.found(met(own.key));
            run.keep(other).ends();
            check(run.paired == null && PairLanes.UNREADABLE.equals(run.why), "not the company that proved itself: " + run.why);
            equal("no", run.word, "and that device takes it back");
        }
        try (Run run = new Run()) {
            run.join(Crypto.companyId(pub(fill(0xc1))));
            run.begun();
            run.door.app.found(met(own.key));
            run.keep(own).ends();
            check(run.paired == null && "no".equals(run.word), "not the number that was asked for");
        }
    }

    /** Nine digits can be an older My ID: only our server knows it, and no company is asked for. */
    private static void olderMyId() throws Exception {
        String mine = Crypto.personalId(own.key, 1);
        try (Run run = new Run(mine, "personal", 1)) {
            run.pc.types = true;
            run.online();
            run.hearFirstMs = 5_000;
            run.join(mine);
            eventually(() -> run.shown.size() == 1 || !run.thread.isAlive(), "its eight digits show");
            check(run.shown.size() == 1 && run.shown.get(0).startsWith("type ") && run.door.app == null, "the new way stays out of it: " + run.shown + run.why);
            run.pc.hand = run.shown.get(0).substring(5);
            run.ends();
            check(run.paired != null, "joined as before: " + run.why);
        }
    }

    // ----------------------------------------------------------------

    /** The new way's other side. */
    private static final class Played implements PairLanes.Door {
        volatile String to;
        volatile Collection<String> places;
        volatile Rules.Self me;
        volatile Map<String, Object> about;
        volatile Asker.App app;
        volatile boolean stopped;
        String number;
        @Override public String digits() { return FOUR; }
        @Override public PairLanes.Asked ask(Pairing.To to, Collection<String> places, Rules.Self me, Map<String, Object> about, Asker.App app) {
            this.to = number + " " + FOUR;
            this.places = places;
            this.me = me;
            this.about = about;
            this.app = app;
            return new PairLanes.Asked() {
                @Override public String both() { return "q1|rk1"; }
                @Override public void stop() { stopped = true; }
            };
        }
    }

    private static final byte[] SESSION = fill(5), Q = fill16(6);

    private static Rules.Met met(String company) throws Exception {
        Constructor<Rules.Met> made = Rules.Met.class.getDeclaredConstructor(String.class, String.class, byte[].class, String.class, byte[].class);
        made.setAccessible(true);
        return made.newInstance(company, PC, SESSION, "join", Q);
    }

    private static final class Run implements AutoCloseable {
        final FakeWs server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS);
        final RemotePairTest.StandIn pc;
        final Played door = new Played();
        final List<Map<String, Object>> seen = new CopyOnWriteArrayList<>();
        final List<String> shown = new CopyOnWriteArrayList<>();
        final PhoneConnection.Pairing pairing = new PhoneConnection.Pairing();
        long hearFirstMs = 150;
        PairLanes lanes;
        Thread thread;
        volatile boolean asked;
        /** This kind of message waits for its answer while it is set. */
        volatile String hold;
        volatile String word = "";
        volatile CodeCheck check;
        volatile PhoneConnection.Paired paired;
        volatile String why;

        Run() throws IOException { this(own.digits, "company", 0); }

        Run(String digits, String kind, long user) throws IOException {
            pc = new RemotePairTest.StandIn(digits, kind, user);
            pc.certSeed = pc.grantSeed = own.seed;
            pairing.whoJoins = () -> { asked = true; pairing.choose("Isa", true); };
            server.device = body -> {
                seen.add(body);
                String said = String.valueOf(body.get("kind"));
                if ("remote1".equals(said)) pc.grantFor = Json.str(map(body.get("device")), "pub");
                try {
                    while (said.equals(hold)) Thread.sleep(5);
                    return pc.send(body, 0);
                } catch (IOException | InterruptedException failed) { return null; }
            };
        }

        /** The older PC is known to our server. */
        void online() {
            String box = Crypto.b64url(server.box[1]);
            server.foundEntries = Json.write(Collections.singletonList(Json.map("pub", PC, "as", 1, "box", box, "boxSig", signed(PC_SEED, "wf-relay-v1|box|" + box),
                    "cert", Json.map("company", own.key, "device", 1, "user", 1, "key", PC, "sig", signed(own.seed, Proofs.certText(own.key, 1, 1, PC))))));
        }

        Run join(String code) {
            PairTarget target = PairTarget.of(code);
            door.number = target.digits;
            lanes = new PairLanes(server.url(), target, "Pixel 8", pairing, new PhoneConnection.Codes() {
                @Override public void code(String digits, String pcName, String joining) { if (!paired()) shown.add("code " + digits); }
                @Override public void type(String digits, String pcName, String joining) { shown.add("type " + digits); }
                @Override public void check(CodeCheck of) { check = of; }
                @Override public void digits(String four) { shown.add("digits " + four); }
                @Override public void older(String eight) { shown.add("older " + eight); }
                @Override public void right(boolean scanned) { shown.add("right " + scanned); }
                private boolean paired() { return check != null; } // after the check an older PC's own digits stand once more
            }, door);
            lanes.hearFirstMs = hearFirstMs;
            lanes.againMs = 300;
            lanes.soonMs = 900;
            thread = new Thread(() -> {
                try { paired = lanes.run(); } catch (IOException | RuntimeException failed) { why = String.valueOf(failed.getMessage()); }
            }, "pair-lanes-test");
            thread.setDaemon(true);
            thread.start();
            return this;
        }

        Run begun() throws InterruptedException {
            eventually(() -> door.app != null && (lanes.four == null || !shown.isEmpty()), "the new way asks");
            return this;
        }

        /** The other device's last word: this company, for this phone. */
        Run keep(PairTargetTest.Company company) {
            RemotePairTest.StandIn maker = new RemotePairTest.StandIn(company.digits, "company", 0);
            maker.grantSeed = company.seed;
            maker.grantFor = door.me.key();
            Map<String, Object> done = Json.map("grant", Proofs.sealGrant(SESSION, Q, Json.write(maker.grant())), "dev", Json.map("id", "dev_pc0000000001", "name", "Büro-PC", "kind", "pc", "pub", PC));
            try {
                door.app.keep(done, met(own.key), new Asker.Kept() {
                    @Override public void yes(Map<String, Object> back) { word += "yes"; }
                    @Override public void no() { word += "no"; }
                });
            } catch (Exception broken) { throw new AssertionError(broken); }
            return this;
        }

        void ends() throws InterruptedException {
            thread.join(8_000);
            check(!thread.isAlive(), "it ends; shown " + shown + ", asked " + kinds());
        }

        List<String> kinds() {
            List<String> out = new ArrayList<>();
            for (Map<String, Object> body : seen) out.add(String.valueOf(body.get("kind")));
            return out;
        }

        Map<String, Object> body(String kind) {
            for (Map<String, Object> body : seen) if (kind.equals(body.get("kind"))) return body;
            throw new AssertionError("no " + kind);
        }

        @Override public void close() throws IOException { pairing.cancel(); server.close(); }
    }

    /** A join code as the PC writes it: which device made it, and a secret. */
    private static String invite(PairTargetTest.Company company, String device) {
        byte[] whole = Arrays.copyOf(ProofV2.bind(company.key, device), 32);
        System.arraycopy(fill16(9), 0, whole, 16, 16);
        return "AJ1-" + company.digits + "-" + Crypto.b64url(whole);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> map(Object value) { return (Map<String, Object>) value; }

    private static void eventually(BooleanSupplier condition, String what) throws InterruptedException {
        long end = System.nanoTime() + 5_000_000_000L;
        while (!condition.getAsBoolean() && System.nanoTime() < end) Thread.sleep(5);
        check(condition.getAsBoolean(), what);
    }

    private static byte[] sha(String key) {
        try { return java.security.MessageDigest.getInstance("SHA-256").digest(Crypto.fromB64url(key)); } catch (java.security.GeneralSecurityException none) { throw new AssertionError(none); }
    }
    private static String pub(byte[] seed) { return Crypto.b64url(Crypto.ed25519Public(seed)); }
    private static String signed(byte[] seed, String text) { return Crypto.b64url(Crypto.sign(seed, Crypto.utf8(text))); }
    private static byte[] fill(int value) { byte[] out = new byte[32]; Arrays.fill(out, (byte) value); return out; }
    private static byte[] fill16(int value) { return Arrays.copyOf(fill(value), 16); }
    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual, String what) { check(expected.equals(actual), what + " – expected " + expected + ", got " + actual); }
}
