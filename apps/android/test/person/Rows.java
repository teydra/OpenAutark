package com.teydralab.autark.android.person;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** Test helper: the saved companies of a phone in plain values, each made from a few names. Every key is a made-up one (People). */
public final class Rows {
    private Rows() {}

    /** The users of a phone whose folder is this disk. */
    public static LocalUsers users(Disk disk) { return new LocalUsers(disk); }

    /** Row `n` of the saved list: this phone's key in it, its company (null: not known yet) and its PCs. */
    static HeldLinks.Saved row(int n, String phone, String company, String... pcs) {
        HeldLinks.Saved row = new HeldLinks.Saved("c" + n, 47919 + n, device(n, phone), People.pub(phone), prints(pcs));
        return company == null ? row : row.in(People.pub(company), People.pub(phone));
    }

    static String device(int n, String phone) { return "dev_" + phone + "_" + n; }

    static List<String> prints(String... names) {
        List<String> prints = new ArrayList<>();
        for (String name : names) prints.add(HeldLink.print(People.pub(name)));
        return prints;
    }

    static HeldLinks held(HeldLinks.Saved... rows) { return new HeldLinks(Arrays.asList(rows)); }

    static List<String> ids(List<HeldLink> links) {
        List<String> ids = new ArrayList<>();
        for (HeldLink link : links) ids.add(link.row);
        return ids;
    }

    /** What the refusal is; null when it is none. */
    static UsersError.Why why(Runnable step) {
        try { step.run(); return null; } catch (UsersError refused) { return refused.why; }
    }
}
