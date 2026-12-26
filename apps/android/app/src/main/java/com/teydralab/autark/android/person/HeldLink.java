// Owns: what tells one saved company of this phone from every other (24.12.2026): its row and port in the saved list, this phone's device id
// in it, and the fingerprints of this phone's key in it and of the company's key, all together.
// Never: a key itself, a name, or what is said about it in a log.
package com.teydralab.autark.android.person;

import com.teydralab.autark.android.relay.Crypto;
import java.util.Objects;

public final class HeldLink {
    /** Its id in the saved list. */
    public final String row;
    public final int port;
    /** "" in one from before devices had ids. */
    final String device;
    final String own;
    /** Null: the company is not known yet. */
    final String company;

    HeldLink(String row, int port, String device, String own, String company) {
        this.row = row;
        this.port = port;
        this.device = device;
        this.own = own;
        this.company = company;
    }

    /** Null: its key does not read, or its certificate is for another one. */
    static HeldLink of(HeldLinks.Saved saved) {
        if (saved.row.isEmpty() || saved.port <= 0 || saved.device == null || !Keys.isKey(saved.key)) return null;
        if (saved.company != null && (!Keys.isKey(saved.company) || !saved.key.equals(saved.certified))) return null;
        return new HeldLink(saved.row, saved.port, saved.device, print(saved.key), saved.company == null ? null : print(saved.company));
    }

    static String print(String key) { return Crypto.fingerprint(Crypto.fromB64url(key)); }

    /** Whether `now` is this same one. Its company may have become known meanwhile, but it is never another one. */
    boolean isStill(HeldLink now) {
        return row.equals(now.row) && port == now.port && device.equals(now.device) && own.equals(now.own)
            && (company == null || now.company == null || company.equals(now.company));
    }

    /** No two are ever kept with one of these in common. One pairing brings several companies with one key of this phone, so the key alone is no such thing. */
    boolean meets(HeldLink other) {
        return row.equals(other.row) || port == other.port || own.equals(other.own) && Objects.equals(company, other.company);
    }

    @Override public boolean equals(Object value) {
        if (!(value instanceof HeldLink)) return false;
        HeldLink other = (HeldLink) value;
        return row.equals(other.row) && port == other.port && device.equals(other.device) && own.equals(other.own) && Objects.equals(company, other.company);
    }

    @Override public int hashCode() { return row.hashCode(); }
    @Override public String toString() { return "a saved company"; }
}
