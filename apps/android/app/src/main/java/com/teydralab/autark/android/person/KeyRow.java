// Owns: a key as the record keeps it: the public half, the sealed private one, and what it is for.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.util.LinkedHashMap;
import java.util.Map;

final class KeyRow {
    final String key;
    /** The private half (Own); it is never written open. */
    final byte[] sealed;
    /** The way it was sealed (Seal.id). */
    final String seal;
    /** `now`: the person it is in. `next`: together with `by` and `join`, once it was shown to `by`; then it is for this one join only. */
    final String root;
    final String by;
    final String join;

    KeyRow(String key, byte[] sealed, String seal, String root, String by, String join) {
        this.key = key;
        this.sealed = sealed;
        this.seal = seal;
        this.root = root;
        this.by = by;
        this.join = join;
    }

    KeyRow in(String person) { return new KeyRow(key, sealed, seal, person, null, null); }
    KeyRow onTheWay(String person, String through, String value) { return new KeyRow(key, sealed, seal, person, through, value); }

    Map<String, Object> map() {
        Map<String, Object> to = new LinkedHashMap<>();
        to.put("key", key);
        to.put("sealed", Crypto.b64url(sealed));
        to.put("seal", seal);
        if (root != null) to.put("root", root);
        if (by != null) to.put("by", by);
        if (join != null) to.put("join", join);
        return to;
    }

    /** The row in this JSON value; null: it is none. */
    static KeyRow of(Object value) {
        if (!(value instanceof Map)) return null;
        Map<?, ?> from = (Map<?, ?>) value;
        Object root = from.get("root");
        Object by = from.get("by");
        Object join = from.get("join");
        if (!Keys.isKey(from.get("key")) || !(from.get("sealed") instanceof String) || !(from.get("seal") instanceof String)) return null;
        if (root != null && !Keys.isKey(root) || by != null && !Keys.isKey(by) || join != null && !Entry.isJoin(join)) return null;
        byte[] sealed = Crypto.fromB64url((String) from.get("sealed"));
        return sealed.length == 0 ? null : new KeyRow((String) from.get("key"), sealed, (String) from.get("seal"), (String) root, (String) by, (String) join);
    }
}
