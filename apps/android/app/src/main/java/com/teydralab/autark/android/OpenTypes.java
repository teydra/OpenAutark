// Owns: the types a saved file is offered to other apps under, best first (PhoneDownloads.open): what the PC said, what its
// name says, and plain text for any text – so an app without a filter for text/markdown still opens it. Pure Java, for
// the host tests. Never: a wildcard (it would offer the file to apps that cannot read it).
package com.teydralab.autark.android;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class OpenTypes {
    private static final String UNKNOWN = "application/octet-stream";

    private OpenTypes() { }

    /** `said`: the stored type, `named`: the type of the name's ending (either may be null); never empty. */
    static List<String> of(String said, String named) {
        List<String> types = new ArrayList<>();
        for (String one : new String[] { said, named }) {
            // Android matches a filter by the bare lower-case type
            String type = one == null ? "" : one.replaceAll(";.*", "").trim().toLowerCase(Locale.ROOT);
            if (type.matches("[^/*\\s]+/[^/*\\s]+") && !type.equals(UNKNOWN) && !types.contains(type)) types.add(type);
        }
        boolean text = false;
        for (String type : types) text |= type.startsWith("text/");
        if (text && !types.contains("text/plain")) types.add("text/plain");
        if (types.isEmpty()) types.add(UNKNOWN);
        return types;
    }
}
