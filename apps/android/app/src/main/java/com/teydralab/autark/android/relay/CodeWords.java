// Owns: what the person reads while this phone shows a code to type on a device of the company (PairScreens' wait level and
// OfferCode's dialog): the sentence, and the digits as they stand on the screen – two values, never one text. A name the other
// device sent shows no four digits in a row (masked: the desktop's maskedDigits in shared/text/device-label.ts); beside eight
// digits none stands at all. Plain Java, tested on the host.
// Never: keeps, logs or sends a code, or finds one in a text.
package com.teydralab.autark.android.relay;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class CodeWords {
    private static final String OTHER = "your other device";
    /** Four digits or more with no letter between them, in any script: what a code looks like. */
    private static final Pattern LIKE_A_CODE = Pattern.compile("\\p{N}(?:[^\\p{L}\\p{N}]*+\\p{N}){3,}+");

    /** Letters and marks that are drawn as nothing or as a blank: with the format characters (each a space here) Unicode's
     *  Default_Ignorable_Code_Point, which Java cannot name and the desktop's plainLabel drops as well. */
    private static final Pattern NOT_DRAWN = Pattern.compile("[\\x{34F}\\x{115F}\\x{1160}\\x{17B4}\\x{17B5}\\x{180B}-\\x{180D}\\x{180F}\\x{3164}\\x{FE00}-\\x{FE0F}\\x{FFA0}\\x{E0100}-\\x{E01EF}]");

    private CodeWords() {}

    /** "4 5 3 6", and eight digits as two groups: "4536 8127". Digits 0-9 only. */
    public static String spaced(String code) {
        String digits = code == null ? "" : code.replaceAll("[^0-9]", "");
        return digits.length() == 8 ? digits.substring(0, 4) + " " + digits.substring(4) : digits.replaceAll("([0-9])(?=[0-9])", "$1 ");
    }

    /** `text` without the letters and marks nobody sees. */
    static String drawn(String text) { return NOT_DRAWN.matcher(text).replaceAll(""); }

    /** `text` with a dot for each digit of such a run: "4821 1234" reads "•••• ••••", "Galaxy S23" stays. For short texts, already cut. */
    static String masked(String text) {
        Matcher runs = LIKE_A_CODE.matcher(text);
        StringBuilder out = new StringBuilder();
        int from = 0;
        for (; runs.find(); from = runs.end()) out.append(text, from, runs.start()).append(runs.group().replaceAll("\\p{N}", "•"));
        return out.append(text.substring(from)).toString();
    }

    /** `pcName`: null where only our own words stand beside the code. */
    public static String type(String pcName) { return "Type this code on " + (pcName == null ? OTHER : pcName) + "."; }

    /** The wait's line: who joins what (RemotePair.Asked; null: nothing of it), then where the code goes. */
    public static String waits(String pcName, String joining) { return (joining == null ? "" : joining + ". ") + type(pcName); }

    /** An older device shows the code as well, and the person compares; `joining` as RemotePair.Asked says it. */
    public static String same(String joining) { return joining + " – accept it where the same code shows."; }

    /** `company`: one deleted from this phone. A device there mostly lets it in again by itself. */
    public static String again(String company) { return "Adding " + company + " again. If one of your devices there asks, type this code."; }

    /** The company's page starts the request ("Add to this phone"); `company`: this phone's own name for it. */
    public static String offer(String company, String pcName) { return "To add " + (company == null ? "this company" : company) + ", type this code on " + (pcName == null ? OTHER : pcName) + "."; }
}
