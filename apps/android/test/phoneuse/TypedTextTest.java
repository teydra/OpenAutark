// Owns: host checks that phone use's type treats an app-reported placeholder as an empty field (WhatsApp's
// "Message" and "\u200bAsk Meta AI or Search", 10.11.2026) and keeps real text. Never: a device test.
package com.teydralab.autark.android.phoneuse;

public final class TypedTextTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) {
        check(TypedText.placeholder("Message", "Message"), "WhatsApp entry: text equals its hint");
        check(TypedText.placeholder("\u200bAsk Meta AI or Search", "Ask Meta AI or Search"), "WhatsApp search: zero-width in front");
        check(TypedText.placeholder("\u200b", null), "only a zero-width character");
        check(TypedText.placeholder("  ", null), "only spaces");
        check(TypedText.placeholder(null, null), "no text");
        check(!TypedText.placeholder("Hallo", "Message"), "real words stay");
        check(!TypedText.placeholder("Message", null), "without a hint the words are not judged here");
        check(!TypedText.placeholder("MessageHallo", "Message"), "placeholder plus words is real text");
        check(!TypedText.placeholder("Message", ""), "an empty hint matches nothing");
        check(TypedText.same("\u200bAsk Meta AI or Search", "Ask Meta AI or Search "), "same visible words");
        check(!TypedText.same("Message", "Hallo"), "different words");
        check(TypedText.plain("a\u200b\u200c\u200d\u2060\ufeffb").equals("ab"), "all zero-width kinds left out");
        check(TypedText.placeholder("\ufffc", "Name"), "only the character that stands for a picture: empty");
        check("M\u00fcller".equals(TypedText.written("\ufffcM\u00fcller")), "that character is never written");
        // Chat sweep 16.11.2026: a type step tells the PC what the field reads, so extra words show at once.
        check("MessageHallo".equals(TypedText.readback("MessageHallo", false, false)), "the field's whole text goes back");
        check(TypedText.readback("secret", true, false) == null, "a password field's text never goes back");
        check("".equals(TypedText.readback("Message", false, true)), "a field showing its hint reads empty");
        check("".equals(TypedText.readback(null, false, false)), "no text reads empty");
        check(TypedText.readback("x".repeat(500), false, false).length() == TypedText.READBACK_MAX, "cut to READBACK_MAX");
        // 31.12.2026: a keyboard writes where the focus is, which can be the same app's field on the person's screen.
        check(TypedText.holds("Hello", "Message", "Hello", false, false), "the same words");
        check(!TypedText.holds("Hello", "Message", "See you", false, false), "another field's words");
        check(!TypedText.holds("Hello", "Message", "", false, false), "words here, an empty field there");
        check(!TypedText.holds("Message", "Message", "Hello", false, false), "an empty field here, words there");
        check(TypedText.holds("Message", "Message", "", false, false), "empty: the hint shows");
        check(TypedText.holds("Message", "Message", "Message", false, false), "words that read like the hint");
        check(TypedText.holds("one two", null, "one\ntwo", false, false), "a field of one line shows a break as a space");
        check(TypedText.holds("\u2022\u2022\u2022", null, "abc", false, true), "a password: as many dots as characters");
        check(!TypedText.holds("\u2022\u2022", null, "abc", false, true), "another password's length");
        check(TypedText.holds("Password", "Password", "", false, true), "an empty password field shows its hint");
        check(TypedText.holds("a long text", null, "long", true, false), "a part of a long text");
        check(!TypedText.holds("a long text", null, "short", true, false), "a part of another long text");
        System.out.println("TypedTextTest: " + assertions + " assertions passed");
    }
}
