// The person's name and picture as another device of their My ID says them, beside its companies (28.12.2026; the desktop's
// runtime/person/companies): {name, at, digest?}. `at` is when the person last changed them, wherever that was: the newest holds, and a device
// that takes them over keeps this time, so that they never go in circles.
// Owns: which of these are in form. Never: whether they are taken over (FirstUser), the picture itself (TheirCompanies asks for it).
package com.teydralab.autark.android.person;

import java.util.Map;

public final class Profile {
    static final int MAX_NAME = 120;
    private static final double MAX_AT = 1L << 53;

    public final String name;
    public final long at;
    /** Of the picture's data URL; null: the person has no picture. */
    public final String digest;

    private Profile(String name, long at, String digest) { this.name = name; this.at = at; this.digest = digest; }

    /** Null: a device with an older Autark, or not in form. Then nothing is taken over and nothing is taken away. */
    static Profile of(Object value) {
        if (!(value instanceof Map)) return null;
        Map<?, ?> said = (Map<?, ?>) value;
        Object name = said.get("name"), at = said.get("at"), digest = said.get("digest");
        if (!(name instanceof String) || !(at instanceof Number) || digest != null && !LoadBook.is(digest, "[a-f0-9]{64}")) return null;
        String text = (String) name;
        double when = ((Number) at).doubleValue();
        boolean fits = !text.isEmpty() && text.length() <= MAX_NAME && text.equals(text.trim()) && text.chars().noneMatch(one -> one < 0x20)
            && when > 0 && when <= MAX_AT && when == Math.rint(when);
        return fits ? new Profile(text, (long) when, (String) digest) : null;
    }
}
