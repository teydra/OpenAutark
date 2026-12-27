// Owns: Back on the phone while a device of the company is asked (PhonePairing over a real RelayLink, FakeWs as the meeting
// server, RemotePairTest's stand-in as the accepting PC): cancel() returns at once, the PC hears one authenticated
// remoteCancel before the link closes – in the open wait and while remote2 is under way – nothing is sent where nothing was
// asked, and neither a PC that does not answer nor a network that takes no byte holds the link much longer than 3 s.
// Never: what the PC does with it (the desktop's pair-cancel.test.ts).
package com.teydralab.autark.android.relay;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;

public final class PairCancelTest {
    private static int assertions;
    private static final byte[] COMPANY_SEED = fill(0xc1), PC_SEED = fill(0x22);
    private static final String COMPANY = Crypto.b64url(Crypto.ed25519Public(COMPANY_SEED)), PC = Crypto.b64url(Crypto.ed25519Public(PC_SEED));
    private static final String ID = Crypto.companyId(COMPANY);

    public static void main(String[] args) throws Exception {
        cancelled("remote3", true, "Back during the open wait");
        cancelled("remote2", true, "Back while the code is being agreed");
        cancelled("remote3", false, "the PC does not answer the cancel");
        nothingAsked();
        stalled();
        System.out.println(assertions + " pairing cancel assertions passed.");
    }

    /** The PC leaves `open` without an answer; the person goes back meanwhile. */
    private static void cancelled(String open, boolean answers, String what) throws Exception {
        try (Run run = new Run(open, answers)) {
            eventually(() -> run.kinds().contains(open) || !run.thread.isAlive(), what + ": " + open + " is asked");
            check(run.kinds().contains(open), what + ": " + open + " is open, not " + run.ending + " after " + run.kinds());
            long since = System.nanoTime();
            run.pairing.cancel();
            check((System.nanoTime() - since) / 1_000_000 < 200, what + ": the screen goes back at once");
            eventually(() -> run.kinds().contains("remoteCancel"), what + ": the PC hears it");
            if (answers) check(run.thread.isAlive() && !run.server.last.isClosed(), what + ": the link stays until the PC has it");
            run.ended(what);
            equal(1, Collections.frequency(run.kinds(), "remoteCancel"), what + ": told once");
            equal("remoteCancel", run.kinds().get(run.kinds().size() - 1), what + ": nothing is asked after it");
            check(run.authentic, what + ": with the session's MAC");
        }
    }

    private static void nothingAsked() throws Exception {
        try (Run run = new Run("remote1", true)) {
            eventually(() -> run.kinds().contains("remote1"), "remote1 is open");
            run.pairing.cancel();
            run.ended("nothing asked");
            equal(Arrays.asList("remote1"), run.kinds(), "no session, nothing to cancel");
        }
    }

    /** The server reads nothing any more and the socket is full: every write blocks, the cancel's too. */
    private static void stalled() throws Exception {
        try (Run run = new Run("remote3", true, true)) {
            eventually(() -> run.kinds().contains("remote3"), "stalled: remote3 is asked");
            java.lang.reflect.Field field = RelayLink.class.getDeclaredField("socket");
            field.setAccessible(true);
            WebSocketClient socket = (WebSocketClient) field.get(run.pairing.link);
            java.util.concurrent.atomic.AtomicLong sent = new java.util.concurrent.atomic.AtomicLong();
            Thread filler = new Thread(() -> {
                try { while (true) { socket.sendBinary(new byte[64 * 1024]); sent.incrementAndGet(); } } catch (java.io.IOException done) { /* the link was ended */ }
            }, "pair-cancel-filler");
            filler.setDaemon(true);
            filler.start();
            long before;
            do { before = sent.get(); Thread.sleep(500); } while (sent.get() != before);
            check(filler.isAlive() && run.thread.isAlive(), "stalled: a write is stuck, the pairing still waits");
            long since = System.nanoTime();
            run.pairing.cancel();
            run.thread.join(6_000);
            check(!run.thread.isAlive(), "stalled: the pairing ends although nothing can be written");
            check((System.nanoTime() - since) / 1_000_000 < 5_000, "stalled: within its bound");
            check(socket.isClosed(), "stalled: the link is closed");
        }
    }

    /** One pairing on its own thread. */
    private static final class Run implements AutoCloseable {
        final FakeWs server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS);
        final RemotePairTest.StandIn pc = new RemotePairTest.StandIn(ID, "company", 0);
        final List<Map<String, Object>> seen = new CopyOnWriteArrayList<>();
        final PhoneConnection.Pairing pairing = new PhoneConnection.Pairing();
        final Thread thread;
        volatile boolean authentic;
        final boolean stall;
        volatile String ending = "still running";

        Run(String open, boolean answers) throws Exception { this(open, answers, false); }

        Run(String open, boolean answers, boolean stall) throws Exception {
            this.stall = stall;
            String box = Crypto.b64url(server.box[1]);
            Map<String, Object> cert = Json.map("company", COMPANY, "device", 1, "user", 1, "key", PC, "sig", Crypto.b64url(Crypto.sign(COMPANY_SEED, Crypto.utf8(Proofs.certText(COMPANY, 1, 1, PC)))));
            server.foundEntries = Json.write(Arrays.asList(Json.map("pub", PC, "box", box, "boxSig", Crypto.b64url(Crypto.sign(PC_SEED, Crypto.utf8("wf-relay-v1|box|" + box))), "cert", cert)));
            server.device = (body) -> {
                seen.add(body);
                String kind = String.valueOf(body.get("kind"));
                if ("remoteCancel".equals(kind)) {
                    authentic = pc.mac("remote-cancel").equals(body.get("mac"));
                    if (!answers) return null;
                    try { Thread.sleep(300); } catch (InterruptedException error) { return null; }
                    return Json.map("ok", true);
                }
                if (open.equals(kind)) {
                    if (stall) try { Thread.sleep(60_000); } catch (InterruptedException error) { return null; }
                    return null;
                }
                try { return pc.send(body, 0); } catch (java.io.IOException error) { return null; }
            };
            thread = new Thread(() -> {
                try { PhonePairing.pair(server.url(), PairTarget.company(COMPANY), "Pixel 8", pairing, (code, name, joining) -> {}); }
                catch (java.io.IOException | RuntimeException error) { ending = String.valueOf(error); } // after cancel() nobody is shown it
            }, "pair-cancel-test");
            thread.setDaemon(true);
            thread.start();
        }

        List<String> kinds() {
            List<String> out = new java.util.ArrayList<>();
            for (Map<String, Object> body : seen) out.add(String.valueOf(body.get("kind")));
            return out;
        }

        /** The thread ends and the link closes, at the latest after the 3 s the cancel may take. */
        void ended(String what) throws InterruptedException {
            thread.join(5_000);
            check(!thread.isAlive(), what + ": the pairing ends");
            eventually(() -> server.last.isClosed(), what + ": the link closes");
        }

        @Override public void close() throws java.io.IOException { server.close(); }
    }

    private static void eventually(BooleanSupplier condition, String what) throws InterruptedException {
        long end = System.nanoTime() + 5_000_000_000L;
        while (!condition.getAsBoolean() && System.nanoTime() < end) Thread.sleep(5);
        check(condition.getAsBoolean(), what);
    }

    private static byte[] fill(int value) { byte[] out = new byte[32]; Arrays.fill(out, (byte) value); return out; }
    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual, String what) { check(expected.equals(actual), what + " – expected " + expected + ", got " + actual); }
}
