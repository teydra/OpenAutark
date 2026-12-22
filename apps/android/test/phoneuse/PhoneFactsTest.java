// Owns: host checks of the words phone.status uses for what Android reports (PhoneFacts, 10.12.2026): the display, the battery
// percent, the network and the free storage say what the ADB route says where the fields overlap, and an unknown value is
// null / -1 (left out), never a guess. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class PhoneFactsTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) {
        check("on".equals(PhoneFacts.display(PhoneFacts.DISPLAY_ON)) && "on".equals(PhoneFacts.display(PhoneFacts.DISPLAY_ON_SUSPEND)), "ON and ON_SUSPEND are on");
        check("off".equals(PhoneFacts.display(PhoneFacts.DISPLAY_OFF)), "OFF is off");
        check("doze".equals(PhoneFacts.display(PhoneFacts.DISPLAY_DOZE)) && "doze".equals(PhoneFacts.display(PhoneFacts.DISPLAY_DOZE_SUSPEND)), "DOZE and DOZE_SUSPEND are doze");
        check(PhoneFacts.display(0) == null && PhoneFacts.display(5) == null, "STATE_UNKNOWN and numbers Autark does not know are left out");
        check(PhoneFacts.lit(true, PhoneFacts.DISPLAY_ON, false) && !PhoneFacts.lit(false, PhoneFacts.DISPLAY_ON, false), "on is on; a display about to go off, with PowerManager's no, is not");
        check(!PhoneFacts.lit(true, PhoneFacts.DISPLAY_OFF, false) && !PhoneFacts.lit(true, PhoneFacts.DISPLAY_DOZE, false), "a second screen keeps PowerManager's yes while the phone's own display is dark");
        check(PhoneFacts.lit(true, PhoneFacts.DISPLAY_OFF, true) && PhoneFacts.lit(true, 0, false), "at the ear in a call the phone is in use; a state Autark does not know leaves PowerManager's word");

        check(PhoneFacts.percent(36, 50) == 72 && PhoneFacts.percent(100, 100) == 100 && PhoneFacts.percent(0, 100) == 0, "level of scale as a percent");
        check(PhoneFacts.percent(-1, 100) == -1 && PhoneFacts.percent(5, 0) == -1 && PhoneFacts.percent(101, 100) == -1, "no level, no scale or level above scale: no percent");

        check("none".equals(PhoneFacts.network(false, true, false, false)), "not connected is none, whatever the transports say");
        check("wifi".equals(PhoneFacts.network(true, true, false, false)) && "wifi".equals(PhoneFacts.network(true, true, true, false)), "Wi-Fi, also under a VPN that rides both");
        check("mobile".equals(PhoneFacts.network(true, false, true, false)), "mobile data");
        check("ethernet".equals(PhoneFacts.network(true, false, false, true)) && "other".equals(PhoneFacts.network(true, false, false, false)), "ethernet, and other for the rest");

        check(PhoneFacts.megabytes(5L * 1024 * 1024 * 1024) == 5120 && PhoneFacts.megabytes(1024 * 1024 - 1) == 0 && PhoneFacts.megabytes(-3) == 0, "free storage in whole megabytes, down");

        System.out.println("PhoneFactsTest ok (" + assertions + " checks)");
    }
}
