// Owns: when the current company's link opens by itself, without a screen (LinkRule), against the real Companies, ForgetJournal and
// LeaveWishes on a store in memory; and that every way back goes through MainActivity.linkBehind.
// Never: substitutes for a phone that restarts, updates the app or ends its process.
package com.teydralab.autark.android;

import com.teydralab.autark.android.relay.Crypto;
import com.teydralab.autark.android.relay.PhoneConnection;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

public final class LinkRuleTest {
    private static int checks;

    public static void main(String[] args) throws Exception {
        rule();
        ways();
        System.out.println("PASS link rule: " + checks + " checks");
    }

    private static void rule() {
        Phone phone = new Phone();
        check(!opens(phone, null, false), "a phone with no company opens nothing");
        PhoneConnection.Paired a = pairedWith("dev_a"), b = pairedWith("dev_b");
        String first = phone.rows().add(a);
        check(opens(phone, null, false), "a linked phone comes back by itself");
        check(!opens(phone, null, true), "not right after a crash: the same crash would come again and again, unseen");

        String second = phone.rows().add(b);
        phone.rows().setCurrent(first);
        check(first.equals(phone.rows().currentId()) && opens(phone, null, false), "of two companies the current one comes back");
        check(!opens(phone, first, false) && opens(phone, second, false), "a Delete… that waits for its PC holds its own company only");

        phone.wishes().keep(second, b, 1_000);
        check(opens(phone, null, false), "another company the person left holds nothing up");
        phone.wishes().drop(second);
        phone.wishes().keep(first, a, 1_000);
        check(!opens(phone, null, false), "the company the person left gets no link again");
        phone.wishes().drop(first);
        check(opens(phone, null, false), "without the wish it does");

        phone.owed().begin(first, "http://127.0.0.1:47920", "dev_a");
        check(!opens(phone, null, false), "a Forget that did not end goes first");
        phone.rows().setCurrent(second);
        check(!opens(phone, null, false), "also when another company is the current one: the next start with a screen ends it");
    }

    private static void ways() throws Exception {
        String main = source("java/com/teydralab/autark/android/MainActivity.java");
        String behind = part(main, "public static void linkBehind(", "\n    }\n");
        check(behind.contains("if (current != null || forgetting != null) return;") && behind.indexOf("LinkRule.opens(") < behind.indexOf("CompanyLink.open("), "a screen and a Forget win, and the rule is asked first");
        check(behind.contains("if (link == null) {"), "a link that runs stays the one link");
        check(behind.contains("link.connection.front(false);"), "nobody is looking: the link pauses like one behind a closed app");
        check(behind.contains("if (LinkRule.opens(rows, journal(app), leaving, deleting, false)) MAIN.postDelayed(AGAIN, pause + 1_000);") && main.contains("Runnable AGAIN = () -> linkBehind(app);"), "after a crash it comes back once the ten minutes are over");
        check(part(main, "private void start(Bundle state) {", "\n    }\n").contains("app = getApplicationContext();"), "a link that outlives its screen keeps storing what it hears");
        String forget = part(main, "private static void forgetNative(", "\n    }\n");
        check(forget.contains("if (linked) linkBehind(app);") && forget.indexOf("endedWhen(") < forget.indexOf("linkBehind("), "after a Forget without a screen the next company takes the link, once the Forget ended");
        String events = part(main, "CompanyLink.Events EVENTS", "\n    };\n");
        for (String kept : new String[]{"rows.setPcs(company, pcs)", "rows.setCompany(company, paired)", "rows.addLater(one)"}) check(events.contains(kept), "kept without a screen too: " + kept);
        check(!events.contains("shown.companies"), "no company change hangs on a screen");

        check(source("java/com/teydralab/autark/android/LinkReturn.java").contains("MainActivity.linkBehind(context);"), "after a restart and an update");
        check(source("java/com/teydralab/autark/android/LinkReturn.java").contains("finally { PhonePc.back(context); }"), "the phone's own agents go on after both too, also when the link could not open");
        check(part(source("java/com/teydralab/autark/android/phoneuse/UseService.java"), "void onServiceConnected()", "\n    }\n").contains("MainActivity.linkBehind(this);"), "after Android binds phone use again");
        String manifest = source("AndroidManifest.xml");
        String receiver = part(manifest, "android:name=\".LinkReturn\"", "</receiver>");
        check(receiver.contains("android:exported=\"false\"") && receiver.contains("android.intent.action.BOOT_COMPLETED") && receiver.contains("android.intent.action.MY_PACKAGE_REPLACED"), "Android tells the app about both, and only Android");
        check(manifest.contains("android.permission.RECEIVE_BOOT_COMPLETED"), "it may hear of the restart");
        check(source("java/com/teydralab/autark/android/KeepAlive.java").contains("if (Build.VERSION.SDK_INT < 31) app.startForegroundService("), "the start that can end in a crash only where Android never refuses what must follow it");
    }

    private static boolean opens(Phone phone, String deleting, boolean crashed) {
        return LinkRule.opens(phone.rows(), phone.owed(), phone.wishes().unfinished(), deleting, crashed);
    }

    private static String source(String path) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main", path)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    private static String part(String text, String from, String to) {
        int start = text.indexOf(from), end = start < 0 ? -1 : text.indexOf(to, start);
        check(end > start, "still there: " + from);
        return text.substring(start, end);
    }

    /** What one phone keeps, read anew by each call as after a new start of the process. */
    private static final class Phone {
        final Map<String, String> disk = new HashMap<>(), journal = new HashMap<>();

        Companies rows() { return new Companies(store(disk), store(new HashMap<>())); }

        LeaveWishes wishes() { return new LeaveWishes(store(disk)); }

        ForgetJournal owed() { return new ForgetJournal(store(journal)); }

        private static Companies.Store store(Map<String, String> values) {
            return new Companies.Store() {
                @Override public String get(String key) { return values.get(key); }
                @Override public void put(String key, String value) { if (value == null) values.remove(key); else values.put(key, value); }
                @Override public boolean putNow(Map<String, String> changes) { changes.forEach(this::put); return true; }
            };
        }
    }

    private static PhoneConnection.Paired pairedWith(String device) {
        byte[] pc = Crypto.random(32);
        return new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(Crypto.newSeed()), device,
                Arrays.asList(new PhoneConnection.Pc(Crypto.fingerprint(pc), Crypto.b64url(pc), "PC", "dev_pc")), null);
    }

    private static void check(boolean ok, String what) {
        checks++;
        if (!ok) throw new AssertionError("check " + checks + " failed: " + what);
    }
}
