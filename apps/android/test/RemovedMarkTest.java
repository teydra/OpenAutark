// Owns: host checks of RemovedMark (2.1.199): a company that let this phone go is known as that after a restart, for that company
// and that pairing alone, until a PC serves the phone or it is paired anew; and that the app sets, shows and clears it.
package com.teydralab.autark.android;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.Map;

public final class RemovedMarkTest {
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

    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), "app/src/main/java/com/teydralab/autark/android/" + name)), StandardCharsets.UTF_8).replace("\r\n", "\n");
    }

    public static void main(String[] args) throws Exception {
        Map<String, String> disk = new HashMap<>();
        RemovedMark mark = new RemovedMark(store(disk));
        check(!mark.on("1", "dev_a"), "no company let the phone go at first");
        mark.set("1", "dev_a");
        check(new RemovedMark(store(disk)).on("1", "dev_a"), "a new process still knows it");
        check(!mark.on("2", "dev_a"), "another company is not meant");
        check(!mark.on("1", "dev_b"), "the word of an ended link does not count for a phone paired anew");
        check(!mark.on("1", null) && !mark.on(null, "dev_a"), "a company that is not here any more has no mark");
        mark.clear("2");
        check(mark.on("1", "dev_a"), "clearing another company changes nothing");
        mark.clear("1");
        check(!mark.on("1", "dev_a") && disk.isEmpty(), "cleared, and nothing of it stays");
        mark.set("1", ""); mark.set("1", null); mark.set(null, "dev_a");
        check(disk.isEmpty(), "without a company or a device there is nothing to keep");

        String link = source("CompanyLink.java"), main = source("MainActivity.java"), port = source("NativePort.java");
        check(link.contains("connection.onLetGo(() -> removedMark(app).set(company, connection.paired().deviceId));"), "the PC's word sets it");
        check(link.contains("connection.onServed(() -> removedMark(app).clear(company));"), "a PC that serves the phone clears it");
        check(link.indexOf("connection.onServed(") < link.indexOf("connection.start("), "both listen before the first channel");
        check(main.contains("boolean removed = !connected && link != null && CompanyLink.removedMark(this).on(link.company, companies.deviceIdOf(link.company));"), "it shows only while no PC of the company is linked");
        String finished = main.substring(main.indexOf("String added = companies.add(paired, false, user);"), main.indexOf("PhonePc.added(this, added, paired);"));
        check(finished.contains("CompanyLink.removedMark(this).clear(added);"), "a finished pairing clears it");
        check(source("CompanyOffers.java").contains("CompanyLink.removedMark(app).clear(id);"), "so does a company added again from another device's list");
        String kept = main.substring(main.indexOf("private static boolean forgetKept("), main.indexOf("private static void forgetNative("));
        check(kept.contains("CompanyLink.removedMark(context).clear(company);"), "it goes with every Forget");
        check(port.contains("if (removed) status.put(\"removed\", true);"), "the page hears it with the status");
        System.out.println(assertions + " removed mark assertions passed.");
    }
}
