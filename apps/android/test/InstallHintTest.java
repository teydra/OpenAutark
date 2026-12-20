// Owns: host checks of the Auto Blocker line (InstallHint, 5I1): a Samsung on Android 14+ gets it, any other phone not.
package com.teydralab.autark.android;

public final class InstallHintTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) {
        check(InstallHint.autoBlocker("samsung", 34) && InstallHint.autoBlocker("Samsung", 36), "a Samsung on Android 14+ may have Auto Blocker");
        check(!InstallHint.autoBlocker("samsung", 33), "One UI 5 (Android 13) has none");
        check(!InstallHint.autoBlocker("Google", 35) && !InstallHint.autoBlocker(null, 35), "other phones: no hint");
        String line = InstallHint.withHint("Android did not install the update.", "samsung", 34);
        check(line.startsWith("Android did not install the update. ") && line.contains("Auto Blocker") && line.contains("Security and privacy"), "the line says where to switch it off");
        check(InstallHint.withHint("Allow it.", "Xiaomi", 34).equals("Allow it."), "elsewhere the line stays as it was");
        System.out.println(assertions + " install hint assertions passed.");
    }
}
