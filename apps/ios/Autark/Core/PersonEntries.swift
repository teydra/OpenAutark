// The four entries of a person's device list (My ID), what each one signs, and the check that lets one in, with the same answers
// as the desktop's apps/desktop/src/shared/person/entries.ts (vectors: Tests/CoreTests/PersonVectors.swift):
// - open:   the person R has a first device. R signs it once; its private half is gone after that;
// - add:    the device `by` lets the device `key` in. Both sign, over the person, both keys and the value of this one join, so a yes
//           from another join, another person or another device fits nowhere else;
// - remove: the device `by` says who is out and, of the devices those let in, who stays;
// - leave:  a device says that it goes itself.
// An entry holds these fields and no other. A date above all has no place in it: whoever writes the entry would choose it.
// Owns: these shapes, their signed texts and their check. Never: who is in (PersonList), signing, storage.
import Foundation

enum PersonEntry: Equatable {
    /// `yes` is signed by R, `sig` by the first device.
    struct Open: Equatable {
        let root, key: PersonKey
        let yes, sig: PersonSignature
    }

    /// `yes` is signed by the device that lets in, `sig` by the one that comes in.
    struct Add: Equatable {
        let root, by, key: PersonKey
        let join: String
        let yes, sig: PersonSignature
    }

    /// `out` and `stay` are sorted, each key once, no key in both.
    struct Remove: Equatable {
        let root, by: PersonKey
        let out, stay: [PersonKey]
        let sig: PersonSignature
    }

    struct Leave: Equatable {
        let root, by: PersonKey
        let sig: PersonSignature
    }

    case open(Open)
    case add(Add)
    case remove(Remove)
    case leave(Leave)

    /// `add` entries a list may have; the one that reaches it finishes this My ID (PersonList).
    static let maxAdds = 200
    /// Every device a list can name.
    static let maxDevices = maxAdds + 1

    // MARK: what is signed

    /// What R signs for the first device.
    static func openText(_ root: PersonKey, _ first: PersonKey) -> String { "wf-person-open-v1|\(root.text)|\(first.text)" }
    /// What the first device signs.
    static func firstText(_ root: PersonKey, _ first: PersonKey) -> String { "wf-person-first-v1|\(root.text)|\(first.text)" }
    /// What a device signs to let the next one in.
    static func addText(_ root: PersonKey, by: PersonKey, key: PersonKey, join: String) -> String { "wf-person-add-v1|\(root.text)|\(by.text)|\(key.text)|\(join)" }
    /// What the device that comes in signs.
    static func joinText(_ root: PersonKey, by: PersonKey, key: PersonKey, join: String) -> String { "wf-person-join-v1|\(root.text)|\(by.text)|\(key.text)|\(join)" }
    static func removeText(_ root: PersonKey, by: PersonKey, out: [PersonKey], stay: [PersonKey]) -> String {
        "wf-person-remove-v1|\(root.text)|\(by.text)|\(names(out))|\(names(stay))"
    }
    static func leaveText(_ root: PersonKey, by: PersonKey) -> String { "wf-person-leave-v1|\(root.text)|\(by.text)" }

    private static func names(_ keys: [PersonKey]) -> String { keys.map(\.text).joined(separator: ",") }

    /// What makes an entry this entry: its content, not its signature. A signer can make any number of signatures for one text, and
    /// they are all the same word.
    var id: String {
        switch self {
        case .open(let e): return PersonEntry.openText(e.root, e.key)
        case .add(let e): return PersonEntry.addText(e.root, by: e.by, key: e.key, join: e.join)
        case .remove(let e): return PersonEntry.removeText(e.root, by: e.by, out: e.out, stay: e.stay)
        case .leave(let e): return PersonEntry.leaveText(e.root, by: e.by)
        }
    }

    var root: PersonKey {
        switch self {
        case .open(let e): return e.root
        case .add(let e): return e.root
        case .remove(let e): return e.root
        case .leave(let e): return e.root
        }
    }

    /// The device that says it; nil for `open`, which R says.
    var by: PersonKey? {
        switch self {
        case .open: return nil
        case .add(let e): return e.by
        case .remove(let e): return e.by
        case .leave(let e): return e.by
        }
    }

    // MARK: reading one

    /// The value of a join: 16 random bytes at least (22 letters), or it could come twice. The server takes shorter ones too.
    static func join(_ value: Any?) -> String? { PersonText.word(value, 22...64) }

    /// The names of the four kinds, each with the number of its fields. An entry has them all and no other.
    static let kinds = ["open": 5, "add": 7, "remove": 6, "leave": 4]

    /// The entry in `value` (out of Json) by its shape alone; its signatures are not checked yet.
    init?(shape value: Any?) {
        guard let e = value as? JSONObject, let kind = e["t"] as? String, e.count == PersonEntry.kinds[kind],
              let root = PersonKey(e["root"]), let sig = PersonSignature(e["sig"]) else { return nil }
        if kind == "open" {
            guard let key = PersonKey(e["key"]), key != root, let yes = PersonSignature(e["yes"]) else { return nil }
            self = .open(Open(root: root, key: key, yes: yes, sig: sig))
            return
        }
        guard let by = PersonKey(e["by"]), by != root else { return nil } // R is no device
        switch kind {
        case "add":
            guard let key = PersonKey(e["key"]), key != root, key != by, let join = PersonEntry.join(e["join"]), let yes = PersonSignature(e["yes"]) else { return nil }
            self = .add(Add(root: root, by: by, key: key, join: join, yes: yes, sig: sig))
        case "remove":
            guard let out = PersonEntry.keys(e["out"]), let stay = PersonEntry.keys(e["stay"]), !out.isEmpty, out.count + stay.count <= PersonEntry.maxDevices else { return nil }
            let named = Set(out + stay)
            guard named.count == out.count + stay.count, !named.contains(by) else { return nil } // to go oneself is `leave`
            self = .remove(Remove(root: root, by: by, out: out, stay: stay, sig: sig))
        case "leave":
            self = .leave(Leave(root: root, by: by, sig: sig))
        default:
            return nil
        }
    }

    /// Sorted by character code, each key once: one removal has one text.
    private static func keys(_ value: Any?) -> [PersonKey]? {
        guard let list = value as? [Any], list.count <= maxDevices else { return nil }
        var keys = [PersonKey]()
        for item in list {
            guard let key = PersonKey(item) else { return nil }
            if let last = keys.last, last >= key { return nil }
            keys.append(key)
        }
        return keys
    }

    /// Whether everybody who has to sign this entry did. Where two sign, `yes` is looked at first, on every device alike.
    func signaturesOk(_ library: PersonKey.Library = PersonKey.library) -> Bool {
        switch self {
        case .open(let e):
            return e.root.signed(id, e.yes, library: library) && e.key.signed(PersonEntry.firstText(e.root, e.key), e.sig, library: library)
        case .add(let e):
            return e.by.signed(id, e.yes, library: library) && e.key.signed(PersonEntry.joinText(e.root, by: e.by, key: e.key, join: e.join), e.sig, library: library)
        case .remove(let e): return e.by.signed(id, e.sig, library: library)
        case .leave(let e): return e.by.signed(id, e.sig, library: library)
        }
    }

    /// The entry when it is well-formed and signed by all who must; else nil. Whether its signer was ever in is PersonList's.
    init?(_ value: Any?) {
        guard let entry = PersonEntry(shape: value), entry.signaturesOk() else { return nil }
        self = entry
    }

    /// As it goes to another device.
    var json: JSONObject {
        switch self {
        case .open(let e): return ["t": "open", "root": e.root.text, "key": e.key.text, "yes": e.yes.text, "sig": e.sig.text]
        case .add(let e): return ["t": "add", "root": e.root.text, "by": e.by.text, "key": e.key.text, "join": e.join, "yes": e.yes.text, "sig": e.sig.text]
        case .remove(let e): return ["t": "remove", "root": e.root.text, "by": e.by.text, "out": e.out.map(\.text), "stay": e.stay.map(\.text), "sig": e.sig.text]
        case .leave(let e): return ["t": "leave", "root": e.root.text, "by": e.by.text, "sig": e.sig.text]
        }
    }
}
