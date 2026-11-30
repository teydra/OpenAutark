// Owns: the phone's links to all PCs of its company on a host JVM (B-084 M1) with fake channels – every online PC gets
// one (at most PcLinks.CAP), the page uses the first channel up and stays on it while it is open (owner 27.11.2026: no
// PC picker, no PC outranks another), moves at once when its PC drops, a PC that refused the page's token is passed
// over while another has not (each refuses once, the page never circles), a failed PC waits its backoff (short while
// the app is in front), and the pin comparison behind updatePcs.
// Never: a real tunnel or handshake (ReconnectTest and a phone do that).
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public final class LinksTest {
    private static int assertions;

    /** A channel stand-in: open until closed. */
    static final class Fake {
        final String name;
        boolean closed;
        Fake(String name) { this.name = name; }
    }

    public static void main(String[] args) throws Exception {
        allOnlineLinked();
        firstStays();
        failover();
        refusals();
        cap();
        retry();
        waits();
        pins();
        System.out.println(assertions + " multi-PC link assertions passed.");
    }

    private static PcLinks<Fake> links() { return new PcLinks<>(fake -> fake.closed); }

    private static List<String> fps(int n) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < n; i++) out.add("pc" + i);
        return out;
    }

    private static void allOnlineLinked() {
        PcLinks<Fake> links = links();
        List<String> order = Arrays.asList("notebook", "server", "office");
        Set<String> online = new HashSet<>(Arrays.asList("notebook", "server"));
        List<String> open = links.toOpen(order, online::contains, 0);
        check(open.equals(Arrays.asList("notebook", "server")), "every online pinned PC gets a channel, in pin order: " + open);
        for (String fp : open) links.put(fp, new Fake(fp));
        check(links.toOpen(order, online::contains, 0).isEmpty(), "a PC with an open channel is not opened again");
        online.add("office");
        check(links.toOpen(order, online::contains, 0).equals(Arrays.asList("office")), "a PC that comes online later is linked too");
        check(links.live() == 2 && links.live("server") && !links.live("office"), "live() counts the open channels");
    }

    private static void firstStays() {
        PcLinks<Fake> links = links();
        List<String> order = Arrays.asList("notebook", "server");
        Fake server = new Fake("server");
        links.put("server", server);
        check(links.pick(order) == server, "the first channel up takes the page, whatever the pin order");
        check("server".equals(links.usedPc()), "usedPc names the page's PC");
        Fake notebook = new Fake("notebook");
        links.put("notebook", notebook);
        check(links.pick(order) == server, "a PC linked later, first in the order or not, never takes the page off an open channel");
        check(links.pick(Arrays.asList("server", "notebook")) == server && links.pick(order) == server, "a new pin order alone does not move the page");
        PcLinks<Fake> both = links();
        Fake a = new Fake("a"), b = new Fake("b");
        both.put("b", b);
        both.put("a", a);
        check(both.pick(Arrays.asList("a", "b")) == a, "two channels up at once: the first in the phone's order");
    }

    private static void failover() {
        PcLinks<Fake> links = links();
        List<String> order = Arrays.asList("notebook", "server");
        Fake notebook = new Fake("notebook"), server = new Fake("server");
        links.put("server", server);
        check(links.pick(order) == server, "server first (the first up)");
        links.put("notebook", notebook);
        server.closed = true;
        check(links.used() == null, "a closed channel is no longer the page's");
        check(links.pick(order) == notebook, "the page moves to the other live channel at once");
        check(links.prune(order).isEmpty() && links.live() == 1, "prune forgets the closed channel");
        Fake back = new Fake("server again");
        links.put("server", back);
        check(links.pick(order) == notebook, "the PC back online does not take the page back: the page stays where it works");
        List<Fake> gone = links.prune(Arrays.asList("server"));
        check(gone.size() == 1 && gone.get(0) == notebook, "a PC no longer pinned is handed back to be closed");
        check(links.pick(Arrays.asList("server")) == back, "its PC unpinned, the page goes to the one left");
        back.closed = true;
        check(links.pick(Arrays.asList("server")) == null && links.usedPc() == null, "no channel left: no page PC");
    }

    // 16.11.2026 (F15/F22): a PC that refuses the page's token (4401) gives the page to the next PC that has not refused.
    private static void refusals() {
        PcLinks<Fake> links = links();
        List<String> order = Arrays.asList("notebook", "server", "office");
        Fake notebook = new Fake("notebook"), server = new Fake("server");
        links.put("server", server);
        check(links.pick(order) == server, "the PC up first has the page");
        links.put("notebook", notebook);
        check(links.refuse("server") && !links.refuse("server"), "a refusal is news once");
        check(links.pick(order) == notebook, "after the refusal the page moves to the PC that has not refused");
        check(links.pick(order) == notebook, "and stays there: the refused PC does not take it back");
        check(links.refuse("notebook"), "the second PC refuses too");
        check(links.pick(order) == notebook, "every linked PC refused: the page stays where it is (it says 'Not paired')");
        Fake office = new Fake("office");
        links.put("office", office);
        check(links.pick(order) == office, "a PC linked later that has not refused takes the page");
        links.refuse("office");
        check(links.pick(order) == office, "each PC refuses at most once: no circling, the page stays");
        check(!links.refuse(null), "no page PC: nothing to refuse");
    }

    private static void cap() {
        PcLinks<Fake> links = links();
        List<String> order = fps(12);
        List<String> open = links.toOpen(order, fp -> true, 0);
        check(open.size() == PcLinks.CAP && PcLinks.CAP == 8, "at most 8 PCs are linked at once (" + open.size() + ")");
        for (String fp : open) links.put(fp, new Fake(fp));
        check(links.toOpen(order, fp -> true, 0).isEmpty(), "with 8 open channels no further PC is opened");
        links.all().get(0).closed = true;
        List<String> next = links.toOpen(order, fp -> true, 0);
        check(next.size() == 1 && next.get(0).equals("pc0"), "a closed slot is filled again, in pin order: " + next);
    }

    private static void retry() {
        PcLinks<Fake> links = links();
        List<String> order = Arrays.asList("a", "b");
        links.failed("a", 1_000, true);
        check(links.toOpen(order, fp -> true, 1_100).equals(Arrays.asList("b")), "a failed PC waits its backoff, the others do not");
        check(links.nextRetry(1_100) == 400, "nextRetry is the time until the failed PC is due (" + links.nextRetry(1_100) + ")");
        check(links.toOpen(order, fp -> true, 1_500).contains("a"), "after 0.5 s the failed PC is tried again");
        links.failed("a", 2_000, true);
        check(links.nextRetry(2_000) == 1_000, "the second failure waits 1 s");
        links.retryNow();
        check(links.toOpen(order, fp -> true, 2_000).contains("a") && links.nextRetry(2_000) == Long.MAX_VALUE, "check() makes every failed PC due at once");
        links.failed("a", 0, true);
        check(links.nextRetry(10_000) == Long.MAX_VALUE, "a due PC that is offline never makes the loop spin");
        links.retryNow();
        for (int i = 0; i < 6; i++) links.failed("a", 0, true);
        check(links.nextRetry(0) == com.teydralab.autark.android.phoneuse.Again.FRONT.max && links.nextRetry(0) == 2_000,
                "in front a failing PC with no channel up is tried every 2 s (" + links.nextRetry(0) + ")");
        links.retryNow();
        links.failed("a", 0, false);
        check(links.nextRetry(0) == 1_000, "behind, the backoff starts at 1 s (the LINK pace)");
        for (int i = 0; i < 5; i++) links.failed("a", 0, false);
        check(links.nextRetry(0) == 30_000, "behind, a failing PC with no channel up keeps the 30 s step (" + links.nextRetry(0) + ")");
        links.put("b", new Fake("b"));
        links.failed("a", 0, true);
        check(links.nextRetry(0) == 30_000, "while the page has a PC, one that keeps failing waits the LINK pace even in front (" + links.nextRetry(0) + ")");
        links.retryNow();
        links.failed("a", 0, true);
        check(links.nextRetry(0) == 1_000, "after check() or a PC coming online the backoff starts over (at 1 s: b serves the page)");
        Fake gone = new Fake("b");
        gone.closed = true; // b's channel ended
        links.put("b", gone);
        links.retryNow();
        links.failed("a", 0, true);
        check(links.nextRetry(0) == 500, "no channel serves the page: in front the backoff starts over at 0.5 s");
    }

    /** F7: the page's socket waits for a channel less than the page itself waits (protocol.ts OPEN_LIMIT_MS 5 s); other requests longer. */
    private static void waits() {
        check(StreamProxy.SOCKET_WAIT_MS <= 4_000 && StreamProxy.REQUEST_WAIT_MS > StreamProxy.SOCKET_WAIT_MS, "a socket waits well below the page's 5 s");
        check(StreamProxy.upgrade("GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"), "a WebSocket upgrade is the page's socket");
        check(StreamProxy.upgrade("GET /ws HTTP/1.1\r\nupgrade:  WebSocket \r\n\r\n"), "header name and value in any case");
        check(!StreamProxy.upgrade("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Upgrade: websocket\r\n\r\n") && !StreamProxy.upgrade("POST /rpc HTTP/1.1\r\n\r\n"), "a page load or an /rpc call is no socket");
    }

    private static void pins() {
        PhoneConnection.Pc a = new PhoneConnection.Pc("a", "ka", "Notebook", "d1"), b = new PhoneConnection.Pc("b", "kb", "Server", "d2");
        PhoneConnection.Pc renamed = new PhoneConnection.Pc("a", "ka", "Laptop", "d1");
        check(PhonePairing.samePins(Arrays.asList(a, b), Arrays.asList(b, renamed)), "order and names aside the pins are the same (no re-registration)");
        check(!PhonePairing.samePins(Arrays.asList(a), Arrays.asList(a, b)), "a new PC is a new pin");
    }

    private static void check(boolean condition, String what) {
        assertions++;
        if (!condition) throw new AssertionError(what);
    }
}
