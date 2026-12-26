// Owns: somebody who uses this phone (24.12.2026). Two may have the same name; only the id tells them apart, and it was made here.
// Never: a key, a number of My ID, a user of a company, or the picture itself.
package com.teydralab.autark.android.person;

import java.util.Objects;

public final class LocalUser {
    public final String id;
    public final String name;
    /** What their picture is kept under on this phone; null: none. */
    public final String picture;

    LocalUser(String id, String name, String picture) {
        this.id = id;
        this.name = name;
        this.picture = picture;
    }

    @Override public boolean equals(Object value) {
        if (!(value instanceof LocalUser)) return false;
        LocalUser other = (LocalUser) value;
        return id.equals(other.id) && name.equals(other.name) && Objects.equals(picture, other.picture);
    }

    @Override public int hashCode() { return id.hashCode(); }
    @Override public String toString() { return "a user of this phone"; }
}
