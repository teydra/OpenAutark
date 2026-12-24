// How a device shows that it was let in by a person's devices (My ID), with the same answers as the desktop's
// apps/desktop/src/shared/person/proof.ts (vectors: Tests/CoreTests/PersonVectors.swift): R and the signatures from R down to its own key.
// The meeting server checks it before the device may answer for the number, and a new device checks what the ones that answer show it. It
// proves that the device was in once, never that it still is: only the list says that. Keys and signatures are judged as in the list; only a
// join value may be shorter than the list takes. The server takes all that this check takes, but it does not look for the small part of a
// point (PersonPoint), so its yes says less than this one.
// Owns: the proof, its check, the long form and the nine digits of R. Never: who is in, the server's commands.
import Foundation

struct PersonProof: Equatable {
    /// Devices in a row the server takes.
    static let maxLinks = 32

    /// `join` is nil in the first link only.
    struct Link: Equatable {
        let pub: PersonKey
        let sig: PersonSignature
        let join: String?
    }

    let root: PersonKey
    let links: [Link]

    /// The proof for `key` out of a list; nil: it was never in, or its chain is too long.
    init?(of key: PersonKey, in list: PersonList) {
        guard let chain = list.chain(to: key), chain.count <= PersonProof.maxLinks else { return nil }
        root = chain.open.root
        links = [Link(pub: chain.open.key, sig: chain.open.yes, join: nil)] + chain.adds.map { Link(pub: $0.key, sig: $0.yes, join: $0.join) }
    }

    /// The proof in `value` (out of Json) for the device `key`, checked signature by signature; else nil.
    init?(_ value: Any?, for key: PersonKey) {
        guard let given = value as? JSONObject, let steps = given["links"] as? [Any], (1...PersonProof.maxLinks).contains(steps.count),
              let root = PersonKey(given["root"]), let last = steps.last as? JSONObject, PersonKey(last["pub"]) == key else { return nil } // cheap, before any signature
        var links = [Link]()
        var by = root
        for step in steps {
            guard let step = step as? JSONObject, let pub = PersonKey(step["pub"]), let sig = PersonSignature(step["sig"]) else { return nil }
            if links.isEmpty {
                guard by.signed(PersonEntry.openText(root, pub), sig) else { return nil }
                links.append(Link(pub: pub, sig: sig, join: nil))
            } else {
                guard let join = PersonText.word(step["join"], 1...64), by.signed(PersonEntry.addText(root, by: by, key: pub, join: join), sig) else { return nil }
                links.append(Link(pub: pub, sig: sig, join: join))
            }
            by = pub
        }
        self.root = root
        self.links = links
    }

    /// As it goes to the server.
    var json: JSONObject {
        let steps = links.map { link -> JSONObject in
            var step: JSONObject = ["pub": link.pub.text, "sig": link.sig.text]
            if let join = link.join { step["join"] = join }
            return step
        }
        return ["root": root.text, "links": steps]
    }
}

/// The two ways to name a person: a long form that says exactly which R it is, and nine digits to type.
enum PersonNumber {
    /// Added to the check digit, so that a person's number never equals an older kind of ID.
    private static let shift = 5

    private static func checkDigit(_ eight: String) -> Int { (Crypto.luhn(eight) + shift) % 10 }

    /// The long form of a person: the fingerprint of R, which the server keeps with the number.
    static func long(_ root: PersonKey) -> String { Crypto.fingerprint(root.bytes) }

    /// The nine digits of a long form, so whoever got one can check that it fits the digits that were typed.
    static func digits(_ long: String) -> String {
        let eight = String(Crypto.codeOf("wf-person-id-v2|" + long).prefix(8))
        return eight + String(checkDigit(eight))
    }

    /// Nine digits with the check digit of a person's number, so a typo or an older kind of ID shows before anything is asked.
    static func isNumber(_ digits: String) -> Bool {
        let bytes = Bytes(digits.utf8)
        guard bytes.count == 9, bytes.allSatisfy({ (48...57).contains($0) }) else { return false }
        return checkDigit(Crypto.string(Bytes(bytes[0..<8]))) == Int(bytes[8]) - 48
    }
}
