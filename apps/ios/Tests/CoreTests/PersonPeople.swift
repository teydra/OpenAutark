// Owns: the people in the tests of a person's device list (My ID): fixed keys made from a name, the four entries signed by them, and
// whole lists in a few letters, as the desktop's test/unit/person/people.ts. Never: a test, anybody's real key.
import Foundation
@testable import AutarkCore

/// The test key of a name: the same one every time.
struct Named {
    let name: String
    let seed: Bytes
    let key: PersonKey

    var text: String { key.text }
    func sign(_ text: String) -> PersonSignature { PersonSignature(Crypto.b64url(Crypto.sign(seed: seed, message: Crypto.utf8(text))))! }
}

private var made = [String: Named]()
private var nameOfKey = [PersonKey: String]()
/// Each entry once: Apple's library signs one text differently each time.
private var signed = [String: PersonEntry]()

func person(_ name: String) -> Named {
    if let have = made[name] { return have }
    let seed = Crypto.sha256(Crypto.utf8("autark person test key \(name)"))
    let one = Named(name: name, seed: seed, key: PersonKey(Crypto.b64url(Crypto.ed25519Public(seed: seed)))!)
    made[name] = one
    nameOfKey[one.key] = name
    return one
}

/// A new value for each name, as every join has its own.
func joinOf(_ name: String) -> String { Crypto.b64url(Bytes(Crypto.sha256(Crypto.utf8("join \(name)")).prefix(16))) }

// MARK: entries as they come from another device, signed by whom they name, whether the rule takes them or not

func openLine(_ root: Named, _ first: Named) -> JSONObject {
    ["t": "open", "root": root.text, "key": first.text, "yes": root.sign(PersonEntry.openText(root.key, first.key)).text,
     "sig": first.sign(PersonEntry.firstText(root.key, first.key)).text]
}

func addLine(_ root: Named, _ by: Named, _ next: Named, join given: String? = nil) -> JSONObject {
    let join = given ?? joinOf("\(by.name) \(next.name)")
    return ["t": "add", "root": root.text, "by": by.text, "key": next.text, "join": join,
            "yes": by.sign(PersonEntry.addText(root.key, by: by.key, key: next.key, join: join)).text,
            "sig": next.sign(PersonEntry.joinText(root.key, by: by.key, key: next.key, join: join)).text]
}

/// `out` and `stay` as they are given: not sorted, not checked.
func removeLine(_ root: Named, _ by: Named, _ out: [PersonKey], _ stay: [PersonKey] = []) -> JSONObject {
    ["t": "remove", "root": root.text, "by": by.text, "out": out.map(\.text), "stay": stay.map(\.text),
     "sig": by.sign(PersonEntry.removeText(root.key, by: by.key, out: out, stay: stay)).text]
}

func leaveLine(_ root: Named, _ by: Named) -> JSONObject {
    ["t": "leave", "root": root.text, "by": by.text, "sig": by.sign(PersonEntry.leaveText(root.key, by: by.key)).text]
}

// MARK: entries that hold, each read and checked as a device does

private func entry(_ id: String, _ line: () -> JSONObject) -> PersonEntry {
    if let have = signed[id] { return have }
    let one = PersonEntry(line())!
    signed[id] = one
    return one
}

func opens(_ root: Named, _ first: Named) -> PersonEntry { entry(PersonEntry.openText(root.key, first.key)) { openLine(root, first) } }
func lets(_ root: Named, _ by: Named, _ next: Named, join given: String? = nil) -> PersonEntry {
    let join = given ?? joinOf("\(by.name) \(next.name)")
    return entry(PersonEntry.addText(root.key, by: by.key, key: next.key, join: join)) { addLine(root, by, next, join: join) }
}
func removes(_ root: Named, _ by: Named, _ out: [PersonKey], _ stay: [PersonKey] = []) -> PersonEntry {
    let (gone, kept) = (out.sorted(), stay.sorted())
    return entry(PersonEntry.removeText(root.key, by: by.key, out: gone, stay: kept)) { removeLine(root, by, gone, kept) }
}
func leaves(_ root: Named, _ by: Named) -> PersonEntry { entry(PersonEntry.leaveText(root.key, by: by.key)) { leaveLine(root, by) } }

/// One person's entries in a few letters, devices named by letters: "R:A" (A is the first), "A+B" (A lets B in), "A-B" (A removes B),
/// "A-BC/DE" (A removes B and C while D and E stay), "A!" (A leaves).
func said(_ text: String, _ root: Named = person("R")) -> [PersonEntry] {
    text.split(separator: " ").map { word in
        let letters = word.map(String.init)
        if letters[0] == "R" { return opens(root, person(letters[2])) }
        let by = person(letters[0])
        switch letters[1] {
        case "!": return leaves(root, by)
        case "+": return lets(root, by, person(letters[2]))
        default:
            let sides = letters.dropFirst(2).split(separator: "/", omittingEmptySubsequences: false).map { $0.map { person($0).key } }
            return removes(root, by, sides[0], sides.count > 1 ? sides[1] : [])
        }
    }
}

/// `by` lets `count` made-up devices in.
func flood(_ by: String, _ count: Int, _ sort: String = "") -> [PersonEntry] {
    (0..<count).map { lets(person("R"), person(by), person("made up \(sort)\($0)")) }
}
/// `by` signs `count` different removals of devices nobody knows.
func strikes(_ by: String, _ count: Int, _ sort: String = "") -> [PersonEntry] {
    (0..<count).map { removes(person("R"), person(by), [person("gone \(sort)\($0)").key]) }
}

/// The list that begins with the first `open` and takes the others in the order given.
func listOf(_ entries: [PersonEntry]) -> PersonList {
    for case .open(let open) in entries { return PersonList(open).joined(entries) }
    fatalError("a test list needs a beginning")
}
func listOf(_ text: String, _ root: Named = person("R")) -> PersonList { listOf(said(text, root)) }

/// The names of some devices, sorted.
func nameList<Keys: Sequence>(_ keys: Keys) -> [String] where Keys.Element == PersonKey { keys.map { nameOfKey[$0] ?? "?" }.sorted() }
/// The names of the devices that are in, as one word.
func names(_ list: PersonList?) -> String? { list.map { nameList($0.standing.now).joined() } }

/// As it is read out of a line from another device.
func overTheLine(_ value: Any) -> Any? { try? Json.parse(Json.write(value)) }

/// What one call with the library costs: its answer, and how often the library was asked.
func cost<T>(_ call: (PersonKey.Library) throws -> T) rethrows -> (got: T, looks: Int) {
    var looks = 0
    let got = try call { key, text, signature in
        looks += 1
        return PersonKey.library(key, text, signature)
    }
    return (got, looks)
}

/// Numbers that come the same way for the same seed.
struct Dice: RandomNumberGenerator {
    private var state: UInt64
    init(_ seed: UInt64) { state = seed }
    mutating func next() -> UInt64 {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return (state ^ state >> 29) &* 0xbf58476d1ce4e5b9
    }
}
