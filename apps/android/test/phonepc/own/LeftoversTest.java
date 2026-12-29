// Owns: which programs count as left over from the phone's Linux: those without a run above them, and nothing else of the app.
// Never: reads a real /proc (only Android has the processes; tools/phonepc on an emulator).
package com.teydralab.autark.android.phonepc;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

public final class LeftoversTest {
    private static final String APK = "/data/app/~~x==/com.teydralab.autark-1/lib/arm64/", LINUX = "/data/data/com.teydralab.autark/no_backup/phonepc";
    private static final int APP = 100;
    private static int checks;

    public static void main(String[] args) {
        Map<Integer, Leftovers.One> all = new HashMap<>();
        all.put(APP, new Leftovers.One(50, "/system/bin/app_process64"));
        all.put(101, new Leftovers.One(50, "/system/bin/app_process64")); // another process of the app
        all.put(110, new Leftovers.One(APP, "/system/bin/sh")); // a command of the app's own
        all.put(120, new Leftovers.One(APP, APK + "libproot.so"));
        all.put(121, new Leftovers.One(120, APK + "libproot-loader.so"));
        all.put(122, new Leftovers.One(121, APK + "libproot-loader.so"));
        same("[]", Leftovers.among(all, APP, LINUX, true), "a run that lives, and what is not from the Linux, stays");

        all.remove(120); // Android ended proot alone
        all.put(121, new Leftovers.One(1, APK + "libproot-loader.so"));
        all.put(123, new Leftovers.One(1, LINUX + "/root/usr/bin/node"));
        same("[121, 122, 123]", Leftovers.among(all, APP, LINUX, true), "what ran in it is left over");

        all.put(130, new Leftovers.One(APP, APK + "libproot.so"));
        all.put(131, new Leftovers.One(130, APK + "libproot-loader.so"));
        all.put(140, new Leftovers.One(1, APK.replace("x==", "old==") + "libproot.so"));
        same("[121, 122, 123, 140]", Leftovers.among(all, APP, LINUX, true), "beside a new run, and from the app before its update");

        all.put(150, new Leftovers.One(151, APK + "libproot-loader.so"));
        all.put(151, new Leftovers.One(150, APK + "libproot-loader.so"));
        same("[121, 122, 123, 140, 150, 151]", Leftovers.among(all, APP, LINUX, true), "numbers that changed while they were read lead to no endless search");
        all.put(160, new Leftovers.One(1, LINUX + "-1/root/usr/bin/node"));
        same("[123]", Leftovers.among(all, APP, LINUX, false), "a later cleanup leaves the shared loader and other company alone");
        same("[160]", Leftovers.among(all, APP, LINUX + "-1", false), "only this company's runtime is left over");
        System.out.println("LeftoversTest: " + checks + " checks passed.");
    }

    private static void same(String expected, List<Integer> found, String what) {
        checks++;
        String actual = new TreeSet<>(found).toString();
        if (!expected.equals(actual)) throw new AssertionError(what + ": expected " + expected + ", got " + actual);
    }
}
