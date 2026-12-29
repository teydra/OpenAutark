package com.teydralab.autark.android.pair;

import com.teydralab.autark.android.relay.CodeWords;

/** What the pairing screens say while My ID is on, on a phone without a company and on one that has some. */
public final class PairWordsTest {
    private static final String THEN = "Already in it? Under “Create new account”, type your name as it stands there and tap “I'm already in this company”. After that, My ID in the profile menu links your other devices.";
    private static final String NEXT = "Join your first company with its Company ID. " + THEN;
    private static final String MINE = "https://openautark.com/my-id/#id1.AAAA.id", DAMAGED = "https://openautark.com/pair/#abc#81192641", OTHER = "other";

    public static void main(String[] args) {
        check(PairWords.help(true).startsWith("Join your first company with its Company ID (on a PC under Team, +") && PairWords.help(true).endsWith(THEN), "without a company: the Company ID first, where it stands, and the way for somebody who is in that company");
        check(!PairWords.help(true).contains("your profile menu here"), "without a company nothing sends to a profile menu this phone has not got");
        check(PairWords.help(false).contains("older My ID") && PairWords.help(false).contains("If My ID is in your profile menu here"), "with a company: the profile menu here links own devices");

        // A company's number with its check digit moved is a person's; every number has exactly one such last digit.
        String person = null;
        for (char last = '0'; last <= '9'; last++) if (com.teydralab.autark.android.person.PersonProof.isNumber("81192641" + last)) person = "81192641" + last;
        check(person != null, "a person's number to try");
        String spaced = person.substring(0, 3) + " " + person.substring(3, 6) + "-" + person.substring(6);
        for (String text : new String[] { MINE, " " + MINE, MINE.replace("#", "%23"), person, spaced }) {
            same(PairWords.refusal(text, true, OTHER), "This code belongs to a My ID. " + NEXT);
            same(PairWords.refusal(text, false, OTHER), "Use this My ID in your profile menu if available. Here, use a Company ID.");
        }
        for (boolean first : new boolean[] { true, false }) {
            same(PairWords.refusal(DAMAGED, first, OTHER), "This link is not complete. Scan the QR code again.");
            for (String text : new String[] { null, "", "hello", "81192641", "https://example.com" }) same(PairWords.refusal(text, first, OTHER), OTHER);
        }

        // The wait's first line says what happens now, and none of the ways waits for a server alone.
        String invite = "AJ1-482913076-" + "A".repeat(43);
        check(com.teydralab.autark.android.relay.Invite.looksLikeOne(invite), "a join code to try");
        same(PairWords.asking("482913076"), "Finding a device of the company…");
        same(PairWords.asking(invite), "Joining the company…");
        check(PairWords.offered(invite).startsWith("This join code adds this phone to a company at once. It works one time.") && PairWords.offered(invite).endsWith("Go on only if it came from your own company."), "a join code from outside says what it does before it does it");
        check(PairWords.help(true).contains("or a join code you were sent") && PairWords.help(false).contains("a join code you were sent"), "both helps name the join code");
        same(CodeWords.older("81274536"), "Older version? It asks for eight digits: 8127 4536");
        same(CodeWords.nobody("482913076"), "Nothing shows up there? Check that Autark is open on that device and that its Company ID is 482 913 076. If somebody declined there, tap Cancel and ask again.");
        same(CodeWords.nobody(""), "Nothing shows up there? Check that Autark is open on that device. If somebody declined there, tap Cancel and ask again.");
        System.out.println("PairWordsTest ok");
    }

    private static void same(String is, String should) { check(should.equals(is), "\"" + is + "\" instead of \"" + should + "\""); }
    private static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); }
}