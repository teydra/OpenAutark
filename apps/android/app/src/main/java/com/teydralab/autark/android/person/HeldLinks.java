// Owns: all companies saved on this phone at one moment (24.12.2026), handed over in plain values: which of them can be told apart, which row
// a new pairing would take, by the rule the saved list itself has for it (Companies.add), and which row was removed since.
// Never: reads the saved list, takes a secret, keeps a key, or lets a row that cannot be told apart pass as one that can.
package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public final class HeldLinks {
    /** One row of the saved list, as it is now. Every row belongs here, also one that does not read. */
    public static final class Saved {
        final String row;
        final int port;
        final String device;
        final String key;
        final Set<String> pcs;
        String company;
        String certified;

        /** `key`: this phone's public key in it, null when it does not read. `pcs`: the fingerprints of its PCs. */
        public Saved(String row, int port, String device, String key, Collection<String> pcs) {
            this.row = row == null ? "" : row;
            this.port = port;
            this.device = device;
            this.key = key;
            this.pcs = new HashSet<>(pcs);
        }

        /** Its company is known: the company's public key, and the key its certificate was made for. */
        public Saved in(String company, String certified) {
            this.company = company;
            this.certified = certified;
            return this;
        }

        /** Neither says which of the two it is. */
        private boolean isLike(Saved other) {
            if (row.equals(other.row) || port == other.port) return true;
            return key != null && key.equals(other.key) && (company == null || other.company == null || company.equals(other.company));
        }

        @Override public String toString() { return "a row of the saved companies"; }
    }

    /** Those that read and are like no other, in the order they are saved. */
    public final List<HeldLink> links;
    /** The ids of all others. They can be nobody's. */
    public final Set<String> unclear;
    private final List<Saved> rows;

    public HeldLinks(List<Saved> all) {
        rows = new ArrayList<>(all);
        List<HeldLink> clear = new ArrayList<>();
        Set<String> others = new LinkedHashSet<>();
        for (Saved one : all) {
            HeldLink link = HeldLink.of(one);
            for (Saved other : all) if (other != one && one.isLike(other)) link = null;
            if (link == null) others.add(one.row); else clear.add(link);
        }
        links = Collections.unmodifiableList(clear);
        unclear = Collections.unmodifiableSet(others);
    }

    /**
     * The row whose place a new pairing would take; null: it comes beside them. It is the last that shares a PC with it, and only where none
     * does, the last of its company. A row that cannot be told apart counts like any other, as the saved list does not know that it is one.
     */
    String place(String company, Collection<String> fingerprints) {
        String ofPc = null, ofCompany = null;
        for (Saved one : rows) {
            if (!Collections.disjoint(one.pcs, fingerprints)) ofPc = one.row;
            else if (company != null && company.equals(one.company)) ofCompany = one.row;
        }
        return ofPc != null ? ofPc : ofCompany;
    }

    /** Null: it is not here, or cannot be told from another. */
    HeldLink link(String row) {
        for (HeldLink link : links) if (link.row.equals(row)) return link;
        return null;
    }

    boolean hasRow(String row) {
        for (Saved one : rows) if (one.row.equals(row)) return true;
        return false;
    }

    /** Whether `row` was here and is the only one that is gone in `after`: it was removed. A saved list that does not open never had it, or lost them all. */
    boolean lostOnly(String row, HeldLinks after) {
        for (Saved one : rows) if (after.hasRow(one.row) == one.row.equals(row)) return false;
        return hasRow(row);
    }

    @Override public String toString() { return "the companies saved on this phone"; }
}
