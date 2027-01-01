// Owns: host checks of the request "Let the AI use this phone" (owner/Konrad 24.11.2026, #821): the large card shows only
// with the app open in front, never twice, and not for five minutes after "Not now" (the notification stays meanwhile);
// the words for each of the three cases: not agreed, only the switch is off, the add-on is missing. Never: a device
// test – the card's look and the notification are checked on a phone.
package com.teydralab.autark.android;

public final class PhoneUseAskRuleTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) {
        long t = 1_000_000_000L;
        check(PhoneUseAskRule.cardDue(true, false, t, 0), "open in front, nothing up, never dismissed: card");
        check(!PhoneUseAskRule.cardDue(false, false, t, 0), "app in the background: notification only");
        check(!PhoneUseAskRule.cardDue(true, true, t, 0), "one card at a time");
        check(!PhoneUseAskRule.cardDue(true, false, t, t - 60_000), "a minute after Not now: no card");
        check(!PhoneUseAskRule.cardDue(true, false, t, t - PhoneUseAskRule.CARD_PAUSE_MS + 1), "just inside the pause: no card");
        check(PhoneUseAskRule.cardDue(true, false, t, t - PhoneUseAskRule.CARD_PAUSE_MS), "pause over: the card again");
        check(PhoneUseAskRule.cardDue(true, false, t, t + 5_000), "a clock set back never keeps the card away");
        check("Let the AI use this phone".equals(PhoneUseAskRule.TITLE), "title");
        // Mika, S9, 27.11.2026: the words follow where the tap really goes, so who agreed before is promised no reading
        check(PhoneUseAskRule.line(false, true).contains("First read what that means") && PhoneUseAskRule.line(false, false).equals(PhoneUseAskRule.line(false, true)), "not agreed: reading comes first");
        check("Read and turn on".equals(PhoneUseAskRule.button(false, false)) && PhoneUseAskRule.prompt(false, true).startsWith("Tap to read what this does"), "not agreed: button and notification say so");
        check(PhoneUseAskRule.line(true, true).contains("switched off") && !PhoneUseAskRule.line(true, true).contains("read"), "agreed: only the switch");
        check("Turn back on".equals(PhoneUseAskRule.button(true, true)) && PhoneUseAskRule.prompt(true, true).equals("Phone use is switched off. Tap to turn it back on."), "agreed: button and notification");
        check(PhoneUseAskRule.line(true, false).contains("a small add-on, Autark Control") && "Add it".equals(PhoneUseAskRule.button(true, false))
                && PhoneUseAskRule.prompt(true, false).contains("Autark Control"), "agreed in an app that had phone use inside: the add-on is named");
        check(PhoneUseAskRule.line(true, false).contains("moved out of the app"), "it says why phone use stopped");
        check(PhoneUseAskRule.movedDue(false, 0) && PhoneUseAskRule.movedDue(false, 1) && PhoneUseAskRule.movedDue(false, 2), "a tap beside the card does not lose it");
        check(!PhoneUseAskRule.movedDue(false, PhoneUseAskRule.MOVED_TIMES), "but it does not come for ever");
        check(!PhoneUseAskRule.movedDue(true, 1), "Not now ends it at once");
        System.out.println(assertions + " phone-use request assertions passed.");
    }
}
