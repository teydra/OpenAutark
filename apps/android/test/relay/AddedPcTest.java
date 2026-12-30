// Owns: a PC that is added or removed while the phone is still reaching the meeting server, on a host JVM over real sockets
// (FakeMeeting): before the phone registered, while the server has its registration, right after the answer, twice in a row, while
// a data channel opens, and at moments spread over the whole start. Each time the link that stays names the PCs of now, an added PC gets its channel, a
// removed one gets none, and the phone registers at most once more for a change. While the server hangs, the direct channel to a PC
// that is taken off the list ends at once and the page moves on. One that is taken off while the phone dials it, or dials another, is not
// heard from then on, gets nothing more of the page and never carries it; one that is back on the list is heard, on a new channel when its
// old one missed something. A question that starts while its link ends does not wait for an answer.
// When a link drops during another handshake the page moves at once, or reports the loss. A removed PC loses its direct channel too.
// Never: how a PC with an address is found (LanFirstTest), or a real phone.
package com.teydralab.autark.android.relay;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;

public final class AddedPcTest {
    /** What must come does so within this, well before the 15 s a server that says nothing is waited for. */
    private static final long SOON_MS = 9_000;
    /** A removed PC is gone within this. Each change of the list begins another try to reach the server, so a channel that waited one out would live 15 s from there. */
    private static final long GONE_MS = 5_000;

    public static void main(String[] args) throws Exception {
        Map<String, LanFirstTest.Case> cases = new java.util.LinkedHashMap<>();
        cases.put("beforeItRegisters", AddedPcTest::beforeItRegisters);
        cases.put("beforeTheAnswer", AddedPcTest::beforeTheAnswer);
        cases.put("rightAfterTheAnswer", AddedPcTest::rightAfterTheAnswer);
        cases.put("twoInARow", AddedPcTest::twoInARow);
        cases.put("removed", AddedPcTest::removed);
        cases.put("addedAndRemoved", AddedPcTest::addedAndRemoved);
        cases.put("onlyTheOrder", AddedPcTest::onlyTheOrder);
        cases.put("whileIntroducing", AddedPcTest::whileIntroducing);
        cases.put("anyMoment", AddedPcTest::anyMoment);
        cases.put("removedWhileTheServerHangs", AddedPcTest::removedWhileTheServerHangs);
        cases.put("removedAndMoreChanges", AddedPcTest::removedAndMoreChanges);
        cases.put("theOnlyOneRemoved", AddedPcTest::theOnlyOneRemoved);
        cases.put("removedAsItOpens", AddedPcTest::removedAsItOpens);
        cases.put("removedAsItOpensNoPage", AddedPcTest::removedAsItOpensNoPage);
        cases.put("removedAndBackAsItOpens", AddedPcTest::removedAndBackAsItOpens);
        cases.put("removedWhileAnotherOpens", AddedPcTest::removedWhileAnotherOpens);
        cases.put("nothingGoesToARemovedOne", AddedPcTest::nothingGoesToARemovedOne);
        cases.put("removedAndBackWhileAnotherOpens", AddedPcTest::removedAndBackWhileAnotherOpens);
        cases.put("interruptedIntroduction", AddedPcTest::interruptedIntroduction);
        cases.put("questionAsTheLinkEnds", AddedPcTest::questionAsTheLinkEnds);
        cases.put("droppedWhileAnotherOpens", AddedPcTest::droppedWhileAnotherOpens);
        cases.put("onlyOneDroppedWhileAnotherOpens", AddedPcTest::onlyOneDroppedWhileAnotherOpens);
        cases.put("removedOnSharedLink", AddedPcTest::removedOnSharedLink);
        cases.put("sharedLinkEnds", AddedPcTest::sharedLinkEnds);
        cases.put("twoCompaniesOneKey", AddedPcTest::twoCompaniesOneKey);
        LanFirstTest.run(AddedPcTest.class, args, cases);
        System.out.println(LanFirstTest.assertions + " added-PC assertions passed.");
    }

    /** The server takes its time before it even greets the phone: the registration that goes out names the added PC, and it is the only one. */
    private static void beforeItRegisters() throws Exception {
        try (Phone t = new Phone(1)) {
            t.meeting.busy(1_500);
            t.connection.start();
            check(LanFirstTest.until(SOON_MS, () -> t.said.contains("false Reaching the meeting server…")), "the phone is reaching the server: " + t.said);
            Thread.sleep(300);
            t.now(0, 1);
            t.reached("added before the phone registered", 0, 1);
            check(t.meeting.registered.get() == 1, "and one registration was enough: " + t.meeting.registered);
        }
    }

    /** The server has the registration with the old list and has not answered it yet. */
    private static void beforeTheAnswer() throws Exception {
        try (Phone t = new Phone(1)) {
            t.meeting.came = once(() -> t.now(0, 1));
            t.connection.start();
            t.reached("added between the registration and its answer", 0, 1);
            check(t.meeting.registered.get() == 2, "with one more registration: " + t.meeting.registered);
        }
    }

    private static void rightAfterTheAnswer() throws Exception {
        try (Phone t = new Phone(1)) {
            t.meeting.answered = once(() -> t.now(0, 1));
            t.connection.start();
            t.reached("added right after the answer", 0, 1);
            check(t.meeting.registered.get() == 2, "with one more registration: " + t.meeting.registered);
        }
    }

    private static void twoInARow() throws Exception {
        try (Phone t = new Phone(1)) {
            t.meeting.came = once(() -> { t.now(0, 1); t.now(0, 1, 2); });
            t.connection.start();
            t.reached("two added one after the other", 0, 1, 2);
            check(t.meeting.registered.get() <= 3, "at most one more registration for each: " + t.meeting.registered);
        }
    }

    /** The server must not go on telling the phone about a PC that is gone from its list. */
    private static void removed() throws Exception {
        try (Phone t = new Phone(2)) {
            t.meeting.came = once(() -> t.now(0));
            t.connection.start();
            t.reached("removed between the registration and its answer", 0);
        }
    }

    private static void addedAndRemoved() throws Exception {
        try (Phone t = new Phone(1)) {
            t.meeting.came = once(() -> { t.now(0, 1); t.now(0); });
            t.connection.start();
            t.reached("added and removed again", 0);
            check(t.meeting.registered.get() <= 2, "at most one more registration: " + t.meeting.registered);
        }
    }

    /** Another order of the same PCs is no reason to register again. */
    private static void onlyTheOrder() throws Exception {
        try (Phone t = new Phone(2)) {
            t.meeting.came = once(() -> t.now(1, 0));
            t.connection.start();
            t.reached("another order", 0, 1);
            check(t.meeting.registered.get() == 1, "one registration: " + t.meeting.registered);
        }
    }

    /** The list changes between an introduction offer and its answer. */
    private static void whileIntroducing() throws Exception {
        try (Phone t = new Phone(1)) {
            t.meeting.introducing = once(() -> t.now(0, 1));
            t.connection.start();
            t.reached("added while a data channel opens", 0, 1);
            check(t.meeting.registered.get() == 2, "with one more registration: " + t.meeting.registered);
        }
    }

    /** The PC is added at moments spread over the whole start: up to 85 ms after it, and up to 85 ms after the registration came – counted
     *  from both, because a busy machine takes anything from 0.1 to 0.9 s to get from the one to the other. */
    private static void anyMoment() throws Exception {
        for (int round = 0; round < 24; round++) {
            boolean registered = round % 2 == 1;
            long after = 700L * (round / 2) * (round / 2); // µs: close together at first, where the steps follow each other fast
            String when = "added " + after + " µs after " + (registered ? "the registration came" : "the start");
            java.util.concurrent.CountDownLatch from = new java.util.concurrent.CountDownLatch(1);
            try (Phone t = new Phone(1)) {
                if (registered) t.meeting.came = from::countDown;
                t.connection.start();
                if (registered) check(from.await(SOON_MS, java.util.concurrent.TimeUnit.MILLISECONDS), "the phone registers: " + t.said);
                for (long until = System.nanoTime() + after * 1_000; System.nanoTime() < until; ) Thread.onSpinWait();
                t.now(0, 1);
                t.reached(when, 0, 1);
                check(registered ? t.meeting.registered.get() == 2 : t.meeting.registered.get() <= 2, when + ", with one more registration at most: " + t.meeting.registered);
            }
        }
    }

    /** The phone is on two PCs directly and the page on the first, which is taken off the list: its channel ends now, not after the try to reach the server. */
    private static void removedWhileTheServerHangs() throws Exception {
        try (Phone t = new Phone(2, 2)) {
            t.direct(0, 1);
            t.now(1);
            t.movedOn("removed while the server hangs");
        }
    }

    /** Each further change begins the try to reach the server anew; the removed PC does not live on through them. */
    private static void removedAndMoreChanges() throws Exception {
        try (Phone t = new Phone(2, 2)) {
            t.direct(0, 1);
            t.now(1);
            t.now(1, 2);
            t.now(1);
            t.movedOn("removed, and the list changed twice more");
            t.now(1, 2);
            Thread.sleep(250);
            check(t.pcs.get(1).fp.equals(t.connection.usedPc()) && t.connection.linkedCount() == 1, "and it stays so with the next change: " + t.said);
        }
    }

    /** No other PC can take the page: it hears that it has no link, and the phone does not go on saying that it is connected. */
    private static void theOnlyOneRemoved() throws Exception {
        try (Phone t = new Phone(1, 1)) {
            t.direct(0);
            t.now(2);
            check(LanFirstTest.until(GONE_MS, () -> t.connection.linkedCount() == 0 && "false".equals(last(t.page))), "the only PC removed: its channel ends and the page knows: " + t.page + " " + t.said);
            check(LanFirstTest.until(GONE_MS, () -> last(t.status).startsWith("false ")), "and the phone does not say it is connected: " + t.status);
        }
    }

    /** Taken off between its hello and its welcome, the PC speaks the moment its channel stands: the app hears nothing of it, and the page stays where it is. */
    private static void removedAsItOpens() throws Exception {
        try (Phone t = new Phone(1, 2)) {
            t.direct(0);
            java.util.Set<Thread> others = readers(), its = java.util.concurrent.ConcurrentHashMap.newKeySet();
            FakePeer late = t.near.get(1);
            late.says = FRAME;
            late.greeted = once(() -> { its.addAll(readers()); its.removeAll(others); t.now(0); });
            t.holds = true;
            t.now(0, 1);
            check(LanFirstTest.until(SOON_MS, () -> late.stood.get() == 1 && over(its)), "removed while it was dialed: its channel stood and ended: " + late.stood + " " + its + " " + t.said);
            check(t.heard.isEmpty(), "and the app heard nothing of it: " + t.heard);
            check(t.connection.linkedCount() == 1 && t.pcs.get(0).fp.equals(t.connection.usedPc()) && t.on.size() == 1 && "true".equals(last(t.page)), "the page stays on the first PC: " + t.page + " " + t.said);
        }
    }

    /** The page stays on the direct connection to PC 0 across a change of the list, while the phone dials PC 1 directly: the page waits for PC 0 instead of landing on PC 1. */
    private static void removedAsItOpensNoPage() throws Exception {
        try (Phone t = new Phone(2)) {
            Door.nets = Collections::emptyList;
            t.meeting.offline(t.pcs.get(1));
            t.connection.start();
            check(LanFirstTest.until(SOON_MS, () -> t.pcs.get(0).fp.equals(t.connection.usedPc()) && "true".equals(last(t.page))), "the page is on the first PC over WebRTC: " + t.said);
            FakePeer late = new FakePeer(t.pcs.get(1).seed);
            t.near.put(1, late);
            late.greeted = once(() -> t.now(0));
            t.now(0, 1); // the same PCs, one with its address now
            check(LanFirstTest.until(SOON_MS, () -> late.stood.get() == 1 && t.meeting.registered.get() == 2 && t.connection.linkedCount() == 1
                    && t.pcs.get(0).fp.equals(t.connection.usedPc()) && "true".equals(last(t.page))), "removed while it was dialed: the page is on the first PC again: " + late.stood + " " + t.page + " " + t.said);
            check(t.on.stream().allMatch(t.pcs.get(0).pinned().name::equals), "and was never on the removed one: " + t.on + " " + t.status);
        }
    }

    /** Taken off and added again while it is dialed: it connects and is heard. */
    private static void removedAndBackAsItOpens() throws Exception {
        try (Phone t = new Phone(1, 2)) {
            t.direct(0);
            FakePeer late = t.near.get(1);
            late.says = FRAME;
            late.greeted = once(() -> { t.now(0); t.now(0, 1); });
            t.now(0, 1);
            check(LanFirstTest.until(SOON_MS, () -> t.heard.contains(FRAME) && t.connection.linkedCount() == 2), "removed and added again while it was dialed: it connects and is heard: " + t.heard + " " + t.said);
            check(late.stood.get() == 1 && t.pcs.get(0).fp.equals(t.connection.usedPc()), "on that channel, and the page stays on the first PC: " + late.stood + " " + t.said);
        }
    }

    /** The PC of the page is taken off while the phone waits for another one's welcome: its channel ends right then, not after that wait, and what it says is not heard. */
    private static void removedWhileAnotherOpens() throws Exception {
        try (Phone t = new Phone(1, 2)) {
            t.direct(0);
            FakePeer off = t.near.get(0);
            java.util.Set<Thread> its = readers();
            List<Boolean> ended = new java.util.concurrent.CopyOnWriteArrayList<>();
            t.near.get(1).greeted = once(() -> { // the phone waits for this welcome
                t.now(1);
                off.say.accept(FRAME);
                await(() -> over(its));
                ended.add(over(its));
            });
            t.now(0, 1);
            t.movedOn("removed while another PC was dialed");
            check(ended.equals(Collections.singletonList(true)), "its channel ended while the phone still waited for the other one: " + ended);
            check(t.heard.isEmpty(), "and the app heard nothing of it: " + t.heard);
        }
    }

    /** The same moment, seen from the page: a call it makes now is answered at once and does not go to the removed PC, nor does the answer it still owed that PC. */
    private static void nothingGoesToARemovedOne() throws Exception {
        try (Phone t = new Phone(1, 2)) {
            t.direct(0);
            FakePeer off = t.near.get(0);
            off.say.accept(Json.map("id", 5, "method", "test.ask", "params", Json.map()));
            check(LanFirstTest.until(SOON_MS, () -> t.heard.size() == 1), "the PC asks the page: " + t.heard);
            java.util.function.Predicate<Map<String, Object>> pages = frame -> "test.call".equals(frame.get("method")) || frame.containsKey("result");
            List<Map<String, Object>> answers = new java.util.concurrent.CopyOnWriteArrayList<>();
            t.near.get(1).greeted = once(() -> { // the phone waits for this welcome
                t.now(1);
                t.connection.pageLink().fromPage(Json.map("id", 7, "method", "test.call", "params", Json.map()));
                t.connection.pageLink().fromPage(Json.map("id", 5, "result", Json.map()));
                await(() -> t.heard.size() > 1 || off.frames.stream().anyMatch(pages));
                answers.addAll(t.heard.subList(1, t.heard.size()));
            });
            t.now(0, 1);
            t.movedOn("removed while another PC was dialed");
            check(off.frames.stream().noneMatch(pages), "the removed PC got neither a call nor an answer of the page: " + off.frames);
            check(answers.size() == 1 && String.valueOf(answers.get(0).get("error")).contains("unavailable"), "and the call was answered while the phone still waited for the other one: " + answers);
        }
    }

    /** Taken off and added again while the phone waits for another one's welcome, and it spoke in between: that is lost, so its channel is not kept, and it is heard on a new one. */
    private static void removedAndBackWhileAnotherOpens() throws Exception {
        try (Phone t = new Phone(1, 2)) {
            t.direct(0);
            FakePeer off = t.near.get(0);
            java.util.Set<Thread> its = readers();
            t.near.get(1).greeted = once(() -> { // the phone waits for this welcome
                t.now(1);
                off.say.accept(FRAME);
                off.ping.run();
                await(() -> off.pongs.get() > 0 || over(its)); // by now the phone dropped what it said, or its channel ended
                t.now(0, 1);
            });
            t.now(0, 1);
            check(LanFirstTest.until(SOON_MS, () -> off.stood.get() == 2 && t.connection.linkedCount() == 2), "removed and added again while another PC was dialed: it lost a frame and has a new channel: " + off.stood + " " + t.heard + " " + t.said);
            off.say.accept(FRAME);
            check(LanFirstTest.until(SOON_MS, () -> t.heard.contains(FRAME) && "true".equals(last(t.page))), "and it is heard there, with the page up: " + t.heard + " " + t.page);
        }
    }
    /** Two PCs on Wi-Fi; the phone is waiting for a third one's welcome when the first drops. The page cannot wait
     *  for that welcome. Its next request reaches the other PC, without dropping the app's call listening. */
    private static void droppedWhileAnotherOpens() throws Exception {
        try (Phone t = new Phone(2, 3)) {
            List<Thread> notices = new java.util.concurrent.CopyOnWriteArrayList<>();
            t.connection.onLinked(() -> notices.add(Thread.currentThread()));
            java.util.concurrent.atomic.AtomicInteger down = new java.util.concurrent.atomic.AtomicInteger();
            t.connection.pageLink().onUnlinked(down::incrementAndGet);
            t.direct(0, 1);
            FakePeer next = t.near.get(1), slow = t.near.get(2);
            java.util.concurrent.CountDownLatch release = new java.util.concurrent.CountDownLatch(1);
            slow.greeted = () -> await(() -> release.getCount() == 0);
            t.now(0, 1, 2);
            try {
                check(LanFirstTest.until(SOON_MS, () -> !slow.hellos.isEmpty()), "the third PC has the hello: " + t.said);
                t.near.get(0).drop();
                t.movedOn("the first PC dropped during the third one's handshake");
                check(LanFirstTest.until(GONE_MS, () -> t.on.size() == 2) && last(t.on).equals(t.pcs.get(1).pinned().name), "the page heard the move: " + t.on);
                t.connection.pageLink().fromPage(Json.map("id", 7, "method", "test.call", "params", Json.map()));
                check(LanFirstTest.until(GONE_MS, () -> next.frames.stream().anyMatch(frame -> "test.call".equals(frame.get("method")))),
                        "the next request reached the second PC: " + next.frames + " " + t.heard);
                check(t.heard.isEmpty() && down.get() == 0 && slow.stood.get() == 0, "no unavailable, no lost link, no third PC yet: " + t.heard + " " + t.page);
            } finally { release.countDown(); }
            check(LanFirstTest.until(SOON_MS, () -> slow.stood.get() == 1 && notices.size() == 2) && notices.get(0) == notices.get(1),
                    "the connection's thread told the app of both PCs: " + notices);
        }
    }

    /** With no second channel even the status line must stop saying "Connected" before the welcome. */
    private static void onlyOneDroppedWhileAnotherOpens() throws Exception {
        try (Phone t = new Phone(1, 2)) {
            t.direct(0);
            FakePeer slow = t.near.get(1);
            slow.welcomes = false;
            t.now(0, 1);
            check(LanFirstTest.until(SOON_MS, () -> !slow.hellos.isEmpty()), "the second PC has the hello: " + t.said);
            t.near.get(0).drop();
            check(LanFirstTest.until(GONE_MS, () -> "false".equals(last(t.page)) && last(t.status).startsWith("false ")),
                    "the page and status both say the only connection ended: " + t.page + " " + t.status);
        }
    }

    /** Even when another connection owns signalling, removing a PC ends its direct channel. */
    private static void removedOnSharedLink() throws Exception {
        try (Phone t = new Phone(2)) {
            PhoneConnection lender = new PhoneConnection(t.connection.paired().withPcs(Collections.emptyList()), (text, connected) -> {});
            lender.guests(t.list(0, 1));
            t.connection.through(() -> lender);
            try {
                lender.start();
                t.connection.start();
                check(LanFirstTest.until(SOON_MS, () -> t.connection.linkedCount() == 2 && t.pcs.get(0).channels.get() == 1
                        && t.pcs.get(1).channels.get() == 1 && "true".equals(last(t.page))), "both direct channels stand: " + t.said);
                t.now(1);
                t.pcs.get(0).say.accept(Json.map("event", "test.removed", "data", Json.map()));
                check(LanFirstTest.until(GONE_MS, () -> t.meeting.closed.get() == 1 && t.connection.linkedCount() == 1
                        && t.pcs.get(1).fp.equals(t.connection.usedPc())), "only the removed PC lost its channel: " + t.said);
                t.pcs.get(1).say.accept(FRAME);
                check(LanFirstTest.until(GONE_MS, () -> !t.heard.isEmpty()) && t.heard.equals(Collections.singletonList(FRAME)),
                        "only the remaining PC can reach the page: " + t.heard + " " + t.said + " " + t.page);
            } finally { lender.stop(); }
        }
    }

    /** Two companies of one phone with the same device key at one server, both linked for good: the first registers for both, neither
     *  pushes the other out, a PC the second one gets later is let through too, and the first goes on when the second leaves. */
    private static void twoCompaniesOneKey() throws Exception {
        try (Phone t = new Phone(1)) {
            List<String> other = Collections.synchronizedList(new ArrayList<>());
            PhoneConnection second = new PhoneConnection(t.connection.paired().withPcs(t.list(1)), new PhoneConnection.Status() {
                @Override public void changed(String text, boolean connected) { other.add(connected + " " + text); }
                @Override public void log(String line) { other.add(line); }
            });
            second.through(() -> t.connection);
            try {
                t.connection.start();
                check(LanFirstTest.until(SOON_MS, () -> t.connection.linkedCount() == 1), "the first company is linked: " + t.said);
                t.connection.guests(t.list(1)); // the second one opens beside it (CompanyLink.beside)
                second.start();
                check(LanFirstTest.until(SOON_MS, () -> t.connection.linkedCount() == 1 && second.linkedCount() == 1), "both are linked at once: " + t.said);
                check(t.connection.usedPc().equals(t.pcs.get(0).fp) && second.usedPc().equals(t.pcs.get(1).fp), "each with its own company's PC");
                second.updatePcs(t.list(1, 2));
                t.connection.guests(t.list(1, 2));
                check(LanFirstTest.until(SOON_MS, () -> t.connection.linkedCount() == 1 && second.linkedCount() == 2), "a PC added to the second company is reached through the first one's registration: " + t.said + " / " + other + " " + second.linkedCount() + " registered " + t.meeting.registered + " with " + t.named().size() + " PCs, channels " + t.pcs.get(1).channels + " " + t.pcs.get(2).channels);
                int registered = t.meeting.registered.get();
                Thread.sleep(1_500);
                check(t.meeting.registered.get() == registered && t.meeting.replaced.get() == 0 && t.connection.linkedCount() == 1 && second.linkedCount() == 2, "it stays so, and no registration ever pushed the other out: " + t.said);
                second.stop();
                Thread.sleep(300);
                check(t.connection.linkedCount() == 1 && t.meeting.registered.get() == registered, "the second company leaves; the first one's link stands");
            } finally { second.stop(); }
        }
    }

    /** Losing signalling must not end any previously introduced channel or restart the page. */
    private static void sharedLinkEnds() throws Exception {
        for (int direct = 0; direct <= 1; direct++) try (Phone t = new Phone(2 + direct)) {
            byte[] seed = Crypto.newSeed();
            Map<String, byte[]> pins = new java.util.LinkedHashMap<>();
            for (int i = 0; i < 2; i++) pins.put(t.pcs.get(i).fp, t.pcs.get(i).key);
            RelayLink link = new RelayLink(seed, pins, new RelayLink.Events() {
                @Override public void presence(boolean online) {}
                @Override public void down(String reason) {}
            });
            List<Integer> left = new java.util.concurrent.CopyOnWriteArrayList<>();
            java.util.concurrent.atomic.AtomicInteger down = new java.util.concurrent.atomic.AtomicInteger();
            t.connection.pageLink().onUnlinked(down::incrementAndGet);
            try {
                link.connect(t.meeting.url());
                for (int i = 0; i < 2 + direct; i++) {
                    FakeMeeting.Pc pc = t.pcs.get(i);
                    Pipe pipe;
                    if (i < 2) pipe = link.open(pc.fp);
                    else {
                        FakePeer near = new FakePeer(pc.seed);
                        t.near.put(i, near);
                        pipe = DirectPipe.open(DirectPipe.url("http://127.0.0.1:" + near.port(), pc.fp));
                    }
                    long start = System.currentTimeMillis();
                    PeerChannel[] channel = new PeerChannel[1];
                    channel[0] = PeerChannel.connect(pipe, seed, "dev_phone", pc.key, new PeerChannel.Listener() {
                        @Override public void message(Map<String, Object> frame) {}
                        @Override public void closed() {
                            t.connection.channelEnded(pc.fp, channel[0], start);
                            left.add(t.connection.linkedCount());
                        }
                    });
                    t.connection.adopt(pc.fp, channel[0]);
                }
                t.connection.settleNow();
                String a = t.pcs.get(0).pinned().name;
                check(t.on.equals(Collections.singletonList(a)), "on the first data channel: " + t.on);
                link.closed("gone");
                check(t.on.equals(Collections.singletonList(a)) && t.page.equals(java.util.Arrays.asList("false", "true"))
                        && down.get() == 0, "no reload on signalling loss: " + t.page + " " + t.on);
                check(left.isEmpty() && t.connection.linkedCount() == 2 + direct, "all channels survive signalling loss: " + left);
            } finally { link.kill(); }
        }
    }

    /** Signalling ends while the introduction is outstanding: no data pipe is handed out. */
    private static void interruptedIntroduction() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed());
            meeting.online(pc);
            RelayLink link = new RelayLink(Crypto.newSeed(), Collections.singletonMap(pc.fp, pc.key), new RelayLink.Events() {
                @Override public void presence(boolean online) {}
                @Override public void down(String reason) {}
            });
            meeting.introducing = link::kill;
            try {
                link.connect(meeting.url());
                try {
                    link.open(pc.fp);
                    throw new AssertionError("an ended link handed out a data channel");
                } catch (java.io.IOException ended) {
                    check(!link.isUp() && meeting.introductions.get() == 1, "the link ended as its data channel opened");
                }
            } finally { link.kill(); }
        }
    }

    /** The link ends after the question saw it up and before the link knows of the question: the question must not be left waiting. */
    private static void questionAsTheLinkEnds() throws Exception {
        try (FakeMeeting meeting = new FakeMeeting()) {
            RelayLink link = new RelayLink(Crypto.newSeed(), Collections.emptyMap(), new RelayLink.Events() {
                @Override public void presence(boolean online) {}
                @Override public void down(String reason) {}
            });
            link.connect(meeting.url());
            java.lang.reflect.Field pending = RelayLink.class.getDeclaredField("pending");
            pending.setAccessible(true);
            pending.set(link, new java.util.concurrent.ConcurrentHashMap<Integer, Object>() {
                @Override public Object put(Integer ref, Object question) { link.closed("gone"); return super.put(ref, question); }
            });
            meeting.busy(60_000); // no answer comes on the socket, which is still open
            try {
                java.util.concurrent.CompletableFuture<?> question = link.findPerson("test");
                check(question.isCompletedExceptionally(), "a question that starts while its link ends, ends with it");
                check(((Map<?, ?>) pending.get(link)).isEmpty(), "it leaves no question waiting");
            } finally { link.kill(); }
        }
    }

    // --- the rig ---

    /** What a PC says in these cases: a live frame, which the page and the app hear whichever PC it comes from. */
    private static final Map<String, Object> FRAME = Json.map("event", "test.said", "data", Json.map());

    /** The threads that read the phone's sockets now. */
    private static java.util.Set<Thread> readers() {
        java.util.Set<Thread> out = new HashSet<>(Thread.getAllStackTraces().keySet());
        out.removeIf(each -> !"autark-relay-reader".equals(each.getName()));
        return out;
    }

    /** There were some, and they ended: all that came on their sockets was passed on or dropped by now. */
    private static boolean over(java.util.Set<Thread> readers) { return !readers.isEmpty() && readers.stream().noneMatch(Thread::isAlive); }

    /** A phone that knows the first `known` of three PCs of its company, which are all online at the server. With `near`: the first so many
     *  are at an address in the phone's own Wi-Fi, and the server hangs. */
    private static final class Phone implements AutoCloseable {
        final FakeMeeting meeting = new FakeMeeting();
        final List<FakeMeeting.Pc> pcs = new ArrayList<>();
        /** The PCs at an address the phone knows, by their number. */
        final Map<Integer, FakePeer> near = new java.util.concurrent.ConcurrentHashMap<>();
        /** All the phone says; of it what a person reads; what the page hears: linked or not; and the PCs it was linked to. */
        final List<String> said = Collections.synchronizedList(new ArrayList<>()), status = Collections.synchronizedList(new ArrayList<>()), page = Collections.synchronizedList(new ArrayList<>());
        final List<String> on = new java.util.concurrent.CopyOnWriteArrayList<>();
        /** The frames the page heard. */
        final List<Map<String, Object>> heard = new java.util.concurrent.CopyOnWriteArrayList<>();
        /** True: a phone that says it has a second channel goes on only once the page heard a frame, so one that is on its way is not lost to a channel that ends first. */
        volatile boolean holds;
        final PhoneConnection connection;

        Phone(int known) throws Exception { this(known, 0); }

        Phone(int known, int near) throws Exception {
            for (int i = 0; i < 3; i++) { FakeMeeting.Pc pc = new FakeMeeting.Pc(Crypto.newSeed()); pcs.add(pc); meeting.online(pc); }
            for (int i = 0; i < near; i++) this.near.put(i, new FakePeer(pcs.get(i).seed));
            if (near > 0) {
                Door.nets = () -> Collections.singletonList(new int[] { DirectPipe.ipv4("http://127.0.0.1:1"), 24 });
                meeting.busy(600_000);
            }
            int[] first = new int[known];
            for (int i = 0; i < known; i++) first[i] = i;
            connection = new PhoneConnection(new PhoneConnection.Paired(meeting.url(), Crypto.b64url(Crypto.newSeed()), "dev_phone", list(first)), new PhoneConnection.Status() {
                @Override public void changed(String text, boolean connected) { said.add(connected + " " + text); status.add(connected + " " + text); if (holds && text.contains("(+")) await(() -> !heard.isEmpty()); }
                @Override public void log(String line) { said.add(line); }
            });
            connection.pageLink().attach(new PageLink.Page() {
                @Override public void frame(Map<String, Object> frame) { heard.add(frame); }
                @Override public void state(boolean up, String name) { if (up) on.add(name); page.add(String.valueOf(up)); }
            });
        }

        private List<PhoneConnection.Pc> list(int... which) {
            List<PhoneConnection.Pc> out = new ArrayList<>();
            for (int i : which) {
                PhoneConnection.Pc pc = pcs.get(i).pinned();
                out.add(near.containsKey(i) ? new PhoneConnection.Pc(pc.fingerprint, pc.publicKey, pc.name, pc.deviceId, Collections.singletonList("http://127.0.0.1:" + near.get(i).port())) : pc);
            }
            return out;
        }

        /** The company's PCs are these from now on, as a PC tells the phone. */
        void now(int... which) { connection.updatePcs(list(which)); }

        /** Exactly these PCs have a channel, the server's newest registration names exactly them, and it stays so. */
        void reached(String when, int... which) throws Exception {
            List<Integer> on = new ArrayList<>();
            for (int i : which) on.add(i);
            boolean there = LanFirstTest.until(SOON_MS, () -> named().equals(fps(on)) && on.stream().allMatch(i -> pcs.get(i).channels.get() > 0) && connection.linkedCount() == on.size());
            check(there, when + ": the PCs " + on + " are reached. Channels " + pcs.get(0).channels + " " + pcs.get(1).channels + " " + pcs.get(2).channels + ", the server was told of " + named().size() + " PCs: " + said);
            int registered = meeting.registered.get();
            Thread.sleep(250);
            check(meeting.registered.get() == registered && named().equals(fps(on)) && connection.linkedCount() == on.size(), when + ": and it stays so: " + said);
            for (int i = 0; i < 3; i++) check(on.contains(i) || pcs.get(i).channels.get() == 0, when + ": PC " + i + " is not one of them and gets no channel");
        }

        /** Starts; exactly these PCs have a channel, all without the server, and the page is on the first. */
        void direct(int... which) throws Exception {
            connection.start();
            check(LanFirstTest.until(SOON_MS, () -> connection.linkedCount() == which.length && pcs.get(which[0]).fp.equals(connection.usedPc())
                    && "true".equals(last(page)) && java.util.Arrays.stream(which).allMatch(i -> near.get(i).stood.get() > 0)),
                    "directly on " + which.length + " PCs, the page on the first: " + said);
            check(meeting.registered.get() == 0, "and the server has not answered");
        }

        /** PC 0 has no channel any more, and the page is on PC 1. */
        void movedOn(String when) throws Exception {
            check(LanFirstTest.until(GONE_MS, () -> connection.linkedCount() == 1 && pcs.get(1).fp.equals(connection.usedPc()) && "true".equals(last(page)) && last(status).startsWith("true Connected to " + pcs.get(1).pinned().name)),
                    when + ": its channel ends at once and the page is on the other PC. Channels " + connection.linkedCount() + ", page " + page + ": " + said);
            check(meeting.registered.get() == 0, when + ": without a word from the server");
        }

        private HashSet<Object> named() { return new HashSet<>(meeting.peers); }

        private HashSet<Object> fps(List<Integer> which) {
            HashSet<Object> out = new HashSet<>();
            for (int i : which) out.add(pcs.get(i).fp);
            return out;
        }

        @Override public void close() throws Exception { connection.stop(); meeting.close(); for (FakePeer peer : near.values()) peer.close(); }
    }

    /** Waits for it on a thread of the phone or of a PC, at most SOON_MS. */
    private static void await(java.util.function.BooleanSupplier until) {
        try { LanFirstTest.until(SOON_MS, until); } catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
    }

    /** `task` the first time only. */
    private static Runnable once(Runnable task) {
        java.util.concurrent.atomic.AtomicBoolean done = new java.util.concurrent.atomic.AtomicBoolean();
        return () -> { if (!done.getAndSet(true)) task.run(); };
    }

    private static String last(List<String> of) { synchronized (of) { return of.isEmpty() ? "" : of.get(of.size() - 1); } }

    private static void check(boolean condition, String what) { LanFirstTest.check(condition, what); }
}
