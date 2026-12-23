// Owns: when the phone's PC may start without the person: every case that must stay off, and the end of a loop of starts.
// Never: the restart itself (tools/phonepc on an emulator shows that).
package com.teydralab.autark.android.phonepc;

public final class BackRuleTest {
    private static int checks;

    public static void main(String[] args) {
        //                      on     removing own    entered listed joined allowed
        check(BackRule.may(true,  false, false, true,  true,  true,  true),  "a PC of a company that was on is back");
        check(BackRule.may(true,  false, true,  true,  true,  false, false), "a company on this phone is back, whatever the switch for other companies' agents says");
        check(!BackRule.may(false, false, false, true,  true,  true,  true),  "switched off, or Stop in the notice: it stays off");
        check(!BackRule.may(false, false, true,  true,  true,  false, true),  "Stop holds for a company on this phone too");
        check(!BackRule.may(true,  true,  false, true,  true,  true,  true),  "a removal under way starts nothing");
        check(!BackRule.may(true,  true,  true,  true,  true,  false, true),  "nor for a company on this phone");
        check(!BackRule.may(true,  false, false, true,  true,  true,  false), "\"Agents may work on this phone\" is off");
        check(!BackRule.may(true,  false, false, true,  true,  false, true),  "never joined: its code went with the app");
        check(!BackRule.may(true,  false, true,  false, true,  false, true),  "an own company begun but never entered");
        check(!BackRule.may(true,  false, true,  true,  false, false, true),  "an own company the app no longer lists");
        check(!BackRule.may(true,  false, false, true,  false, true,  true),  "a PC of no company");

        long now = 1_800_000_000_000L;
        String kept = null;
        for (int start = 1; start <= BackRule.MOST; start++) { kept = BackRule.counted(kept, now + start); check(kept != null, "start " + start + " by itself"); }
        check(BackRule.counted(kept, now + 60_000) == null, "one more right after them stays off");
        check(BackRule.counted(kept, now + BackRule.WITHIN - 1_000) == null, "and still does within the hour");
        String later = BackRule.counted(kept, now + BackRule.WITHIN + 60_000);
        check(later != null && !later.contains(","), "an hour later it counts from the beginning: " + later);
        check(BackRule.counted(kept, now - 5 * BackRule.WITHIN) != null, "a clock that was set back holds nothing off");
        check(BackRule.counted("rubbish,,-", now) != null, "a broken note holds nothing off");
        System.out.println("BackRuleTest: " + checks + " checks passed.");
    }

    private static void check(boolean right, String what) { checks++; if (!right) throw new AssertionError(what); }
}
