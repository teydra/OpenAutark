// Owns: host checks of a join code as the phone reads it (relay/Invite): the same text, id and sealed secret the desktop makes of
// the same bytes (shared/company/invite.ts, run on 29.12.2026 with the test companies of same-number-companies.json), found in a
// message, refused when a part is missing; and that PairTarget hands it and a company's QR link on as they are.
// Never: a pairing (relay/PairLanesTest).
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.ConnectionAddress;
import java.util.Arrays;

public final class InviteTest {
    private static int assertions;
    static final String CODE = "AJ1-811926419-6UUzsFtpnxwu-U2_LFahhQECAwQFBgcICQoLDA0ODxA";
    private static final String QR = "https://openautark.com/my-id/#id2.AgM0dQ-YvVn8_JRtpFqqvpM74VSktQlOHEq_QoZlBfPJfnSLL5VLZjCWfNjHwRHW838AAAAAAAAAAAAAAAAAAAAAAAA.id";

    public static void main(String[] args) throws Exception {
        PairTargetTest.Company[] both = PairTargetTest.sameDigits();
        Invite code = Invite.of(CODE);
        equal("811926419", code.digits);
        equal(CODE.substring(14), code.last43);
        equal("ai_azcDWuoMLpL_lxUeujRCTg", code.id());
        byte[] session = new byte[32], transcript = new byte[32];
        Arrays.fill(session, (byte) 7);
        Arrays.fill(transcript, (byte) 9);
        equal("pCV6Y2GzsInZOrCTUwlDEiZjLvGKmPCCjIAIhPJfuVU", code.sealed(session, transcript));
        check(code.madeBy(both[0].key, both[1].key), "made by the second key in the first company");
        check(!code.madeBy(both[1].key, both[0].key) && !code.madeBy(both[0].key, both[0].key), "and by nobody else");

        for (String text : new String[] { CODE, " aj1-" + CODE.substring(4) + "\n", "Aj1-811926419-\n" + CODE.substring(14), "Your code: " + CODE + ", it works once.", "(" + CODE + ")",
                CODE.substring(0, 30) + " " + CODE.substring(30) }) {
            check(Invite.looksLikeOne(text), text);
            equal(CODE, Invite.of(text).text());
            equal(CODE, ConnectionAddress.code(ConnectionAddress.address(text)));
            equal(CODE, ConnectionAddress.scanned(ConnectionAddress.address(text)));
        }
        for (String part : new String[] { "AJ1-", "AJ1-811926419", CODE.substring(0, 56), CODE + "A", "AJ1-81192641-" + CODE.substring(14), "AJ1-81192641a-" + CODE.substring(14) }) {
            refused(() -> ConnectionAddress.code(part), Invite.INCOMPLETE);
            equal(Invite.INCOMPLETE, ConnectionAddress.refused(part, "other"));
            check(ConnectionAddress.scanned(part) == null, part);
        }
        for (String other : new String[] { "AJ2-1", "xaj1-", "AJ1", "", "811 926 419", null }) check(!Invite.looksLikeOne(other), String.valueOf(other));

        PairTarget target = PairTarget.of(CODE);
        check(target.whole() && !target.digitsAlone() && target.companyKey == null && target.qr == null, "a join code vouches for itself");
        equal(CODE, target.text());
        equal("811926419", target.digits);

        PairTarget scanned = PairTarget.of(ConnectionAddress.scanned(QR));
        check(scanned.whole() && !scanned.digitsAlone() && scanned.invite == null && scanned.qr != null, "a QR code vouches for its device");
        equal(QR, scanned.text());
        equal("", scanned.digits);
        for (String code2 : new String[] { CODE, QR }) check(ConnectionAddress.whole(code2) && ConnectionAddress.digits(code2).isEmpty() && !code2.contains(" "), "no digits to show");
        check(!ConnectionAddress.whole("811926419") && !ConnectionAddress.whole(both[0].key + "#811926419"), "digits to type or compare");
        equal(QR, ConnectionAddress.fromLink(QR.replace("#", "%23")));
        equal(QR, ConnectionAddress.fromLink(ConnectionAddress.address("Join us: " + QR + " – see you")));
        String damaged = QR.replace("AgM0", "AgM1");
        check(ConnectionAddress.fromLink(damaged.replace(".id", "")) == null, "cut off");
        equal(PairTarget.INCOMPLETE, ConnectionAddress.refused(QR.replace(".id", ""), "other"));
        refused(() -> PairTarget.of(QR.replace("AgM", "AgE")), PairTarget.INCOMPLETE);
        System.out.println(assertions + " join code assertions passed.");
    }

    private static void refused(Runnable work, String message) {
        try { work.run(); } catch (IllegalArgumentException error) { equal(message, error.getMessage()); return; }
        throw new AssertionError("not refused: " + message);
    }
    private static void equal(Object expected, Object actual) { check(expected.equals(actual), expected + " != " + actual); }
    private static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); assertions++; }
}
