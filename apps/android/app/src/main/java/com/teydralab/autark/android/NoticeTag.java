// Owns: the tag under which Android keeps a message notice: the company it came from and the chat's or to-do's own tag
// (PhoneRoutes.tag). Every company on this phone brings notices at any time (30.12.2026), and their chat numbers start at 1 in
// each: without the company one chat's notice would replace another company's, and a reply would go there. A notice from an app
// before that has no company in its tag; it counts as the one's on screen.
// Pure Java. Never: shows or removes a notice (AppNotices).
package com.teydralab.autark.android;

final class NoticeTag {
    private static final char BETWEEN = '\u001e';

    private NoticeTag() {}

    /** The tag Android gets; `company` null: the bare tag. */
    static String of(String company, String tag) { return company == null ? tag : company + BETWEEN + tag; }

    /** The company of a shown tag, or null. */
    static String company(String shown) {
        int at = shown == null ? -1 : shown.indexOf(BETWEEN);
        return at < 0 ? null : shown.substring(0, at);
    }

    /** The chat's or to-do's own tag. */
    static String own(String shown) { return shown == null ? null : shown.substring(shown.indexOf(BETWEEN) + 1); }

    /** Whether this notice goes when `company` is opened or forgotten: its own ones, and those that name nobody. */
    static boolean goesWith(String shown, String company) {
        String of = company(shown);
        return of == null || of.equals(company);
    }
}
