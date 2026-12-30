// Owns: host checks of the pair link that waits for a newer WebView (WaitingLink, 3.1.59): kept over the end of the process,
// taken once, gone after a day or once a link was followed; and that MainActivity keeps and follows it.
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.Map;

public final class WaitingLinkTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    private static Companies.Store store(Map<String, String> map) {
        return new Companies.Store() {
            @Override public String get(String key) { return map.get(key); }
            @Override public void put(String key, String value) { if (value == null) map.remove(key); else map.put(key, value); }
        };
    }

    public static void main(String[] args) throws Exception {
        Map<String, String> disk = new HashMap<>();
        long tapped = 1_798_000_000_000L;
        check(new WaitingLink(store(disk)).take(tapped) == null, "none waits at first");

        new WaitingLink(store(disk)).keep("123456789", tapped);
        check("123456789".equals(new WaitingLink(store(disk)).take(tapped + 60_000)), "a new process finds the link");
        String withKey = "WyaWn9C-L7ucAZUUiwnbFwTvHgo2PjaOBZP0uCVx7yI#811926419"; // desktop/test/fixtures/same-number-companies.json
        new WaitingLink(store(disk)).keep(withKey, tapped);
        check(withKey.equals(new WaitingLink(store(disk)).take(tapped + 60_000)), "with the company's key, when the link has it");
        for (String at : new String[] {"pair", "my-id"}) { // test/link-vectors/find-v1.json, `qr`: a company's
            String newer = "https://openautark.com/" + at + "/#id2.AgM0dQ-YvVn8_JRtpFqqvpM74VSktQlOHEq_QoZlBfPJfnSLL5VLZjCWfNjHwRHW838AAAAAAAAAAAAAAAAAAAAAAAA.id";
            new WaitingLink(store(disk)).keep(newer, tapped);
            check(newer.equals(new WaitingLink(store(disk)).take(tapped + 60_000)), "the newer QR code of a company, whole");
            disk.put("waitingLink", newer.replace(".id", "") + " " + tapped);
            check(new WaitingLink(store(disk)).take(tapped) == null && disk.isEmpty(), "half of it is no link");
        }
        check(new WaitingLink(store(disk)).take(tapped + 60_000) == null && disk.isEmpty(), "it is taken once and nothing of it stays");

        WaitingLink waiting = new WaitingLink(store(disk));
        waiting.keep("123456789", tapped);
        waiting.keep("987654321", tapped + 1);
        check("987654321".equals(waiting.take(tapped + 2)), "the link tapped last counts");

        waiting.keep("123456789", tapped);
        check("123456789".equals(waiting.take(tapped + WaitingLink.KEPT_MS)), "a day is time for a system update");
        waiting.keep("123456789", tapped);
        check(waiting.take(tapped + WaitingLink.KEPT_MS + 1) == null && disk.isEmpty(), "an older one is forgotten");
        waiting.keep("123456789", tapped);
        check(waiting.take(tapped - 1) == null && disk.isEmpty(), "nor does one from a clock set back stay for good");

        waiting.keep("123456789", tapped);
        waiting.clear();
        check(waiting.take(tapped) == null, "a link followed meanwhile ends the wait");
        disk.put("waitingLink", "WyaWn9C-L7uc#811926419 " + tapped);
        check(waiting.take(tapped) == null && disk.isEmpty(), "half a key is no link");
        disk.put("waitingLink", "something else");
        check(waiting.take(tapped) == null && disk.isEmpty(), "what cannot be read is no link");

        String main = new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/MainActivity.java")), StandardCharsets.UTF_8).replace("\r\n", "\n");
        check(main.contains("private void resumed() {\n        optional(this::keepLink);\n        if (viewless)"), "kept whenever the app comes to the front, also without a WebView");
        check(main.contains("boolean brought = arrivals.pass();\n            if (!hostTap && !brought && !paged && !moving && !WebViewScreen.on(content)) followWaiting();"), "followed only where a WebView can show the pairing, and never over what opened the app: a call, a host or other notice, a share, a link that still waits for its screen");
        check(main.contains("boolean paged = state != null && state.getBoolean(PAGE);") && main.contains("out.putBoolean(PAGE, web != null && !setup && !atHome() && companies.screen() == null && !WebViewScreen.on(content));"), "nor over the page a person was in when Android made the screen anew (dark mode, font size)");
        String arrive = main.substring(main.indexOf("private boolean arrive("), main.indexOf("private void toPage("));
        check(arrive.contains("return followed || route != null || shared != null || upgrade;") && arrive.contains("return followed;"), "what counts as having opened the app");
        String follow = main.substring(main.indexOf("private void follow(String code) {"));
        check(follow.indexOf(".clear();") > 0 && follow.indexOf(".clear();") < follow.indexOf("showPair(code, "), "a followed link never waits for a second time");
        System.out.println(assertions + " waiting link assertions passed.");
    }
}
