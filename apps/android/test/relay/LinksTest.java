// Owns: the phone's links to all PCs of its company on a host JVM (B-084 M1) with fake channels – every online PC gets
// one (at most PcLinks.CAP), the page uses the first channel up and stays on it while it is open (owner 27.11.2026: no
// PC picker, no PC outranks another), moves at once when its PC drops, a PC that refused the page is passed
// over while another has not (each refuses once, the page never circles), a PC whose link protocol is below another
// linked PC's is behind and passed over the same way – also when the page sits on it (11.12.2026), a failed PC waits its backoff (short while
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
        wanted();
        heldByTheCall();
        timedPinsOnly();
        backToBackCalls(61_000); // expired while held
        backToBackCalls(59_000); // expires between calls
        overlappingCalls(59_000);
        overlappingCalls(62_000);
        monotonicPin();
        failover();
        refusals();
        behind();
        cap();
        retry();
        flapping();
        relinked();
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

    /** 21.1.69: a ring is answered on the PC that rang – the page is pinned to it for a while: onto its channel as soon as one is open
     *  (also one that comes back after a link flap), and it stays there; once the pin is over, and no call is live, it takes nothing. */
    private static void wanted() {
        PcLinks<Fake> links = links();
        List<String> order = Arrays.asList("notebook", "server");
        Fake notebook = new Fake("notebook"), server = new Fake("server");
        links.put("notebook", notebook);
        check(links.pick(order, 0) == notebook, "the page is on the notebook");
        links.want("server", 60_000, "first");
        check(links.pick(order, 1_000) == notebook, "no channel to the pinned PC: the page stays (a pin never blocks it)");
        links.put("server", server);
        check(links.pick(order, 2_000) == server && "server".equals(links.usedPc()), "its channel opens: the page rides it");
        check(links.pick(order, 3_000) == server, "and keeps it");
        server.closed = true; // the flap: the pinned PC's channel ends
        check(links.pick(order, 4_000) == notebook && "notebook".equals(links.usedPc()), "its channel dropped: the page rides another one meanwhile");
        Fake back = new Fake("server");
        links.put("server", back);
        check(links.pick(order, 5_000) == back, "the channel is back within the pin: the page returns to it");
        check(links.pick(order, 6_000) == back, "and keeps it");
        back.closed = true;
        check(links.pick(order, 7_000) == notebook, "dropped again: the page rides another channel");
        Fake late = new Fake("server");
        links.put("server", late);
        check(links.pick(order, 61_000) == notebook, "after the pin, with no call live, a channel that comes back takes nothing");

        PcLinks<Fake> expired = links();
        Fake only = new Fake("notebook");
        expired.put("notebook", only);
        check(expired.pick(order, 0) == only, "the page is on the notebook");
        expired.want("server", 10_000, "first");
        expired.put("server", new Fake("server"));
        check(expired.pick(order, 10_000) == only, "a pin that ran out takes nothing");
    }

    /** 21.1.123 (Vera on #583): the PC that rang is behind, so the rank would take the page off it when the pin's minute is up –
     *  in the middle of the call. A call live on it keeps the pin until its voice ends; a call live elsewhere keeps none. */
    private static void heldByTheCall() {
        List<String> order = Arrays.asList("notebook", "server");
        PcLinks<Fake> links = links();
        Fake notebook = new Fake("notebook"), server = new Fake("server");
        links.put("notebook", notebook, 0, 4);
        links.put("server", server, 0, 3); // the PC that rang is behind
        check(links.pick(order, 0) == notebook, "the rank has the page on the PC that is up to date");
        links.want("server", 60_000, "first");
        check(links.pick(order, 1_000) == server, "the ring pins it to the PC that rang");
        links.callLive(List.of("first"), 1_000);
        check(links.pick(order, 61_000) == server, "the call is live there when the minute is up: the page stays");
        links.callLive(List.of("first"), 62_000); // another live notification for the same call
        check(links.pick(order, 3_600_000) == server, "for as long as the call runs");
        server.closed = true;
        check(links.pick(order, 3_601_000) == notebook, "a flap in the call: the page rides another PC meanwhile");
        Fake back = new Fake("server");
        links.put("server", back, 0, 3);
        check(links.pick(order, 3_602_000) == back, "and returns: the call waits on that PC");
        links.callLive(List.of(), 3_603_000);
        check(links.pick(order, 3_603_000) == notebook, "the voice ended: the rank rules again");
        links.callLive(List.of("second"), 3_604_000);
        check(links.pick(order, 3_604_000) == notebook, "a later call holds no pin that ran out");

        PcLinks<Fake> early = links();
        Fake n = new Fake("notebook"), s = new Fake("server");
        early.put("notebook", n, 0, 4);
        early.put("server", s, 0, 3);
        early.want("server", 60_000, "first");
        early.pick(order, 1_000);
        early.callLive(List.of("first"), 1_000);
        early.callLive(List.of(), 2_000);
        check(early.pick(order, 2_000) == s, "a voice that ends within the minute leaves the pin its time");
        check(early.pick(order, 60_000) == n, "and the pin ends with the minute");

        PcLinks<Fake> elsewhere = links();
        Fake here = new Fake("notebook");
        elsewhere.put("notebook", here, 0, 4);
        elsewhere.pick(order, 0);
        elsewhere.want("server", 60_000, "first");
        elsewhere.callLive(List.of("first"), 1_000); // answered where the page is: the PC that rang had no channel
        check(elsewhere.pick(order, 61_000) == here, "a call live on another PC holds nothing");
        elsewhere.put("server", new Fake("server"), 0, 4);
        check(elsewhere.pick(order, 62_000) == here, "and the page is not pulled off it later");

        PcLinks<Fake> late = links(); // answered on another PC after the ring's tries; the ringing PC comes up inside the minute
        Fake nb = new Fake("notebook"), sv = new Fake("server");
        late.put("notebook", nb, 0, 4);
        late.want("server", 60_000, "first");
        check(late.pick(order, 0) == nb, "the PC that rang has no channel: the page is on the other PC");
        late.callLive(List.of("first"), 1_000);
        late.pick(order, 1_000);
        late.put("server", sv, 0, 4);
        check(late.pick(order, 30_000) == nb, "the ringing PC comes up mid-call: the page stays with the call");
        check(late.pick(order, 7_200_000) == nb, "and keeps staying while the voice runs");
    }

    private static void timedPinsOnly() {
        List<String> order = List.of("new", "old");
        for (String id : Arrays.asList(null, "", " ", " first", "first ", "call/1", "x".repeat(201))) {
            PcLinks<Fake> links = links();
            Fake newer = new Fake("new"), older = new Fake("old");
            links.put("new", newer, 0, 4);
            links.put("old", older, 0, 3);
            links.want("old", 60_000, id);
            check(links.pick(order, 1_000) == older, "legacy moves still pin temporarily");
            links.callLive(List.of(id == null ? "other" : id, "first"), 2_000);
            check(links.pick(order, 3_000) == older, "the timed pin still applies");
            check(links.pick(order, 60_000) == newer, "invalid IDs cannot hold the pin past expiry");
        }
    }

    private static void overlappingCalls(long firstEnd) {
        List<String> order = Arrays.asList("notebook", "server");
        PcLinks<Fake> links = links();
        Fake notebook = new Fake("notebook"), server = new Fake("server");
        links.put("notebook", notebook, 0, 4);
        links.put("server", server, 0, 3);
        links.want("server", 60_000, "first");
        check(links.pick(order, 1_000) == server, "the ring selects the older PC");
        links.callLive(List.of("first"), 1_000);
        links.callLive(List.of("second", "first"), 58_000);
        check(links.pick(order, firstEnd) == server, "the original call still holds the pin even when another takes focus");
        links.callLive(List.of("second"), firstEnd);
        check(links.pick(order, 62_000) == notebook, "the remaining call cannot inherit the expired pin");
    }

    private static void backToBackCalls(long firstEnd) {
        List<String> order = Arrays.asList("notebook", "server");
        PcLinks<Fake> links = links();
        Fake notebook = new Fake("notebook"), server = new Fake("server");
        links.put("notebook", notebook, 0, 4);
        links.put("server", server, 0, 3);
        links.want("server", 60_000, "first");
        check(links.pick(order, 1_000) == server, "the ring selects the older PC");
        links.callLive(List.of("first"), 1_000);
        check(links.pick(order, firstEnd) == server, "the first call keeps its pin until it ends");
        links.callLive(List.of(), firstEnd);
        links.callLive(List.of("second"), 61_000); // no pick between calls to clear the expired pin
        check(links.pick(order, 62_000) == notebook, "the second call cannot revive the first call's expired pin");
    }

    /** The pin's time runs on the monotonic clock: a wall clock that is set neither ends nor stretches it. */
    private static void monotonicPin() {
        List<String> order = Arrays.asList("notebook", "server");
        PcLinks<Fake> links = links();
        Fake server = new Fake("server");
        links.put("notebook", new Fake("notebook"));
        links.pick(order);
        links.put("server", server);
        links.want("server", System.nanoTime() / 1_000_000 + 60_000, "first");
        check(links.pick(order) == server, "a minute from now on the monotonic clock is not over");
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

    // 16.11.2026 (F15/F22): a PC that refuses the page (4401) gives the page to the next PC that has not refused.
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

    /**
     * 11.12.2026 (S9 on 0.3.54, its page on a laptop at 0.3.51 – link protocol 3 against the other PCs' 4): a linked PC whose
     * welcome names a lower link protocol than another linked PC's is behind and counts like a refused one – passed over while
     * a PC that is not behind is linked, also when the page already sits on it; every PC behind alike: nothing moves.
     */
    private static void behind() {
        List<String> order = Arrays.asList("old", "new", "newer");
        PcLinks<Fake> links = links();
        Fake old = new Fake("old"), current = new Fake("new");
        links.put("old", old, 0, 3);
        check(links.pick(order) == old, "only a PC that is behind is linked: the page uses it");
        links.put("new", current, 0, 4);
        check(links.pick(order) == current && "new".equals(links.usedPc()), "the page sits on the PC that is behind: it moves to the current one");
        check(links.pick(order) == current && links.pick(order) == current, "and stays there: no circling");
        Fake newer = new Fake("newer");
        links.put("newer", newer, 0, 4);
        check(links.pick(order) == current, "a second current PC does not take the page off the first");
        current.closed = true;
        check(links.pick(order) == newer && "newer".equals(links.usedPc()),"the current PC drops: the page goes to the other current one, not back to the old one");
        PcLinks<Fake> lone = links();
        Fake current2 = new Fake("new2"), old2 = new Fake("old2");
        lone.put("old", old2, 0, 3);
        lone.put("new", current2, 0, 4);
        lone.pick(Arrays.asList("old", "new"));
        current2.closed = true;
        check(lone.pick(Arrays.asList("old", "new")) == old2, "the current PC is gone: the old one is not behind anything, the page uses it");
        PcLinks<Fake> same = links();
        Fake a = new Fake("a"), b = new Fake("b");
        same.put("a", a, 0, 3);
        same.put("b", b, 0, 3);
        check(same.pick(Arrays.asList("b", "a")) == b && same.pick(Arrays.asList("a", "b")) == b, "every PC at the same protocol: nothing is behind, the page stays");
        PcLinks<Fake> all = links();
        Fake x = new Fake("x"), y = new Fake("y");
        all.put("x", x, 0, 4);
        all.put("y", y, 0, 3);
        check(all.pick(Arrays.asList("y", "x")) == x, "the first pick already passes over a PC that is behind (it is first in the order)");
        // refused and behind together: a refusal outweighs being behind, and nothing circles
        PcLinks<Fake> both = links();
        Fake behindPc = new Fake("behind"), newPc = new Fake("new3");
        both.put("behind", behindPc, 0, 3);
        both.put("new3", newPc, 0, 4);
        List<String> two = Arrays.asList("behind", "new3");
        check(both.pick(two) == newPc, "behind loses to current");
        both.refuse("new3");
        check(both.pick(two) == behindPc, "the current PC refused the page: the one that is behind but accepts it takes the page");
        both.refuse("behind");
        check(both.pick(two) == behindPc, "both refused: the page stays where it is");
        both.pick(two);
        check(both.pick(two) == behindPc && "behind".equals(both.usedPc()), "still no circling");
        PcLinks<Fake> refusedOld = links();
        Fake o = new Fake("o"), n = new Fake("n");
        refusedOld.put("o", o, 0, 3);
        refusedOld.put("n", n, 0, 4);
        refusedOld.refuse("o");
        check(refusedOld.pick(Arrays.asList("o", "n")) == n, "refused and behind: passed over for the current PC");
        PcLinks<Fake> unknown = links();
        Fake u = new Fake("u"), k = new Fake("k");
        unknown.put("u", u, 0); // a PC whose protocol is not known (0)
        unknown.put("k", k, 0, 4);
        check(unknown.pick(Arrays.asList("u", "k")) == k, "a PC that named no protocol is behind one that named one");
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

    /**
     * F25 p13 (29.11.2026, relay-only: peer off, rtc off): the PC's meeting-server path closed each tunnel A seconds after its
     * handshake and the phone opened the next one at once – 22 tunnels in 60 s, each time the page asked for its state again
     * (MBs through the relay, which counts them against its daily budget). A channel that ended within SHORT_LIVED_MS of
     * opening counts as a failure: the next one waits the LINK pace – 1, 2, 4, 8, 16, then 30 s; a channel that held for 5 s starts over.
     */
    private static void flapping() {
        PcLinks<Fake> links = links();
        List<String> order = Arrays.asList("a");
        long now = 0;
        long[] pauses = { 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000 }; // the LINK pace of the one waiting rule (phoneuse/Again)
        for (int i = 0; i < pauses.length; i++) {
            check(links.toOpen(order, fp -> true, now).equals(order), "flap " + i + ": the PC is due when its pause is over");
            Fake channel = new Fake("a" + i);
            links.put("a", channel, now);
            channel.closed = true;
            now += 800; // the tunnel dies 0.8 s after it opened
            links.ended("a", channel, now);
            check(links.toOpen(order, fp -> true, now).isEmpty(), "flap " + i + ": no instant reopen after a channel that died within 5 s");
            check(links.nextRetry(now) == pauses[i], "flap " + i + ": the pause is " + pauses[i] + " ms (" + links.nextRetry(now) + ")");
            now += pauses[i];
        }
        Fake steady = new Fake("steady");
        links.put("a", steady, now);
        steady.closed = true;
        now += PcLinks.SHORT_LIVED_MS;
        links.ended("a", steady, now);
        check(links.toOpen(order, fp -> true, now).equals(order), "a channel that held for 5 s ended normally: reopened at once");
        Fake again = new Fake("again");
        links.put("a", again, now);
        again.closed = true;
        links.ended("a", again, now + 100);
        check(links.nextRetry(now + 100) == 1_000, "after a steady channel the pauses start over at 1 s");
        links.retryNow();
        check(links.toOpen(order, fp -> true, now + 100).equals(order), "check() (resume, network change) ends the pause");
        Fake old = new Fake("old"), better = new Fake("better");
        links.put("a", old, now);
        links.put("a", better, now); // the direct channel took the tunnel's place
        old.closed = true;
        links.ended("a", old, now + 100);
        check(links.toOpen(order, fp -> true, now + 100).isEmpty() && links.live("a"), "the end of a channel that was replaced costs nothing");
        Fake lastGone = new Fake("last");
        links.put("a", lastGone, now);
        lastGone.closed = true;
        links.prune(order); // the loop may prune before the listener's ended() runs
        links.ended("a", lastGone, now + 200);
        check(links.nextRetry(now + 200) == 1_000, "a channel pruned before its ended() still counts");
    }

    /**
     * F25 p14 (1.12.2026, relay-only, S9 on 0.3.24 with the pauses above): still 39 tunnels in 116 s, each reopened 52–497 ms
     * after the last one ended (the PC's runtime.log) – never the 1, 2, 5 s pause. Each time the phone's own meeting-server
     * link registered again, its 'ready' listed the PC online anew and presence(true) cleared every pause. A PC coming online
     * keeps a flap pause and its step; a failed open it still makes due at once, and check() still ends both.
     */
    private static void relinked() {
        PcLinks<Fake> links = links();
        List<String> order = Arrays.asList("a");
        long now = 0;
        long[] pauses = { 1_000, 2_000, 4_000 };
        for (int i = 0; i < pauses.length; i++) {
            Fake channel = new Fake("a" + i);
            links.put("a", channel, now);
            channel.closed = true; // the server link went down, and the tunnel with it
            now += 1_800;
            links.ended("a", channel, now);
            links.cameOnline(); // the new server link registered: 'ready' names the PC online again
            check(links.toOpen(order, fp -> true, now).isEmpty(), "relink " + i + ": the PC coming online again does not reopen a flapping channel at once");
            check(links.nextRetry(now) == pauses[i], "relink " + i + ": the flap pause " + pauses[i] + " ms holds (" + links.nextRetry(now) + ")");
            now += pauses[i];
            check(links.toOpen(order, fp -> true, now).equals(order), "relink " + i + ": due when its pause is over");
        }
        links.retryNow();
        Fake steady = new Fake("steady");
        links.put("a", steady, now);
        steady.closed = true;
        links.ended("a", steady, now + 100);
        check(links.nextRetry(now + 100) == 1_000, "after check() the flap steps start over at 1 s");
        PcLinks<Fake> failing = links();
        failing.failed("b", 0, true);
        failing.cameOnline();
        check(failing.toOpen(Arrays.asList("b"), fp -> true, 1).equals(Arrays.asList("b")), "a PC whose open failed is tried at once when it comes online");
        Fake flapper = new Fake("c");
        failing.put("c", flapper, 0);
        flapper.closed = true;
        failing.ended("c", flapper, 500);
        failing.failed("b", 500, true);
        failing.cameOnline();
        check(failing.toOpen(Arrays.asList("b", "c"), fp -> true, 600).equals(Arrays.asList("b")), "only the flapping PC waits; the failed one is due");
    }

    /** identity-sync P8: no socket goes through the entrance any more; its upgrade test stays only so UiFiles never answers one. */
    private static void waits() {
        check(Entrance.upgrade("GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"), "a WebSocket upgrade is the page's socket");
        check(Entrance.upgrade("GET /ws HTTP/1.1\r\nupgrade:  WebSocket \r\n\r\n"), "header name and value in any case");
        check(!Entrance.upgrade("GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Upgrade: websocket\r\n\r\n") && !Entrance.upgrade("POST /rpc HTTP/1.1\r\n\r\n"), "a page load or an /rpc call is no socket");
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
