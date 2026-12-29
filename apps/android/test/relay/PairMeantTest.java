// Owns: host checks that a pairing is with the company it is meant for, where two companies have the same nine digits
// (PhonePairing over a real RelayLink, FakeWs as the meeting server, RemotePairTest's stand-in as the PC that answers): with
// the company's key only its devices are asked; digits alone ask nobody when several companies have them, and else nothing
// of the answer counts before the person typed this phone's eight digits there (or here the four that an older PC shows), and
// the first device that took such a request up is the only one; a returning phone asks once more as a new one when the PC says
// so. A link another app opened (OpenedLink) names the company for the search, and all else goes as with digits alone. Also the
// words beside a code (CodeWords).
// The companies are test keys (PairTargetTest.sameDigits).
// Never: the exchange itself (RemotePairTest), the screens, or a real meeting server.
package com.teydralab.autark.android.relay;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;

public final class PairMeantTest {
    private static int assertions;
    private static final byte[] PC_SEED = fill(0x22), OTHER_PC_SEED = fill(0x66); // RemotePairTest's stand-in answers as the first
    private static final String PC = pub(PC_SEED);
    private static PairTargetTest.Company own, other;

    public static void main(String[] args) throws Exception {
        own = PairTargetTest.sameDigits()[0];
        other = PairTargetTest.sameDigits()[1];
        withKey();
        severalCompanies();
        typedThere();
        otherDigitsThere();
        firstTaken();
        words();
        openedLink();
        openedLinkTypedThere();
        openedLinkEnds();
        typedDigits();
        wrongDigits();
        leftWhileTyping();
        linkEndsWhileTyping();
        nobodyToCompare();
        otherCompanysAnswer();
        askedAgain();
        unusableBox();
        callers();
        System.out.println(assertions + " meant company assertions passed.");
    }

    /** The key says which company: whatever else has the digits is not asked, shown or paired with. */
    private static void withKey() throws Exception {
        try (Run run = new Run()) {
            run.found(entry(OTHER_PC_SEED, other), entry(PC_SEED, own));
            run.pair(PairTarget.company(own.key)).ends();
            check(run.paired != null, "paired: " + run.why);
            equal(own.key, run.paired.company.companyPub, "the company of the key");
            equal(Crypto.fingerprint(Crypto.fromB64url(PC)), run.paired.answered, "with the PC that answered");
            equal(Collections.nCopies(3, fp(PC_SEED)), run.asked(), "only that company's device is asked");
            check(run.finds().get(0).contains("\"company\":\"" + own.key + "\""), "the meeting server hears which company");
            equal(Arrays.asList("code " + run.pc.code), run.shown, "the code shows at once, nothing is typed");
        }
        try (Run run = new Run()) {
            run.found(entry(OTHER_PC_SEED, other));
            run.pair(PairTarget.company(own.key)).ends();
            check(run.why.startsWith("No device with this code is online.") && run.asked().isEmpty() && run.shown.isEmpty(), "none of that company is there: " + run.why);
        }
        try (Run run = new Run()) {
            run.server.several = true;
            run.found(entry(PC_SEED, own));
            run.pair(PairTarget.company(own.key)).ends();
            check(run.paired != null, "that others have the digits changes nothing: " + run.why);
        }
    }

    private static void severalCompanies() throws Exception {
        Map<String, Object> plain = entry(OTHER_PC_SEED, other);
        plain.remove("cert"); // a device that accepts guests: it is of no company, and is named beside `several`
        List<List<Map<String, Object>>> answers = Arrays.asList(
                Collections.emptyList(), Collections.singletonList(plain), Collections.singletonList(entry(PC_SEED, own)),
                Arrays.asList(entry(OTHER_PC_SEED, other), entry(PC_SEED, own))); // the last: a meeting server from before `several`
        for (List<Map<String, Object>> answer : answers) try (Run run = new Run()) {
            run.server.several = answer.size() < 2;
            run.found(answer);
            run.pair(own.digits).ends();
            equal(PairTarget.SEVERAL, run.why, "digits of several companies");
            check(run.why.contains("QR code") && run.why.contains("join code"), "the two ways a phone has to name the company");
            check(run.paired == null && run.asked().isEmpty() && run.shown.isEmpty() && run.check == null, "nobody is asked");
            check(!run.finds().get(0).contains("company"), "digits name no key");
        }
    }

    /** The PC takes the code typed: this phone shows the digits and asks its person for none. */
    private static void typedThere() throws Exception {
        try (Run run = new Run()) {
            run.pc.types = true;
            run.pairing.have = Collections.singletonList(other.key);
            run.pairing.comesBack(new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(Crypto.newSeed()), "dev_old0000000000001", Collections.emptyList()), 7);
            run.found(entry(PC_SEED, own));
            run.pair(own.digits).ends();
            check(run.paired != null && own.key.equals(run.paired.company.companyPub), "paired: " + run.why);
            check(run.check == null && run.shown.size() == 1 && run.shown.get(0).matches("type " + run.pc.code + "[0-9]{4}"), "eight digits to type there: " + run.shown);
            equal(Arrays.asList("null | null"), run.beside, "and nothing the other device says about itself beside them");
            equal(Arrays.asList("remote1", "remote2", "remote3", "remote3"), run.kinds(), "typed, then the answer");
            check(!run.seen.get(1).containsKey("back") && !run.seen.get(2).containsKey("about") && run.seen.get(3).containsKey("about"), "what it holds only after the proof");
        }
        try (Run run = new Run()) {
            run.pc.types = true;
            run.pc.info.put("name", "PC\n4821 1234");
            run.found(entry(PC_SEED, own));
            run.pair(PairTarget.company(own.key)).ends();
            check(run.paired != null, "with the key: " + run.why);
            equal(Arrays.asList("type " + run.pc.code), run.shown, "four digits to type there");
            equal(Arrays.asList("PC •••• •••• | Joining Teydra Lab"), run.beside, "on one line, and no second code in it");
        }
    }

    /** What was typed there is not what stands here: the end, with the reason, and nothing kept. */
    private static void otherDigitsThere() throws Exception {
        for (boolean unasked : new boolean[] { false, true }) try (Run run = new Run()) {
            run.pc.types = true;
            run.pc.unasked = unasked;
            run.typing = (code) -> code.substring(0, 4) + wrong(code.substring(4), 1);
            run.found(entry(PC_SEED, own), entry(OTHER_PC_SEED, own));
            run.pair(own.digits).ends();
            equal(RemotePair.NOT_THESE, run.why, "the reason");
            check(run.paired == null && run.pairing.companies.isEmpty(), "nothing is paired");
            equal(Arrays.asList("remote1", "remote2", "remote3", "remoteCancel"), run.kinds(), "the other device is told, no next one is asked");
        }
        check(RemotePair.NOT_THESE.contains("Nothing was added here.") && RemotePair.NOT_THESE.contains("Settings › Devices") && RemotePair.NOT_THESE.contains("Then ask again.")
                && RemotePair.NOT_THESE.contains("a different device is answering: use the QR code"), "what to do then");
    }

    /** Digits alone: once a device took the request up, its failure is the end. With the key every device found is the company's. */
    private static void firstTaken() throws Exception {
        for (Object types : new Object[] { true, null }) try (Run run = new Run()) {
            run.pc.types = types;
            run.pc.refuse = "not_found";
            run.found(entry(PC_SEED, own), entry(OTHER_PC_SEED, own));
            run.pair(own.digits).ends();
            equal(RemotePair.REFUSED, run.why, "the reason, in this phone's words");
            equal(Arrays.asList("remote1", "remote2", "remoteCancel"), run.kinds(), "it is told");
            equal(Collections.nCopies(3, fp(PC_SEED)), run.asked(), "and no other device is asked");
        }
        try (Run run = new Run()) {
            run.pc.types = true;
            run.found(entry(OTHER_PC_SEED, own), entry(PC_SEED, own)); // another device answers for the first: it is not taken up
            run.pair(own.digits).ends();
            check(run.paired != null && fp(PC_SEED).equals(run.paired.answered), "a stale entry does not end the search: " + run.why);
        }
        try (Run run = new Run()) {
            run.pc.types = true;
            run.pc.refuse = "not_found";
            run.found(entry(PC_SEED, own), entry(OTHER_PC_SEED, own));
            run.pair(PairTarget.company(own.key)).ends();
            equal("Taken.", run.why, "the first reason");
            check(run.asked().contains(fp(OTHER_PC_SEED)), "with the key the next one is asked");
            equal(Arrays.asList("remote1", "remote2", "remoteCancel", "remote1"), run.kinds(), "once the first one was told");
        }
        for (boolean key : new boolean[] { true, false }) try (Run run = new Run()) { // a name that is taken: the company's answer, so no other device is asked
            run.pc.types = true;
            run.pc.refuse = "conflict";
            run.found(entry(PC_SEED, own), entry(OTHER_PC_SEED, own));
            run.pair(key ? PairTarget.company(own.key) : own.digits).ends();
            equal(key ? "Taken." : RemotePair.NAME_OR_EARLIER, run.why, "the reason");
            equal(Arrays.asList("remote1", "remote2", "remoteCancel"), run.kinds(), "it is told");
        }
    }

    /** What stands on the screen. */
    private static void words() {
        equal("4536 8127", CodeWords.spaced("45368127"), "two groups");
        equal("4 5 3 6", CodeWords.spaced("4536"), "four digits");
        equal("Type this code on Büro-PC.", CodeWords.type("Büro-PC"), "where to type it");
        equal("To add Teydra Lab, type this code on Büro-PC.", CodeWords.offer("Teydra Lab", "Büro-PC"), "Add to this phone");
        equal("Joining Teydra Lab as Ana – accept it where the same code shows.", CodeWords.same("Joining Teydra Lab as Ana"), "an older device");
        equal("Adding Teydra Lab again. If one of your devices there asks, type this code.", CodeWords.again("Teydra Lab"), "a company deleted here");
        equal("Type this code on your other device.", CodeWords.waits(null, null), "eight digits: our own words alone");
        equal("Joining Teydra Lab as Ana. Type this code on Büro-PC.", CodeWords.waits("Büro-PC", "Joining Teydra Lab as Ana"), "four digits");
        equal("To add Teydra Lab, type this code on your other device.", CodeWords.offer("Teydra Lab", null), "no name");
        equal("4 5 3 6", CodeWords.spaced("4x5\n3 6４٤"), "only 0-9");
        equal("", CodeWords.spaced(null), "no digits");
        String[][] cases = { { "4821 1234", "•••• ••••" }, { "4-8-2-1", "•-•-•-•" }, { "4821 asks", "•••• asks" }, { "PC 4821", "PC ••••" }, { "４８２１", "••••" }, { "④⑧②①", "••••" },
                { "482", "482" }, { "Galaxy S23", "Galaxy S23" }, { "DESKTOP-4F7K2Q9", "DESKTOP-4F7K2Q9" }, { "iPhone 15 Pro", "iPhone 15 Pro" }, { "", "" } };
        for (String[] one : cases) equal(one[1], CodeWords.masked(one[0]), one[0]);
        equal("••••••••", CodeWords.masked(CodeWords.drawn("48\u316421\u316412\u316434")), "letters drawn as a blank");
        for (int sign : new int[] { 0x34F, 0x115F, 0x1160, 0x17B4, 0x17B5, 0x180B, 0x180C, 0x180D, 0x180F, 0x3164, 0xFE00, 0xFE0F, 0xFFA0, 0xE0100, 0xE01EF })
            equal("48", CodeWords.drawn("4" + new String(Character.toChars(sign)) + "8"), "nobody sees " + Integer.toHexString(sign));
        equal("Büro 한국 កា e\u0301", CodeWords.drawn("Büro 한국 កា e\u0301"), "letters and marks one sees stay");
    }

    /** A link opened from outside holds its company's key, seen, until the digits in the field are others. */
    private static void openedLink() {
        String link = own.key + "#" + own.digits, marked = PairTarget.of(link).opened().text(), spaced = own.digits.substring(0, 3) + " " + own.digits.substring(3, 6) + " " + own.digits.substring(6);
        OpenedLink opened = new OpenedLink(link);
        check(opened.held(), "a link with a key is said");
        opened.changed(spaced);
        check(opened.held() && marked.equals(opened.go(own.digits)) && !marked.equals(link), "the digits as the field groups them are still the link's, and it says that it was opened");
        check(link.equals(opened.link(own.digits)) && "123456782".equals(opened.link("123456782")), "kept for later it is the link as it came, without the mark; other digits stay alone");
        opened.changed(spaced.substring(0, 10));
        check(!opened.held(), "changed digits drop it");
        opened.changed(spaced);
        check(!opened.held() && own.digits.equals(opened.go(own.digits)) && own.digits.equals(opened.link(own.digits)), "for good: the same digits typed again are the person's own");
        for (String none : new String[] { null, own.digits, "x#1", "" }) {
            OpenedLink plain = new OpenedLink(none);
            check(!plain.held(), "nothing to say: " + none);
            plain.changed("");
            check(!plain.held() && own.digits.equals(plain.go(own.digits)), "no key, no line: " + none);
        }
        equal("A link filled this in. Go on only if it came from your own company.", OpenedLink.LINE, "the line");
    }

    /** What Connect goes with after an opened link. */
    private static String fromLink() { return new OpenedLink(own.key + "#" + own.digits).go(own.digits); }

    /** An opened link: only its company's devices are asked, and that one has to prove the last four of eight digits. */
    private static void openedLinkTypedThere() throws Exception {
        for (boolean several : new boolean[] { false, true }) try (Run run = new Run()) {
            run.pc.types = true;
            run.server.several = several;
            run.pairing.have = Collections.singletonList(other.key);
            run.pairing.comesBack(new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(Crypto.newSeed()), "dev_old0000000000001", Collections.emptyList()), 7);
            if (several) run.found(entry(PC_SEED, own)); else run.found(entry(OTHER_PC_SEED, other), entry(PC_SEED, own));
            run.pair(fromLink()).ends();
            check(run.paired != null && own.key.equals(run.paired.company.companyPub), "paired: " + run.why);
            check(run.finds().get(0).contains("\"company\":\"" + own.key + "\""), "the meeting server hears which company");
            equal(Collections.nCopies(4, fp(PC_SEED)), run.asked(), "only that company's device is asked");
            check(run.check == null && run.shown.size() == 1 && run.shown.get(0).matches("type " + run.pc.code + "[0-9]{4}"), "eight digits to type there: " + run.shown);
            equal(Arrays.asList("null | null"), run.beside, "and nothing the other device says about itself beside them");
            equal(Arrays.asList("remote1", "remote2", "remote3", "remote3"), run.kinds(), "typed, then the answer");
            check(!run.seen.get(1).containsKey("back") && !run.seen.get(2).containsKey("about") && run.seen.get(3).containsKey("about"), "what it holds only after the proof");
        }
        try (Run run = new Run()) { // an older PC shows its own four, and nothing counts before the person typed them here
            run.found(entry(PC_SEED, own));
            run.pair(fromLink()).asks();
            Thread.sleep(150);
            equal(Arrays.asList("remote1", "remote2"), run.kinds(), "it is not asked for its answer yet");
            check(run.paired == null && run.shown.isEmpty(), "nothing shows and nothing is paired");
            equal(CodeCheck.Answer.SAME, run.check.type(run.pc.code), "the other device's digits");
            run.ends();
            check(run.paired != null && own.key.equals(run.paired.company.companyPub), "paired with an older one: " + run.why);
        }
    }

    /** An opened link that comes to nothing: the reason, and nobody else is asked. */
    private static void openedLinkEnds() throws Exception {
        try (Run run = new Run()) {
            run.pc.types = true;
            run.found(entry(OTHER_PC_SEED, other));
            run.pair(fromLink()).ends();
            check(run.why.startsWith("No device with this code is online.") && run.asked().isEmpty() && run.shown.isEmpty(), "none of that company is there: " + run.why);
        }
        try (Run run = new Run()) {
            run.pc.types = true;
            run.typing = (code) -> code.substring(0, 4) + wrong(code.substring(4), 1);
            run.found(entry(PC_SEED, own), entry(OTHER_PC_SEED, own));
            run.pair(fromLink()).ends();
            equal(RemotePair.NOT_THESE, run.why, "other last digits");
            check(run.paired == null && run.pairing.companies.isEmpty(), "nothing is paired");
            equal(Arrays.asList("remote1", "remote2", "remote3", "remoteCancel"), run.kinds(), "the other device is told, no next one is asked");
        }
        for (Object types : new Object[] { true, null }) try (Run run = new Run()) {
            run.pc.types = types;
            run.pc.refuse = "not_found";
            run.found(entry(PC_SEED, own), entry(OTHER_PC_SEED, own));
            run.pair(fromLink()).ends();
            equal(RemotePair.REFUSED, run.why, "the reason, in this phone's words");
            equal(Collections.nCopies(3, fp(PC_SEED)), run.asked(), "and no other device is asked");
        }
        try (Run run = new Run()) {
            run.pc.types = true;
            run.pc.grantSeed = other.seed;
            run.found(entry(PC_SEED, own));
            run.pair(fromLink()).ends();
            check(run.paired == null && run.why.startsWith("The answer is from another company"), "the key still says which company: " + run.why);
        }
    }

    /** Digits alone and an older PC: the other device hears nothing more and nothing counts here before the four digits match. */
    private static void typedDigits() throws Exception {
        try (Run run = new Run()) {
            run.pairing.have = Collections.singletonList(other.key);
            run.found(entry(PC_SEED, own));
            run.pair(own.digits).asks();
            equal(CodeCheck.Answer.AGAIN, run.check.type(wrong(run.pc.code, 1)), "a wrong try");
            equal(CodeCheck.Answer.AGAIN, run.check.type(wrong(run.pc.code, 2)), "a second one");
            Thread.sleep(150); // the PC would answer a wait at once: somebody accepted there already
            equal(Arrays.asList("remote1", "remote2"), run.kinds(), "it is not asked for its answer, nor told what this phone holds");
            check(run.thread.isAlive() && run.paired == null && run.shown.isEmpty(), "nothing shows and nothing is paired");
            equal(CodeCheck.Answer.SAME, run.check.type(run.pc.code), "the other device's digits");
            run.ends();
            check(run.paired != null && own.key.equals(run.paired.company.companyPub), "paired: " + run.why);
            equal(Arrays.asList("code " + run.pc.code), run.shown, "now this phone shows them too");
            check(run.seen.get(2).containsKey("about"), "and says what it holds");
        }
    }

    /** Another company's device under the same digits: its person reads other digits on their own. */
    private static void wrongDigits() throws Exception {
        try (Run run = new Run()) {
            run.found(entry(PC_SEED, other));
            run.company(other);
            run.pair(own.digits).asks();
            equal(CodeCheck.Answer.AGAIN, run.check.type(wrong(run.pc.code, 1)), "one");
            equal(CodeCheck.Answer.AGAIN, run.check.type(wrong(run.pc.code, 2)), "two");
            equal(CodeCheck.Answer.ENDED, run.check.type(wrong(run.pc.code, 3)), "three");
            run.ends();
            equal(CodeCheck.ENDED, run.why, "the reason");
            equal(Arrays.asList("remote1", "remote2", "remoteCancel"), run.kinds(), "the other device is told, once");
            equal(run.pc.mac("remote-cancel"), run.seen.get(2).get("mac"), "with the session's MAC");
            check(run.paired == null && run.shown.isEmpty(), "nothing is paired");
        }
    }

    private static void leftWhileTyping() throws Exception {
        try (Run run = new Run()) {
            run.found(entry(PC_SEED, own));
            run.pair(own.digits).asks();
            run.pairing.cancel();
            run.ends();
            equal("Cancelled.", run.why, "Back");
            equal(Arrays.asList("remote1", "remote2", "remoteCancel"), run.kinds(), "told once");
            equal(CodeCheck.Answer.ENDED, run.check.type(run.pc.code), "too late");
        }
    }

    private static void linkEndsWhileTyping() throws Exception {
        try (Run run = new Run()) {
            run.found(entry(PC_SEED, own));
            run.pair(own.digits).asks();
            RelayLink before = run.pairing.link;
            run.server.last.close();
            eventually(() -> !before.isUp(), "the link ended");
            run.check.type(run.pc.code);
            run.ends();
            check(run.paired != null, "the request goes on over a new one: " + run.why);
        }
    }

    /** A caller without a screen for the four digits. */
    private static void nobodyToCompare() throws Exception {
        try (Run run = new Run()) {
            run.found(entry(PC_SEED, own));
            run.pair(own.digits, (code, pcName, joining) -> run.shown.add(code)).ends();
            check(run.why.startsWith("Nine digits alone need a person"), "the reason: " + run.why);
            check(run.shown.isEmpty() && Arrays.asList("remote1", "remote2", "remoteCancel").equals(run.kinds()), "ended: " + run.kinds());
        }
    }

    /** The device proves one company and its answer brings another. */
    private static void otherCompanysAnswer() throws Exception {
        for (boolean typed : new boolean[] { true, false }) try (Run run = new Run()) {
            run.found(entry(PC_SEED, own));
            run.pc.grantSeed = other.seed;
            run.pair(typed ? own.digits : PairTarget.company(own.key));
            if (typed) run.asks().check.type(run.pc.code);
            run.ends();
            check(run.paired == null && run.why.startsWith("The answer is from another company"), "not added: " + run.why);
            equal("remoteCancel", run.kinds().get(run.kinds().size() - 1), "and the other device is told");
        }
    }

    /** `again` in a PC's answer: once more by itself, as a new device – new key, new code, without the old entry's goodbye. */
    private static void askedAgain() throws Exception {
        PhoneConnection.Paired gone = new PhoneConnection.Paired("wss://relay.test", Crypto.b64url(Crypto.newSeed()), "dev_old0000000000001", Collections.emptyList());
        Map<String, Object> no = Json.map("ok", true, "status", "declined", "reason", "Not this way.", "again", true);
        for (boolean always : new boolean[] { false, true }) try (Run run = new Run()) {
            run.found(entry(PC_SEED, own));
            run.pc.declined = no;
            run.once = !always;
            run.pairing.comesBack(gone, 7);
            run.pair(PairTarget.company(own.key)).ends();
            equal(Arrays.asList("remote1", "remote2", "remote3", "remote1", "remote2", "remote3"), run.kinds(), "two whole requests");
            check(run.seen.get(2).containsKey("about") && !run.seen.get(5).containsKey("about"), "the second without the goodbye");
            check(!device(run.seen.get(0)).equals(device(run.seen.get(3))) && !run.seen.get(0).get("eph").equals(run.seen.get(3).get("eph")), "with new keys");
            check(run.shown.size() == 2 && run.shown.get(1).equals("code " + run.pc.code), "its own code shows");
            if (always) equal("Not this way.", run.why, "a second time is final");
            else check(run.paired != null && device(run.seen.get(3)).equals(pub(Crypto.fromB64url(run.paired.seed))), "paired with the second key: " + run.why);
        }
        try (Run run = new Run()) {
            run.found(entry(PC_SEED, own));
            run.pc.declined = no;
            run.pair(PairTarget.company(own.key)).ends();
            check("Not this way.".equals(run.why) && run.kinds().size() == 3, "a phone that does not come back asks once");
        }
    }

    /** A device whose own box key cannot be used: a sentence for the person, and the next device of the company is asked. */
    private static void unusableBox() throws Exception {
        for (String box : new String[] { "AAAA", String.join("", Collections.nCopies(43, "A")), "not base64!", "" }) try (Run run = new Run()) {
            Map<String, Object> row = entry(PC_SEED, own);
            row.put("box", box);
            row.put("boxSig", signed(PC_SEED, "wf-relay-v1|box|" + box));
            run.found(row);
            run.pair(PairTarget.company(own.key)).ends();
            check(run.paired == null && run.error instanceof IOException, "box \"" + box + "\": " + run.error);
            check(box.length() == 43 ? run.why.equals("The other device's key cannot be used.") : run.why.startsWith("No device with this code is online."), "box \"" + box + "\": " + run.why);
        }
        try (Run run = new Run()) {
            String zeros = String.join("", Collections.nCopies(43, "A"));
            Map<String, Object> unusable = entry(OTHER_PC_SEED, own);
            unusable.put("box", zeros);
            unusable.put("boxSig", signed(OTHER_PC_SEED, "wf-relay-v1|box|" + zeros));
            run.found(unusable, entry(PC_SEED, own));
            run.pair(PairTarget.company(own.key)).ends();
            check(run.paired != null && fp(PC_SEED).equals(run.paired.answered), "the next device is asked: " + run.why);
        }
    }

    /** Every way to a known company hands its key on (the screens need a device, so their source is read). */
    private static void callers() throws Exception {
        String app = "app/src/main/java/com/teydralab/autark/android/";
        check(source(app + "CompanyOffers.java").contains("code = key + \"#\" + code;"), "Add to this phone, and the request it becomes");
        check(source(app + "pair/PairScreens.java").contains("paired.company.companyPub + \"#\" + paired.company.companyId"), "the company deleted from this phone");
        check(source(app + "pair/PairScreens.java").contains("one != null && one.code().equals(code) ? one : null"), "and only that company");
        check(source("tools/phonepc/emulator-phone.mjs").contains("'remote.qr')).myId.url"), "the test phone takes the link");
        String offers = source(app + "CompanyOffers.java"), dialog = source(app + "OfferCode.java");
        check(offers.contains("stands(CodeWords.same(joining), digits);"), "an older device's too: the person compares");
        check(offers.contains("OfferCode.show(key, ") && offers.contains("OfferCode.ended(key);"), "the code of Add to this phone shows until the request ended");
        for (String line : offers.split("\n")) check(!line.contains(".say(") || !line.contains("digits)"), "the page never gets the code");
        check(dialog.contains(".setCancelable(false)") && !dialog.contains(".say(") && !dialog.contains("Log."), "only Cancel closes it; no page and no log has the code");
        String screens = source(app + "pair/PairScreens.java"), run = source(app + "pair/PairRun.java");
        check(!screens.contains("indexOf('\\n')") && !screens.contains("\"\\n\"") && !run.contains("\\n"), "no code is looked for in a text");
        check(run.contains("running.clock = SystemClock::elapsedRealtime;") && offers.contains("PairRun.run("), "and the code's time goes on while the phone sleeps, on both ways");
        check(screens.contains("static void joining(String line, String code)") && run.contains("CodeWords.waits(pcName, joining), digits);"), "the sentence and the digits are two values");
        check(screens.contains("look.text(OpenedLink.LINE") && screens.contains("opened.held() ? View.VISIBLE : View.GONE") && screens.contains("if (!opened.held()) link.setVisibility(View.GONE);"), "an opened link is said, until its key is gone");
        check(screens.contains("opened.changed(field[0].getText().toString());") && screens.contains("go(opened.go(id));"), "and only the digits that stand there count");
        String paste = screens.substring(Math.max(0, screens.indexOf("private static void pasted("))), field = source(app + "pair/CodeField.java");
        check(paste.contains("String address = ConnectionAddress.address(text), code = ConnectionAddress.fromLink(address);") && paste.contains("opened = new OpenedLink(code);") && screens.contains("text -> pasted(text, field[0], link)"), "a link pasted into the field counts as an opened one");
        check(field.contains("if (text.length() < 2) return null;") && field.contains("String number = ConnectionAddress.number(text);") && field.contains("link.accept(text)") && field.contains("field.setFilters(all);"), "and the field hands it on whole");
        check(field.contains("if (ConnectionAddress.fits(text, into.toString(), from, to)) return null;") && field.contains("if (number != null && number.length() == 9) { field.setText(number);"), "nine pasted digits take the whole field, fewer go in when they fit");
        check(field.indexOf("setFilters(") < field.indexOf("static EditText four("), "the four digits take none");
        check(screens.split("opened\\.go\\(", -1).length == 2 && !offers.contains("OpenedLink") && !offers.contains(".opened"), "a code scanned here and an offer are no opened links");
    }

    private static String source(String path) throws IOException { return new String(Files.readAllBytes(Paths.get(System.getProperty("autark.android"), path)), StandardCharsets.UTF_8); }

    /** One pairing on its own thread. */
    private static final class Run implements AutoCloseable {
        final FakeWs server = new FakeWs(FakeWs.Mode.RELAY_ANSWERS);
        final RemotePairTest.StandIn pc = new RemotePairTest.StandIn(own.digits, "company", 0);
        final List<Map<String, Object>> seen = new CopyOnWriteArrayList<>();
        final List<String> shown = new CopyOnWriteArrayList<>();
        /** What stands beside each code: "<device> | <who joins>". */
        final List<String> beside = new CopyOnWriteArrayList<>();
        final PhoneConnection.Pairing pairing = new PhoneConnection.Pairing();
        /** The PC says no only to the first request. */
        boolean once;
        /** What the person types on the PC, from what stands here. */
        java.util.function.UnaryOperator<String> typing = (code) -> code;
        Thread thread;
        volatile CodeCheck check;
        volatile PhoneConnection.Paired paired;
        volatile String why;
        volatile Throwable error;

        Run() throws IOException {
            company(own);
            server.device = (body) -> {
                seen.add(body);
                String kind = String.valueOf(body.get("kind"));
                if ("remote1".equals(kind)) {
                    pc.grantFor = device(body);
                    if (once && kinds().contains("remote3")) pc.declined = null;
                }
                try { return pc.send(body, 0); } catch (IOException failed) { return null; }
            };
        }

        /** The company the PC is of. */
        void company(PairTargetTest.Company of) { pc.certSeed = pc.grantSeed = of.seed; }

        /** What the meeting server finds under the digits. */
        @SafeVarargs final void found(Map<String, Object>... entries) { found(Arrays.asList(entries)); }

        void found(List<Map<String, Object>> entries) {
            for (Map<String, Object> entry : entries) if (!entry.containsKey("box")) {
                String box = Crypto.b64url(server.box[1]);
                entry.put("box", box);
                entry.put("boxSig", signed(PC.equals(entry.get("pub")) ? PC_SEED : OTHER_PC_SEED, "wf-relay-v1|box|" + box));
            }
            server.foundEntries = Json.write(entries);
        }

        Run pair(String wanted) {
            return pair(wanted, new PhoneConnection.Codes() {
                @Override public void code(String code, String pcName, String joining) { shown.add("code " + code); beside.add(pcName + " | " + joining); }
                @Override public void type(String code, String pcName, String joining) { shown.add("type " + code); beside.add(pcName + " | " + joining); pc.hand = typing.apply(code); }
                @Override public void check(CodeCheck of) { check = of; }
            });
        }

        Run pair(String wanted, PhoneConnection.Codes codes) {
            thread = new Thread(() -> {
                try { paired = PhonePairing.pair(server.url(), wanted, "Pixel 8", pairing, codes); }
                catch (IOException | RuntimeException failed) { error = failed; why = failed.getMessage(); }
            }, "pair-meant-test");
            thread.setDaemon(true);
            thread.start();
            return this;
        }

        /** The question for the four digits is on the screen. */
        Run asks() throws InterruptedException {
            eventually(() -> check != null || !thread.isAlive(), "the four digits are asked for");
            check(check != null, "the four digits are asked for, not: " + why);
            return this;
        }

        void ends() throws InterruptedException {
            thread.join(8_000);
            check(!thread.isAlive(), "the pairing ends");
        }

        List<String> kinds() {
            List<String> out = new ArrayList<>();
            for (Map<String, Object> body : seen) out.add(String.valueOf(body.get("kind")));
            return out;
        }

        List<String> finds() {
            List<String> out = new ArrayList<>();
            for (String text : server.texts) if ("find".equals(Json.object(text).get("t"))) out.add(text);
            return out;
        }

        /** The fingerprints the pairing's messages went to. */
        List<String> asked() {
            List<String> out = new ArrayList<>();
            for (String text : server.texts) { Map<String, Object> frame = Json.object(text); if ("intro".equals(frame.get("t"))) out.add(Json.str(frame, "to")); }
            return out;
        }

        @Override public void close() throws IOException { server.close(); }
    }

    private static Map<String, Object> entry(byte[] seed, PairTargetTest.Company company) {
        String key = pub(seed);
        return Json.map("pub", key, "cert", Json.map("company", company.key, "device", 1, "user", 1, "key", key, "sig", signed(company.seed, Proofs.certText(company.key, 1, 1, key))));
    }

    /** Four digits that are not `code`. */
    private static String wrong(String code, int by) { return String.format(java.util.Locale.ROOT, "%04d", (Integer.parseInt(code) + by) % 10_000); }

    @SuppressWarnings("unchecked")
    private static String device(Map<String, Object> remote1) { return Json.str((Map<String, Object>) remote1.get("device"), "pub"); }

    private static void eventually(BooleanSupplier condition, String what) throws InterruptedException {
        long end = System.nanoTime() + 5_000_000_000L;
        while (!condition.getAsBoolean() && System.nanoTime() < end) Thread.sleep(5);
        check(condition.getAsBoolean(), what);
    }

    private static String fp(byte[] seed) { return Crypto.fingerprint(Crypto.ed25519Public(seed)); }
    private static String pub(byte[] seed) { return Crypto.b64url(Crypto.ed25519Public(seed)); }
    private static String signed(byte[] seed, String text) { return Crypto.b64url(Crypto.sign(seed, Crypto.utf8(text))); }
    private static byte[] fill(int value) { byte[] out = new byte[32]; Arrays.fill(out, (byte) value); return out; }
    private static void check(boolean value, String what) { assertions++; if (!value) throw new AssertionError(what); }
    private static void equal(Object expected, Object actual, String what) { check(expected.equals(actual), what + " – expected " + expected + ", got " + actual); }
}
