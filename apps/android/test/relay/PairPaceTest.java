// Pairing has its own monotonic clock. No live service or wall-clock minute here.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

public final class PairPaceTest {
    private final PhoneConnection.Pairing pairing = new PhoneConnection.Pairing();
    private final List<Long> finds = new ArrayList<>();
    private long now;
    private boolean back;
    private final PairPace pace = new PairPace(pairing, ms -> {
        now += ms;
        if (back) pairing.cancelled = true;
    });

    private PairPaceTest() { pairing.clock = () -> now; }

    public static void main(String[] args) throws Exception {
        new PairPaceTest().longGrant(0);
        new PairPaceTest().longGrant(11);
        new PairPaceTest().cancel();
        sharedLimit();
        System.out.println("Pairing pace, cancellation and shared limit passed.");
    }

    private void find(boolean cancel) throws IOException {
        pace.before(cancel);
        int n = finds.size(), limit = cancel ? 10 : 9;
        if (n >= limit) check(now - finds.get(n - limit) > 60_000, "rolling minute");
        if (n > 0) check(now - finds.get(n - 1) < 60_000, "grant still held");
        finds.add(now);
        pace.spent();
    }

    private void longGrant(int pending) throws IOException {
        // Initial, after account (remote1), remote2, two wrong, correct, acceptance.
        for (int i = 0; i < 7; i++) find(false);
        check(now == 0, "ordinary pairing goes straight through");
        for (int i = 0; i < pending; i++) { now += 3_000; find(false); }
        long accepted = now;
        for (int i = 0; i < 37; i++) find(false);
        check(now - accepted < 600_000, "all pieces within the holding time");
    }

    private void cancel() throws IOException {
        for (int i = 0; i < 9; i++) find(false);
        long at = now;
        check(at == 40_200, "ninth lookup spread out");
        back = true;
        try { find(false); throw new AssertionError("lookup after Back"); }
        catch (IOException stopped) { check("Cancelled.".equals(stopped.getMessage()), "Back ends pacing"); }
        find(true);
        check(now - at <= 50, "cancel has the tenth slot without waiting");
    }

    private static void sharedLimit() throws Exception {
        try (FakeWs server = new FakeWs(FakeWs.Mode.RELAY_SILENT)) {
            server.challenge = Json.write(Json.map("t", "challenge", "n", "n", "max", 2, "companyNumbers", 1));
            PhoneConnection.Pairing pairing = new PhoneConnection.Pairing();
            PairWay way = new PairWay(server.url(), Crypto.newSeed(), pairing);
            try {
                server.texts.remove(); // hello
                PairTarget target = PairTarget.of(Crypto.companyId(Crypto.b64url(Crypto.ed25519Public(Crypto.newSeed())), true));
                FutureTask<String> lookup = new FutureTask<>(() -> {
                    try { way.find(target); throw new AssertionError("not blocked"); }
                    catch (RelayLink.SearchLimit limit) { return limit.getMessage(); }
                });
                new Thread(lookup).start();
                Map<String, Object> frame = Json.object(server.texts.poll(3, TimeUnit.SECONDS));
                check("company".equals(frame.get("kind")), "new Company ID lookup");
                server.push(Json.write(Json.map("t", "error", "ref", frame.get("ref"), "code", "blocked", "wait", 19)));
                check(lookup.get(3, TimeUnit.SECONDS).contains("19 seconds"), "the server's wait reaches the person");
                try { way.find(target); throw new AssertionError("retry"); }
                catch (RelayLink.SearchLimit limit) { check(server.texts.isEmpty() && server.accepted.get() == 1, "no retry or reconnect"); }
            } finally { pairing.end(); }
        }
    }

    private static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
}
