// Words heard twice count once, also when the second hearing spells them differently.
package com.teydralab.autark.android.phoneuse;

public final class NewWordsTest {
    private static int checks;

    private static void same(String want, String got) { checks++; if (!want.equals(got)) throw new AssertionError("'" + want + "' but '" + got + "'"); }

    public static void main(String[] args) {
        same(" for a lamp", NewWords.since("", " for a lamp", false));
        same("for a lamp.", NewWords.since("Please open the shop and look", "the Shop, and look for a lamp.", false));
        same("nach einer Lampe", NewWords.since("Öffne den Laden und such", "Öffne den Laden und suche nach einer Lampe", false));
        same("", NewWords.since("open the shop", "Open the shop.", false));
        same("Close it", NewWords.since("open the shop", "Close it", false)); // nothing in common: all of it is new
        same("打开", NewWords.since("你好", "你好打开", false));

        same("it", NewWords.rest("Send", "Send it"));
        same("calendar", NewWords.rest("Open the cal", "Open the calendar")); // it was half a word
        same("the shop", NewWords.rest("Open.", "Open. the shop"));
        same("", NewWords.rest("Send it", "Send it ."));
        same("", NewWords.rest("Send it", ""));
        same("to Anna", NewWords.rest("Sent it", "Send it to Anna")); // the line changed its mind
        same("你", NewWords.rest("打开", "打开你"));
        System.out.println("NewWordsTest: " + checks + " checks passed");
    }
}
