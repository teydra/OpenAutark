package com.teydralab.autark.android.phonepc;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * A switched-on phone PC with a played runtime: what the switch shows, that the key is the first line of every start and that it, the
 * join code and a grant travel only where they belong, when it starts again and when it does not, that a start without a sign of life
 * ends and a slow one does not, that the runtime hears this phone's networks and none that ended, and that nothing is left running.
 * Run by apps/android/test.ps1 and .github/workflows/phone-pc.yml; the real runtime at the other end of these lines is apps/desktop
 * test/unit/remote/attended.test.ts.
 */
public final class PcRunTest {
    private static final String CODE = "AJ1-123456789-" + String.join("", java.util.Collections.nCopies(43, "k"));
    private static final String KEY = String.join("", java.util.Collections.nCopies(43, "S")) + "=";
    private static int checks;

    /** Ends the process itself: a failed check leaves its run waiting on a thread of its own, which kept java alive for good (22 December 2026). */
    public static void main(String[] args) {
        try {
            all();
        } catch (Throwable failed) {
            failed.printStackTrace();
            System.exit(1);
        }
        System.out.println("PcRunTest: " + checks + " checks passed");
        System.exit(0);
    }

    private static void all() throws Exception {
        joins();
        startsAgainWithoutACode();
        noCode();
        refused();
        endsAndComesBack();
        givesUp();
        waitsForANetwork();
        noRoom();
        offInTheSetup();
        goodbye();
        deafRuntime();
        newNetwork();
        tellsItsNetworks();
        endedNetwork();
        endedUnseen();
        programs();
        ownCompany();
        keyFirst();
        noKey();
        setupHangs();
        slowSetup();
        startHangs();
        silentOnceOn();
        endedFromOutside();
        wokenForItsWork();
    }

    /** The runtime names the time of its next work, the phone's alarm for it comes back as a line of its own. */
    private static void wokenForItsWork() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null, 20);
        run.due(); // nothing runs yet: a start looks for due work itself
        Runtime runtime = phone.runtime();
        runtime.says("{\"due\":null}");
        runtime.says("{\"ready\":true,\"port\":40123}");
        runtime.says("{\"company\":\"123456789\"}");
        runtime.says("{\"due\":1800000000000}");
        same(0L, phone.dues.poll(5, TimeUnit.SECONDS), "nothing is due: an older alarm goes");
        same(1800000000000L, phone.dues.poll(5, TimeUnit.SECONDS), "the time, to the millisecond");
        run.due();
        same("{\"due\":true}", runtime.hears(), "the alarm reaches the runtime");
        check(!phone.awake, "the time alone keeps no phone awake");
        runtime.ends(1);
        Runtime next = phone.runtime();
        next.says("{\"company\":\"123456789\"}");
        same("STARTING, STARTING, ON, AGAIN ENDED, STARTING, STARTING, ON", phone.said(7), "a time is no state of the switch");
        same(null, phone.dues.poll(), "an end takes no alarm away: it brings the runtime back when that does not come back itself");
        run.stop();
        next.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    private static void joins() throws Exception {
        Phone phone = new Phone();
        phone.setup = (progress) -> { progress.at(LinuxHome.Step.DOWNLOAD, 1, 4); progress.at(LinuxHome.Step.DOWNLOAD, 4, 4); };
        PcRun run = phone.on(CODE);
        Runtime runtime = phone.runtime();
        runtime.says("{\"ready\":true,\"port\":40123}");
        check(phone.awake, "the phone stays awake while its Linux is set up and starts");
        runtime.says("{\"company\":null}");
        same("{\"join\":\"" + CODE + "\"}", runtime.hears(), "the code goes to the runtime's stdin");
        same("STARTING, SETUP DOWNLOAD, SETUP DOWNLOAD, STARTING, JOINING", phone.said(5), "what the switch shows on the way");
        check(!phone.joined, "asking is not joining");
        runtime.says("{\"join\":\"joined\"}");
        same("ON", phone.said(1), "joined");
        check(phone.joined, "the next start needs no code");
        phone.sleeps(true);
        runtime.says("{\"awake\":true}");
        phone.sleeps(false);
        runtime.says("{\"awake\":false}");
        phone.sleeps(true);
        run.stop();
        check(runtime.inputEnds(), "off closes the runtime's stdin, which is its order to save and end");
        runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
        check(!phone.log.toString().contains("kkk"), "the code is in no log: " + phone.log);
        same(0, phone.killed, "a runtime that ends by itself is not killed");
    }

    private static void startsAgainWithoutACode() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"123456789\"}");
        same("STARTING, STARTING, ON", phone.said(3), "a phone that is in its company goes straight on");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    private static void noCode() throws Exception {
        for (String code : new String[] { null, "AJ1-1\"}\n{\"leave\":true", "" }) {
            Phone phone = new Phone();
            phone.on(code);
            phone.runtime().says("{\"company\":null}");
            check(phone.runtime.inputEnds(), "without a code there is nothing to ask, so the runtime ends");
            phone.runtime.ends(0);
            same("STARTING, STARTING, FAILED CODE", phone.said(3), "only the person can bring a new code");
            phone.over();
            same(1, phone.starts, "it does not try again by itself");
        }
    }

    private static void refused() throws Exception {
        Phone phone = new Phone();
        phone.on(CODE);
        phone.runtime().says("{\"company\":null}");
        phone.runtime.says("{\"join\":\"failed\",\"why\":\"This code \\\"has\\\" expired\"}");
        phone.runtime.hears();
        check(phone.runtime.inputEnds(), "a refused runtime ends");
        phone.runtime.ends(0);
        same("STARTING, STARTING, JOINING, FAILED JOIN (This code \"has\" expired)", phone.said(4), "with the company's reason");
        phone.over();
        same(1, phone.starts, "a refused code is not tried twice");
        check(!phone.joined, "refused is not joined");
    }

    private static void endsAndComesBack() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null, 20, 60_000);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.runtime.says("{\"awake\":true}");
        phone.sleeps(false);
        phone.runtime.ends(137); // Android ended it
        same("STARTING, STARTING, ON, AGAIN KILLED", phone.said(4), "it says so");
        phone.sleeps(true);
        phone.runtime().says("{\"company\":\"1\"}");
        same("STARTING, STARTING, ON", phone.said(3), "and is back by itself after the first pause");
        phone.runtime.ends(1);
        same("AGAIN ENDED", phone.said(1), "again");
        same(60_000L, run.status().pause, "the next pause is longer");
        run.stop();
        same("OFF", phone.said(1), "off ends a pause at once");
        phone.over();
        same(2, phone.starts, "and nothing starts after it");
    }

    /** A runtime that ends each time is not started for good: every pause once, then only the person can go on. */
    private static void givesUp() throws Exception {
        Phone phone = new Phone();
        phone.on(null, 5, 10);
        for (int at = 0; at < 2; at++) {
            phone.runtime().says("{\"company\":\"1\"}");
            phone.runtime.ends(1);
            same("STARTING, STARTING, ON, AGAIN ENDED", phone.said(4), "end " + (at + 1));
        }
        phone.runtime().ends(1);
        same("STARTING, STARTING, FAILED ENDED", phone.said(3), "every pause is used up: it stops and says so");
        phone.over();
        same(3, phone.starts, "and nothing starts after it");

        Phone away = new Phone();
        away.setup = (progress) -> { if (away.setups++ < 6) throw new LinuxFailure(LinuxFailure.Reason.OFFLINE, "no connection", null); };
        PcRun run = away.on(null, 5, 10);
        for (int at = 0; at < 6; at++) same("STARTING, AGAIN OFFLINE", away.said(2), "without a network it waits on");
        away.runtime().says("{\"company\":\"1\"}");
        same("STARTING, STARTING, ON", away.said(3), "and is there once the network is");
        run.stop();
        away.runtime.ends(0);
        same("OFF", away.said(1), "off");
        away.over();
    }

    private static void waitsForANetwork() throws Exception {
        Phone phone = new Phone();
        phone.setup = (progress) -> { if (phone.starts == 0 && phone.setups++ == 0) throw new LinuxFailure(LinuxFailure.Reason.OFFLINE, "no connection", null); };
        PcRun run = phone.on(null, 60_000);
        same("STARTING, AGAIN OFFLINE", phone.said(2), "no network");
        phone.sleeps(true);
        run.network(null);
        phone.runtime().says("{\"company\":\"1\"}");
        same("STARTING, STARTING, ON", phone.said(3), "a network ends the pause");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    private static void noRoom() throws Exception {
        Phone phone = new Phone();
        phone.setup = (progress) -> { throw new LinuxFailure(LinuxFailure.Reason.SPACE, "full", null, 350, 20); };
        PcRun run = phone.on(CODE);
        same("STARTING, FAILED SPACE", phone.said(2), "no room");
        phone.over();
        same("350 20", run.status().needed + " " + run.status().free, "with what is needed and what is there");
        same(1, phone.setupCalls, "room does not come by itself");
    }

    private static void offInTheSetup() throws Exception {
        Phone phone = new Phone();
        CountDownLatch there = new CountDownLatch(1);
        phone.setup = (progress) -> { there.countDown(); Thread.sleep(60_000); };
        PcRun run = phone.on(CODE);
        there.await();
        run.stop();
        same("STARTING, OFF", phone.said(2), "off in the middle of a download");
        phone.over();
        same(0, phone.starts, "nothing was started");
        check(!phone.awake, "and the phone may sleep");

        Phone late = new Phone();
        PcRun never = new PcRun(late, late, CODE);
        never.stop();
        never.run();
        same("OFF", late.said(1), "off before it began");
        same(0, late.setupCalls, "it does not begin at all");
    }

    private static void goodbye() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.said(3);
        run.leave();
        same("{\"leave\":true}", phone.runtime.hears(), "the company hears a goodbye first");
        check(!phone.runtime.closed.await(200, TimeUnit.MILLISECONDS), "the runtime has the time to send it");
        phone.runtime.says("{\"left\":true}");
        check(phone.runtime.inputEnds(), "then it ends");
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "gone");
        phone.over();
    }

    /** A runtime that hears nothing any more: ended by force, not waited for. */
    private static void deafRuntime() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.said(3);
        phone.runtime.ends = false;
        run.stop();
        same("OFF", phone.said(1), "off");
        phone.over();
        same(1, phone.killed, "a runtime that does not end is ended");
    }

    private static void newNetwork() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.said(3);
        run.network(null);
        same("{\"reconnect\":true}", phone.runtime.hears(), "another network: the runtime connects anew, also when the phone does not say which ones it has");
        same(1, phone.names, "and asks that network's name servers");
        run.nets(null);
        phone.read(3);
        phone.nets = nets("- wlan0 192.0.2.23/24", "cellular rmnet0 198.51.100.4/30");
        run.network("wlan0");
        same("{\"reconnect\":true,\"nets\":[cellular rmnet0 198.51.100.4/30]}", phone.runtime.told(), "one line with both, without the network before; nothing was told while the list could not be read");
        same(2, phone.names, "the name servers go with a new network, not with every address");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    /** Its Linux cannot see them: told after the key, when they change, and when the runtime asks – without ever keeping the reader of its lines waiting. */
    private static void tellsItsNetworks() throws Exception {
        Phone phone = new Phone();
        phone.nets = nets(WIFI);
        PcRun run = phone.on(null);
        same("{\"nets\":[" + WIFI + "]}", phone.runtime().told(), "the start's networks come right after the key");
        CountDownLatch slow = new CountDownLatch(1);
        phone.slow = slow;
        phone.runtime.says("{\"nets\":true}");
        phone.runtime.says("{\"company\":\"1\"}");
        same("STARTING, STARTING, ON", phone.said(3), "reading them takes long: the runtime's next line is heard all the same, and the question changes no state");
        phone.read(2);
        phone.nets = nets();
        run.nets("wlan0");
        slow.countDown();
        same("{\"nets\":[" + WIFI + "]}", phone.runtime.told(), "the answer");
        same("{\"nets\":[]}", phone.runtime.told(), "and what came after it was read after it: the last line is the last list");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
        run.nets(null); run.network(null); // Android may still call for a moment
        same("nothing", phone.runtime.hears(200), "nobody is told anything after the end");
        check(!phone.log.toString().contains("nets"), "no list in a log: " + phone.log);
    }

    /** A Wi-Fi that ended may leave its address standing, and nobody says so when the runtime asks: it is no hotspot. A real one is, also on that interface. */
    private static void endedNetwork() throws Exception {
        Phone phone = new Phone();
        phone.nets = nets(WIFI);
        PcRun run = phone.on(null);
        same("{\"nets\":[" + WIFI + "]}", phone.runtime().told(), "Wi-Fi");
        phone.nets = nets(LEFT);
        run.nets("wlan0");
        same("{\"nets\":[]}", phone.runtime.told(), "it ended, its address still stands there");
        same("[]", phone.asked(), "and is no hotspot when the runtime asks a moment later");
        phone.nets = nets(WIFI);
        run.network("wlan0");
        same("{\"reconnect\":true,\"nets\":[" + WIFI + "]}", phone.runtime.told(), "the same Wi-Fi is back, with the same address");
        phone.nets = nets(LEFT);
        same("[]", phone.asked(), "it ends again, and the runtime asks before Android said so");

        phone.nets = nets("- wlan0 10.0.0.1/24", "- wlan1 10.0.1.1/24");
        same("[hotspot wlan0 10.0.0.1/24, hotspot wlan1 10.0.1.1/24]", phone.asked(), "an hour later the phone gives its Wi-Fi on, and nothing read its networks in between");
        run.network("wlan0");
        same("{\"reconnect\":true,\"nets\":[hotspot wlan0 10.0.0.1/24, hotspot wlan1 10.0.1.1/24]}", phone.runtime.told(), "mobile data comes, and Android's word is still the Wi-Fi of an hour ago");
        phone.nets = nets("- wlan0 192.0.2.23/24");
        same("[hotspot wlan0 192.0.2.23/24]", phone.asked(), "an address that left counts when it comes again");

        phone.nets = nets(WIFI, "vpn tun0 198.51.100.4/32");
        same("[" + WIFI + ", vpn tun0 198.51.100.4/32]", phone.asked(), "Wi-Fi with a VPN over it");
        phone.nets = nets(LEFT, "- wlan1 10.0.1.1/24");
        run.nets("tun0");
        same("{\"nets\":[hotspot wlan1 10.0.1.1/24]}", phone.runtime.told(), "both end and Android names the VPN: the Wi-Fi is left out, the hotspot is not");
        run.stop();
        phone.runtime.ends(0);
        same("STARTING, STARTING, OFF", phone.said(3), "off");
        phone.over();
    }

    /** No reading found the Wi-Fi: Android's word for the one that ended is all there is, and it may be an old one. */
    private static void endedUnseen() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime();
        phone.read(1);
        phone.nets = nets(LEFT);
        run.nets("wlan0");
        same("{\"nets\":[]}", phone.runtime.told(), "it ended before its networks could be read");
        same("[]", phone.asked(), "and stays out when the runtime asks");
        phone.nets = nets("- wlan0 10.0.0.1/24");
        same("[hotspot wlan0 10.0.0.1/24]", phone.asked(), "a hotspot on the same interface is one");
        run.stop();
        phone.runtime.ends(0);
        same("STARTING, STARTING, OFF", phone.said(3), "off");
        phone.over();

        Phone other = new Phone();
        other.nets = nets("- wlan0 10.0.0.1/24");
        run = other.on(null);
        same("{\"nets\":[hotspot wlan0 10.0.0.1/24]}", other.runtime().told(), "the hotspot is there before the runtime");
        run.network("wlan0");
        same("{\"reconnect\":true,\"nets\":[hotspot wlan0 10.0.0.1/24]}", other.runtime.told(), "and stays in the list when Android's word is a Wi-Fi from before the start");
        run.stop();
        other.runtime.ends(0);
        same("STARTING, STARTING, OFF", other.said(3), "off");
        other.over();
    }

    private static final String WIFI = "wifi wlan0 192.0.2.23/24", LEFT = "- wlan0 192.0.2.23/24";

    /** A reading, each network as "kind interface address"; "-": Android has none there. */
    private static EndedNets.Reading nets(String... each) {
        Map<String, List<String>> up = new LinkedHashMap<>();
        Map<String, NetList.Known> known = new LinkedHashMap<>();
        for (String one : each) {
            String[] words = one.split(" ");
            up.put(words[1], List.of(words[2]));
            if (!words[0].equals("-")) known.put(words[1], new NetList.Known(words[0], null));
        }
        return new EndedNets.Reading(up, known);
    }

    /** Claude Code and Codex in there: each line reaches the page, a tap reaches the runtime, and nothing else gets into its stdin. */
    private static void programs() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        phone.said(3);
        phone.runtime.says("{\"program\":\"claude\",\"state\":\"missing\",\"fetchMb\":160,\"keepMb\":330}");
        PcRun.Program claude = phone.programs.poll(5, TimeUnit.SECONDS);
        same("claude missing 160 330", claude.name + " " + claude.state + " " + claude.fetchMb + " " + claude.keepMb, "what is not there says what it takes");
        run.get("claude");
        same("{\"get\":\"claude\"}", phone.runtime.hears(), "the person's tap");
        phone.runtime.says("{\"program\":\"claude\",\"state\":\"downloading\",\"done\":40000000,\"total\":160000000}");
        same(25L, phone.programs.poll(5, TimeUnit.SECONDS).percent(), "how far it is");
        phone.runtime.says("{\"program\":\"claude\",\"state\":\"failed\",\"error\":\"It said \\\"state\\\":\\\"there\\\", but no.\"}");
        PcRun.Program failed = phone.programs.poll(5, TimeUnit.SECONDS);
        same("failed It said \"state\":\"there\", but no.", failed.state + " " + failed.error, "a reason's own words change nothing else");
        phone.runtime.says("{\"program\":\"grok-cli\",\"state\":\"there\"}");
        same("grok-cli", phone.programs.poll(5, TimeUnit.SECONDS).name, "the other plans' programs too");
        phone.runtime.says("{\"program\":\"other\",\"state\":\"there\"}");
        run.get("other\"}\n{\"leave\":true");
        run.network(null);
        same("{\"reconnect\":true}", phone.runtime.hears(), "a name it does not know never reaches the runtime");
        same(null, phone.programs.poll(), "nor the page");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    /** The runtime's own company: the phone asks for its place in it, and the answer reaches the watcher whole and nobody else. */
    private static void ownCompany() throws Exception {
        Phone phone = new Phone();
        PcRun run = phone.on(null, 5);
        phone.runtime().says("{\"ready\":true,\"port\":40123}");
        phone.runtime.says("{\"company\":\"123456789\"}");
        same("STARTING, STARTING, ON", phone.said(3), "its company is there from the start, so there is nothing to join");
        String asks = "{\"phone\":{\"id\":\"d1\",\"name\":\"A phone\",\"pub\":\"cHVi\"}}";
        run.phone(asks);
        same(asks, phone.runtime.hears(), "the phone asks for its place");
        String grant = "{\"grant\":{\"company\":null,\"join\":\"failed\",\"why\":\"no\",\"program\":\"claude\",\"state\":\"there\",\"left\":true,\"awake\":true,\"peer\":7,\"privateKey\":\"PRIVATE\"}}";
        phone.runtime.says(grant);
        same(grant, phone.grants.poll(5, TimeUnit.SECONDS), "the answer comes whole");
        phone.runtime.says("{\"grant\":null,\"why\":\"The \\\"company\\\":null is full\"}");
        same("{\"grant\":null,\"why\":\"The \\\"company\\\":null is full\"}", phone.grants.poll(5, TimeUnit.SECONDS), "a no too");
        phone.runtime.says("{\"peer\":40200}");
        same(40200, phone.peers.poll(5, TimeUnit.SECONDS), "where the app finds it");
        phone.runtime.says("{\"peer\":40200}");
        phone.runtime.says("{\"peer\":null}");
        same(0, phone.peers.poll(5, TimeUnit.SECONDS), "said once, and when it is gone");
        phone.runtime.says("{\"peer\":40201,\"fp\":\"FP\"}");
        same(40201, phone.peers.poll(5, TimeUnit.SECONDS), "another one");
        same("FP", phone.peerOf, "and whose key must answer there");
        phone.runtime.ends(137);
        same(0, phone.peers.poll(5, TimeUnit.SECONDS), "a runtime that ended is nowhere");
        same("AGAIN KILLED", phone.said(1), "no word of the grant changed the switch");
        phone.runtime().says("{\"company\":\"123456789\"}");
        same("STARTING, STARTING, ON", phone.said(3), "and it is back");
        run.stop();
        check(phone.runtime.inputEnds(), "off");
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
        same(null, phone.peers.poll(), "nothing is said twice");
        check(!phone.log.toString().contains("PRIVATE") && !phone.log.toString().contains("grant") && !phone.log.toString().contains("SSS"), "neither the grant nor the key is in a log: " + phone.log);
    }

    /** A tap, a network and the phone's own line at the moment of the start: none gets in before the key. Phone.runtime() checks the first line of every start. */
    private static void keyFirst() throws Exception {
        Phone phone = new Phone();
        CountDownLatch written = new CountDownLatch(1), go = new CountDownLatch(1);
        phone.founder = "{\"name\":\"Ava\",\"company\":\"Example\"}";
        phone.hold = () -> { written.countDown(); try { go.await(5, TimeUnit.SECONDS); } catch (InterruptedException e) { throw new IllegalStateException(e); } };
        PcRun run = phone.on(CODE);
        written.await();
        run.phone("{\"phone\":{}}");
        run.network(null);
        run.nets(null);
        run.get("claude");
        go.countDown();
        phone.runtime().says("{\"company\":null}");
        same(phone.founder, phone.runtime.hears(), "the founder comes immediately after the key");
        same("{\"join\":\"" + CODE + "\"}", phone.runtime.hears(), "the code comes after the key");
        phone.runtime.says("{\"join\":\"joined\"}");
        same("STARTING, STARTING, JOINING, ON", phone.said(4), "joined as ever");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();

        Phone gone = new Phone(); // it ended before it read a line
        gone.deaf = true;
        PcRun left = gone.on(null, 60_000);
        gone.runtime(false).ends(3);
        same("STARTING, STARTING, AGAIN ENDED", gone.said(3), "a runtime that takes no key is one that ended");
        left.stop();
        same("OFF", gone.said(1), "off");
        gone.over();
        check(gone.log.toString().contains("took no key") && !gone.log.toString().contains("SSS"), "the log says so without the key: " + gone.log);
    }

    private static void noKey() throws Exception {
        Phone phone = new Phone();
        phone.key = null;
        phone.on(null);
        same("STARTING, STARTING, FAILED KEY", phone.said(3), "a key this phone cannot read any more is the person's matter");
        phone.over();
        same(0, phone.starts, "and the runtime is not started without it");
    }

    /** proot never comes back on a few kernels: apk's numbers stand still, though they are read all the time. */
    private static void setupHangs() throws Exception {
        Phone phone = new Phone();
        phone.quiet = 300; phone.loads = 600;
        CountDownLatch ended = new CountDownLatch(2);
        phone.setup = (progress) -> {
            try { while (true) { progress.at(LinuxHome.Step.PACKAGES, 0, 0); Thread.sleep(50); } }
            catch (InterruptedException e) { ended.countDown(); throw e; }
        };
        phone.on(CODE, 20, 20, 20);
        phone.over(false);
        check(ended.getCount() == 0, "each hanging setup is ended, and there are two");
        String last = "", all = String.valueOf(phone.said);
        for (String one : phone.said) last = one;
        same("FAILED HANGS", last, "then the person reads why");
        check(all.contains("AGAIN HANGS"), "after one more try: " + all);
        same(0, phone.starts, "no runtime is started in a Linux that hangs");

        Phone off = new Phone(); // the person was faster: that is off, not a hang
        off.quiet = 60_000;
        CountDownLatch in = new CountDownLatch(1);
        off.setup = (progress) -> { in.countDown(); Thread.sleep(60_000); };
        PcRun run = off.on(CODE);
        in.await();
        run.stop();
        same("STARTING, OFF", off.said(2), "switched off while it hung");
        off.over();
    }

    /** Longer than the limit in all, but never without news for that long. */
    private static void slowSetup() throws Exception {
        Phone phone = new Phone();
        phone.quiet = 400; phone.loads = 1_200;
        phone.setup = (progress) -> {
            for (int at = 1; at <= 8; at++) { progress.at(LinuxHome.Step.DOWNLOAD, at, 8); Thread.sleep(100); }
            progress.at(LinuxHome.Step.PACKAGES, 5, 9);
            Thread.sleep(700); // one big package on a thin line
        };
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        check(phone.said(12).endsWith("SETUP PACKAGES, STARTING, ON"), "a slow setup is not cut off");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
        same(1, phone.setupCalls, "and was one");
    }

    private static void startHangs() throws Exception {
        Phone phone = new Phone();
        phone.quiet = 300;
        phone.on(null, 20, 20, 20);
        for (int at = 0; at < 2; at++) {
            Runtime silent = phone.runtime();
            check(silent.inputEnds(), "a silent runtime is told to end");
            silent.ends(0);
        }
        same("STARTING, STARTING, AGAIN HANGS, STARTING, STARTING, FAILED HANGS", phone.said(6), "one more try, then the person reads why");
        phone.over();

        Phone joining = new Phone(); // it speaks, but never joins
        joining.quiet = 400; joining.joins = 900;
        PcRun run = joining.on(CODE, 60_000);
        joining.runtime().says("{\"ready\":true,\"port\":1}");
        Thread.sleep(250);
        joining.runtime.says("{\"company\":null}");
        joining.runtime.hears();
        check(!joining.runtime.closed.await(600, TimeUnit.MILLISECONDS), "the company's answer may take longer than any other sign of life");
        check(joining.runtime.inputEnds(), "and none at all ends it");
        joining.runtime.ends(0);
        same("STARTING, STARTING, JOINING, AGAIN HANGS", joining.said(4), "it says so");
        run.stop();
        same("OFF", joining.said(1), "off");
        joining.over();
        slowJoin("{\"join\":\"joined\"}", "STARTING, STARTING, JOINING, ON");
        slowJoin("{\"join\":\"failed\",\"why\":\"no answer\"}", "STARTING, STARTING, JOINING, FAILED JOIN (no answer)");
        check(PcRun.JOINS > 10 * 60_000L, "longer than the runtime itself looks and waits (headless-join.ts)");
    }

    /** The company answers late: what it says counts, not the time. */
    private static void slowJoin(String answer, String expected) throws Exception {
        Phone phone = new Phone();
        phone.quiet = 200; phone.joins = 5_000;
        PcRun run = phone.on(CODE);
        phone.runtime().says("{\"company\":null}");
        phone.runtime.hears();
        check(!phone.runtime.closed.await(600, TimeUnit.MILLISECONDS), "a slow join is not cut off");
        phone.runtime.says(answer);
        boolean on = expected.endsWith("ON");
        if (!on) { check(phone.runtime.inputEnds(), "a refused runtime ends"); phone.runtime.ends(0); } // only then the reason is told
        same(expected, phone.said(4), "and its answer arrives");
        if (on) { run.stop(); phone.runtime.ends(0); same("OFF", phone.said(1), "off"); }
        phone.over();
    }

    /** Agents may have nothing to do for days. */
    private static void silentOnceOn() throws Exception {
        Phone phone = new Phone();
        phone.quiet = 100;
        PcRun run = phone.on(null);
        phone.runtime().says("{\"company\":\"1\"}");
        same("STARTING, STARTING, ON", phone.said(3), "on");
        check(!phone.runtime.closed.await(500, TimeUnit.MILLISECONDS), "a runtime that is on may be silent");
        phone.runtime.says("{\"awake\":false}");
        check(!phone.runtime.closed.await(500, TimeUnit.MILLISECONDS), "also after a line");
        run.stop();
        phone.runtime.ends(0);
        same("OFF", phone.said(1), "off");
        phone.over();
    }

    /** Android ends proot alone: what ran in it still holds the runtime's output open. */
    private static void endedFromOutside() throws Exception {
        Phone phone = new Phone();
        phone.on(null, 5);
        for (int at = 0; at < 2; at++) {
            Runtime runtime = phone.runtime();
            runtime.says("{\"company\":\"1\"}");
            phone.held = runtime;
            runtime.exit = 137;
            runtime.over.countDown(); // no end of its output
        }
        same("STARTING, STARTING, ON, AGAIN KILLED, STARTING, STARTING, ON, FAILED KILLED", phone.said(8), "it is noticed, and has a reason of its own in the end");
        phone.over();
        same(0, phone.killed, "nothing was left to end but its programs");
    }

    private interface Setup { void run(LinuxHome.Progress progress) throws LinuxFailure, InterruptedException; }

    private static final class Phone implements PcRun.Machine, PcRun.Watcher {
        final LinkedBlockingQueue<String> said = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<Runtime> started = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<PcRun.Program> programs = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<String> grants = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<Integer> peers = new LinkedBlockingQueue<>();
        final LinkedBlockingQueue<Long> dues = new LinkedBlockingQueue<>();
        final StringBuffer log = new StringBuffer();
        volatile String key = KEY, founder;
        @Override public String founder() { return founder; }
        /** Runs as the key is about to be written. */
        volatile Runnable hold = () -> { };
        /** The runtime's stdin is closed from the start. */
        volatile boolean deaf;
        volatile boolean awake, joined;
        volatile int starts, setups, setupCalls, killed, names, reads;
        /** Null: they cannot be read. `slow`: the next reading ends only then. */
        volatile EndedNets.Reading nets;
        volatile CountDownLatch slow;
        long quiet = PcRun.QUIET, loads = PcRun.LOADS, joins = PcRun.JOINS;
        /** Its output ends once its leftover programs are gone. */
        volatile Runtime held;
        Setup setup = (progress) -> { };
        Runtime runtime;
        private Thread thread;

        PcRun on(String code, long... pauses) {
            PcRun run = pauses.length == 0 ? new PcRun(this, this, code, PcRun.PAUSES, quiet, loads, joins) : new PcRun(this, this, code, pauses, quiet, loads, joins);
            thread = new Thread(run::run);
            thread.start();
            return run;
        }
        Runtime runtime() throws InterruptedException { return runtime(true); }
        Runtime runtime(boolean keyed) throws InterruptedException {
            runtime = started.poll(5, TimeUnit.SECONDS);
            if (runtime == null) throw new AssertionError("no runtime was started; " + said);
            if (keyed) same("{\"key\":\"" + KEY + "\"}", runtime.hears(), "the key is the first line of every start");
            return runtime;
        }
        String said(int count) throws InterruptedException {
            List<String> all = new ArrayList<>();
            for (int at = 0; at < count; at++) { String one = said.poll(5, TimeUnit.SECONDS); all.add(one == null ? "nothing" : one); }
            return String.join(", ", all);
        }
        void sleeps(boolean may) throws InterruptedException {
            for (int at = 0; at < 500 && awake == may; at++) Thread.sleep(10);
            check(awake != may, may ? "the phone may sleep now" : "the phone stays awake while an agent works");
        }
        /** The networks were asked for this often. */
        void read(int times) throws InterruptedException {
            for (int at = 0; at < 500 && reads < times; at++) Thread.sleep(10);
            same(times, reads, "readings of the networks");
        }
        /** The list the runtime hears when it asks for it. */
        String asked() throws Exception {
            runtime.says("{\"nets\":true}");
            return runtime.told().replaceFirst("^\\{\"nets\":(.*)\\}$", "$1");
        }
        void over() throws InterruptedException { over(true); }
        void over(boolean silent) throws InterruptedException {
            thread.join(15_000);
            check(!thread.isAlive(), "the run is over");
            check(!awake, "and holds the phone awake no longer");
            if (silent) same(null, said.poll(), "nothing more is said");
        }

        @Override public void prepare(LinuxHome.Progress progress) throws LinuxFailure, InterruptedException { setupCalls++; setup.run(progress); }
        @Override public String key() { return key; }
        @Override public Process start() throws IOException { starts++; Runtime next = new Runtime(hold, deaf); started.add(next); return next; }
        @Override public void stop(Process process) { killed++; ((Runtime) process).kill(); }
        @Override public void clean() {
            Runtime now = held;
            held = null;
            if (now != null) try { now.out.close(); } catch (IOException e) { throw new java.io.UncheckedIOException(e); }
        }
        @Override public void newNames() { names++; }
        @Override public EndedNets.Reading nets() {
            EndedNets.Reading now = nets;
            CountDownLatch wait = slow;
            slow = null;
            reads++;
            if (wait != null) try { wait.await(5, TimeUnit.SECONDS); } catch (InterruptedException e) { throw new IllegalStateException(e); }
            return now;
        }
        @Override public void changed(PcRun.Status status) { said.add(status.toString()); }
        @Override public void awake(boolean on) { awake = on; }
        @Override public void joined() { joined = true; }
        @Override public void program(PcRun.Program now) { programs.add(now); }
        @Override public void grant(String line) { grants.add(line); }
        volatile String peerOf;
        @Override public void peer(int port, String fp) { peerOf = fp; peers.add(port); } // the port last: who waits for it reads both
        @Override public void due(long at) { dues.add(at); }
        @Override public void log(String line, Throwable why) { log.append(line).append(why == null ? "" : " " + why).append('\n'); }
    }

    /** The other end of the lines. */
    private static final class Runtime extends Process {
        final CountDownLatch closed = new CountDownLatch(1), over = new CountDownLatch(1);
        volatile boolean ends = true;
        private volatile int exit;
        private final LinkedBlockingQueue<String> heard = new LinkedBlockingQueue<>();
        private final PipedOutputStream out = new PipedOutputStream();
        private final PipedInputStream output;
        private final Runnable hold;
        private final boolean deaf;
        private final OutputStream input = new OutputStream() {
            private final StringBuilder line = new StringBuilder();
            private boolean begun;
            @Override public synchronized void write(int one) throws IOException {
                if (deaf) throw new IOException("closed");
                if (!begun) { begun = true; hold.run(); }
                if (one == '\n') { heard.add(line.toString()); line.setLength(0); } else line.append((char) one);
            }
            @Override public void close() { closed.countDown(); }
        };
        Runtime(Runnable hold, boolean deaf) throws IOException { this.hold = hold; this.deaf = deaf; output = new PipedInputStream(out, 8192); }

        void says(String line) throws IOException { out.write((line + "\n").getBytes(StandardCharsets.UTF_8)); out.flush(); }
        String hears() throws InterruptedException { return hears(5_000); }
        String hears(long millis) throws InterruptedException { String line = heard.poll(millis, TimeUnit.MILLISECONDS); return line == null ? "nothing" : line; }
        /** The same, with each network as nets() takes it. */
        String told() throws InterruptedException {
            return hears().replaceAll("\\{\"name\":\"([^\"]+)\",\"kind\":\"([a-z]+)\",\"addresses\":\\[\"([^\"]+)\"\\]\\}", "$2 $1 $3").replaceAll("(?<=\\d),(?=[a-z])", ", ");
        }
        boolean inputEnds() throws InterruptedException { return closed.await(5, TimeUnit.SECONDS); }
        void ends(int code) throws IOException { exit = code; over.countDown(); out.close(); }
        void kill() { try { ends(137); } catch (IOException e) { throw new java.io.UncheckedIOException(e); } }

        @Override public OutputStream getOutputStream() { return input; }
        @Override public InputStream getInputStream() { return output; }
        @Override public InputStream getErrorStream() { return InputStream.nullInputStream(); }
        @Override public int waitFor() throws InterruptedException { over.await(); return exit; }
        @Override public boolean waitFor(long time, TimeUnit unit) throws InterruptedException { return over.await(ends ? time : 100, ends ? unit : TimeUnit.MILLISECONDS); }
        @Override public int exitValue() { if (over.getCount() > 0) throw new IllegalThreadStateException(); return exit; }
        @Override public void destroy() { kill(); }
    }

    private static void check(boolean right, String what) { checks++; if (!right) throw new AssertionError(what); }
    private static void same(Object expected, Object actual, String what) { checks++; if (!java.util.Objects.equals(expected, actual)) throw new AssertionError(what + ": expected " + expected + ", got " + actual); }
}
