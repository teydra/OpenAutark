// Owns: what the native pad has just asked the page to submit. One press of the exact key, once, for this entry only.
// Never: a number or a press from the page. A different call cannot use a touch of the pad or a touch elsewhere.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.find.Qr;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class OwnInput {
    private String action, value, group;
    private boolean instead;

    public void clear() { action = value = group = null; }

    /** The phone's controls call this, never the page. */
    public void pressed(String action, String value, String group, boolean instead) {
        this.action = action;
        this.value = value;
        this.group = group;
        this.instead = instead;
    }

    private static final Pattern LINK = Pattern.compile(Pattern.quote(Qr.START) + "[\\w-]{91}\\.id(?![\\w-])");
    private static final Pattern NUMBER = Pattern.compile("\\d{3}[\\s-]?\\d{3}[\\s-]?\\d{3}");

    /** What a pasted text brings: the link of a My ID, the nine digits, or null. */
    public static String pasted(CharSequence text) {
        if (text == null || text.length() > 4000) return null;
        Matcher link = LINK.matcher(text);
        if (link.find()) return link.group();
        String typed = text.toString().trim();
        return NUMBER.matcher(typed).matches() ? typed.replaceAll("\\D", "") : null;
    }

    public boolean takes(String name, Map<String, Object> params) {
        String was = action, digits = value, entry = group;
        clear();
        switch (name) {
            case "enter":
                return name.equals(was) && entry != null && entry.equals(params.get("group")) && Objects.equals(digits, params.get("digits"));
            case "connect":
                if (!Objects.equals(digits, params.get(params.containsKey("url") ? "url" : "number"))) return false;
                // fall through
            case "scan":
                return name.equals(was) && instead == Boolean.TRUE.equals(params.get("instead"));
            case "again":
                return name.equals(was);
            default:
                return was == null; // a touch in the pad was not a touch of a page button
        }
    }
}
