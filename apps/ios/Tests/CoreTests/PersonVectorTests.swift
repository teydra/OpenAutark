// Owns: the proof that the iPhone's rule for a person's device list (My ID: PersonKeys, PersonPoint, PersonEntries, PersonList,
// PersonTaking, PersonProof) answers as the desktop's. It runs every section of the desktop's person-v1.json (embedded, PersonVectors.swift;
// its head, test/link-vectors/person.ts, says what each section is). What that file does not hold is in PersonEntryTests, PersonListTests,
// PersonTakingTests and PersonLooksTests. Never: a network test.
import Foundation
import XCTest
@testable import AutarkCore

final class PersonVectorTests: XCTestCase {
    /// Read and checked once: XCTest makes a new instance of this class for every test.
    private static let file: JSONObject = (try? Json.object(PersonVectors.json)) ?? [:]
    private static let checked: [PersonEntry?] = ((file["entries"] as? [JSONObject]) ?? []).map { PersonEntry($0["entry"]) }
    private var v: JSONObject { PersonVectorTests.file }
    private var entries: [PersonEntry?] { PersonVectorTests.checked }

    private func rows(_ section: String, _ count: Int) throws -> [JSONObject] {
        let found = try XCTUnwrap(v[section] as? [JSONObject], section)
        XCTAssertGreaterThanOrEqual(found.count, count, section)
        return found
    }
    private func why(_ row: JSONObject) -> String { Json.str(row, "why") ?? "" }
    private func key(_ row: JSONObject, _ field: String) throws -> PersonKey { person(try XCTUnwrap(Json.str(row, field), field)).key }

    /// The entries behind the numbers of the file.
    private func numbered(_ value: Any?) throws -> [PersonEntry] {
        try XCTUnwrap(value as? [Any]).map { number in
            let at = Int(try XCTUnwrap(number as? Double))
            return try XCTUnwrap(entries[at], "entry \(at)")
        }
    }
    /// The same as they stand in the file, also one that does not hold.
    private func lines(_ value: Any?) throws -> [Any] {
        let all = try rows("entries", 122)
        return try XCTUnwrap(wanted(value)).map { try XCTUnwrap(all[$0]["entry"]) }
    }
    private func list(_ value: Any?) throws -> PersonList { listOf(try numbered(value)) }
    /// The numbers of the entries a list holds, in its own order.
    private func numbers(_ list: PersonList?) -> [Int]? { list.map { $0.entries.map { entry in entries.firstIndex(of: entry) ?? -1 } } }
    private func wanted(_ value: Any?) -> [Int]? { (value as? [Any])?.map { Int(($0 as? Double) ?? -2) } }
    /// The file says how often the library may be asked at most.
    private func assertLooks(_ looks: Int, _ row: JSONObject) throws { XCTAssertLessThanOrEqual(looks, Int(try XCTUnwrap(row["looks"] as? Double, why(row))), "looks: \(why(row))") }

    func testTheKeysAndTheLimits() throws {
        let keys = try XCTUnwrap(v["keys"] as? JSONObject)
        XCTAssertGreaterThanOrEqual(keys.count, 12)
        for (name, value) in keys {
            let one = try XCTUnwrap(value as? JSONObject, name)
            XCTAssertEqual(Crypto.b64url(Crypto.ed25519Public(seed: hexBytes(Json.str(one, "seed") ?? ""))), Json.str(one, "pub"), name)
            XCTAssertEqual(person(name).text, Json.str(one, "pub"), name)
        }
        let limits = try XCTUnwrap(v["limits"] as? JSONObject)
        XCTAssertEqual(limits.count, 5, "a limit this test does not know")
        for (name, ours) in [("adds", PersonEntry.maxAdds), ("removalsBySigner", PersonList.maxRemovals), ("removalsInAll", PersonList.maxRemovalsInAll), ("linksInARow", PersonProof.maxLinks)] {
            XCTAssertEqual(limits[name] as? Double, Double(ours), name)
        }
        let letters = try XCTUnwrap(wanted(limits["joinCharacters"]))
        XCTAssertEqual(letters.count, 2)
        for (count, holds) in [(letters[0] - 1, false), (letters[0], true), (letters[1], true), (letters[1] + 1, false)] {
            XCTAssertEqual(PersonEntry.join(String(repeating: "x", count: count)) != nil, holds, "\(count) letters")
        }
    }

    func testEveryEntryAndWhatItSigns() throws {
        for (i, row) in try rows("entries", 122).enumerated() {
            XCTAssertEqual(entries[i] != nil, row["holds"] as? Bool, "\(i)")
            guard let entry = entries[i] else { continue }
            XCTAssertEqual(Json.write(entry.json), Json.write(row["entry"]), "\(i)")
            let signed: [String]
            switch entry {
            case .open(let e): signed = [entry.id, PersonEntry.firstText(e.root, e.key)]
            case .add(let e): signed = [entry.id, PersonEntry.joinText(e.root, by: e.by, key: e.key, join: e.join)]
            case .remove, .leave: signed = [entry.id]
            }
            XCTAssertEqual(signed, row["texts"] as? [String], "\(i)")
        }
    }

    func testEveryListInEveryOrder() throws {
        var dice = Dice(1)
        for row in try rows("lists", 22) {
            let given = try numbered(row["entries"])
            for _ in 0..<6 {
                let list = listOf(given.shuffled(using: &dice)), standing = list.standing
                XCTAssertEqual(Double(list.entries.count), row["kept"] as? Double, why(row))
                XCTAssertEqual(nameList(standing.ever), row["ever"] as? [String], why(row))
                XCTAssertEqual(nameList(standing.now), row["in"] as? [String], why(row))
                XCTAssertEqual(standing.finished?.rawValue, row["finished"] as? String, why(row))
                XCTAssertEqual(PersonList.restored(list.entries), list, why(row))
            }
        }
    }

    func testWhatNoDeviceTakes() throws {
        for row in try rows("refused", 42) { XCTAssertNil(PersonEntry(row["entry"]), why(row)) }
    }

    func testEverySpelling() throws {
        let spelling = try XCTUnwrap(v["spelling"] as? JSONObject)
        let sections: [(String, (String) -> Bool)] = [("keys", { PersonKey($0) != nil }), ("signatures", { PersonSignature($0) != nil }), ("joins", { PersonEntry.join($0) != nil }), ("numbers", { PersonNumber.isNumber($0) })]
        XCTAssertEqual(spelling.count, sections.count)
        for (name, holds) in sections {
            let texts = try XCTUnwrap(spelling[name] as? JSONObject, name)
            XCTAssertGreaterThan(texts.count, 3, name)
            for (text, wanted) in texts { XCTAssertEqual(holds(text), wanted as? Bool, "\(name): \(text)") }
        }
    }

    /// Libraries answer differently to these signatures, and this test runs on Linux, not with Apple's library. So the rule has to give the
    /// answer whatever the library says to the odd ones: here with the library as it is and with one that takes everything.
    func testSignaturesOnWhichLibrariesDiffer() throws {
        let cases = try rows("library", 25)
        XCTAssertEqual(cases.filter { $0["holds"] as? Bool == true }.count, 1, "only the ordinary one")
        for row in cases {
            let key = try XCTUnwrap(PersonKey(row["key"]), why(row)), signature = try XCTUnwrap(PersonSignature(row["sig"]), why(row))
            let text = try XCTUnwrap(Json.str(row, "text")), holds = try XCTUnwrap(row["holds"] as? Bool)
            XCTAssertEqual(key.signed(text, signature), holds, why(row))
            for _ in 0..<2 { XCTAssertEqual(key.signed(text, signature, library: { _, _, _ in true }), holds, "with a library that takes everything: \(why(row))") }
            XCTAssertFalse(key.signed(text, signature, library: { _, _, _ in false }), "its no counts: \(why(row))")
        }
    }

    /// What the group order times a point shows, for every kind of point there is: our own arithmetic stands behind every signature.
    func testWhichPointsLieInTheMainGroup() throws {
        var count = 0
        for row in try rows("points", 9) {
            for (side, isIn) in [("inside", true), ("outside", false)] {
                for text in try XCTUnwrap(row[side] as? [String], why(row)) {
                    XCTAssertEqual(PersonPoint.isInMainGroup(try XCTUnwrap(Crypto.fromB64url(text), text)), isIn, "\(why(row)): \(text)")
                    count += 1
                }
            }
        }
        XCTAssertGreaterThanOrEqual(count, 413)
    }

    func testWhatADeviceTakes() throws {
        for row in try rows("takes", 19) {
            let held = try list(row["holds"]), given = try lines(row["given"]), me = try key(row, "me"), from = try key(row, "from")
            let (taken, looks) = cost { held.take(given, me: me, from: from, library: $0) }
            try assertLooks(looks, row)
            XCTAssertEqual(taken?.stopped, row["stopped"] as? Bool, why(row))
            XCTAssertEqual(numbers(taken?.list), wanted(row["list"]), why(row))
            XCTAssertEqual(taken.map { Double($0.refused) }, row["refused"] as? Double, why(row))
            XCTAssertEqual(taken.map { nameList($0.list.standing.now) }, row["in"] as? [String], why(row))
        }
    }

    func testJoiningAPerson() throws {
        for row in try rows("joins", 22) {
            let me = try key(row, "me"), by = try key(row, "by"), root = try key(row, "root"), given = try lines(row["given"])
            let had = try numbered(row["held"]), held = had.isEmpty ? nil : listOf(had)
            let told = try XCTUnwrap(row["told"] as? [Any]).map { try lines($0) }
            let (joined, looks) = cost { library in
                PersonList.first(given, root: root, me: me, by: by, library: library)?.joinList(me: me, by: by, held: held, told: told, library: library)
            }
            try assertLooks(looks, row)
            switch joined {
            case nil: XCTAssertEqual(row["list"] as? String, "refused", why(row))
            case .failure(let reason)?: XCTAssertEqual(row["list"] as? String, reason.rawValue, why(row))
            case .success(let list)?: XCTAssertEqual(numbers(list), wanted(row["list"]), why(row))
            }
        }
    }

    func testWhatADeviceGives() throws {
        for row in try rows("gives", 10) {
            let given = try list(row["holds"]).give(me: try key(row, "me"), to: try key(row, "to"))
            let says = row["says"] as? JSONObject
            switch given {
            case nil: XCTAssertNil(says, why(row))
            case .list(let entries)?: XCTAssertEqual(entries, try numbered(says?["list"]), why(row))
            case .notice(let notice)?:
                XCTAssertEqual(notice.chain.entries, try numbered(says?["chain"]), why(row))
                XCTAssertEqual([PersonEntry.remove(notice.removal)], try numbered([try XCTUnwrap(says?["removal"])]), why(row))
            }
        }
    }

    func testWhatADeviceHears() throws {
        for row in try rows("hears", 13) {
            let notice: JSONObject = ["chain": try lines(row["chain"]) + (row["beside"] as? [Any] ?? []), "removal": try XCTUnwrap(try lines([try XCTUnwrap(row["removal"])]).first)]
            let held = try list(row["holds"]), me = try key(row, "me"), from = try key(row, "from")
            let (heard, looks) = cost { held.hear(notice, me: me, from: from, library: $0) }
            try assertLooks(looks, row)
            XCTAssertEqual(numbers(heard), wanted(row["list"]), why(row))
        }
    }

    func testTheQuestionBeforeARemoval() throws {
        for (i, row) in try rows("asks", 7).enumerated() {
            let held = try list(row["holds"]), me = try key(row, "me"), target = try key(row, "target")
            let falls = try XCTUnwrap(row["falls"] as? [JSONObject]).map { PersonList.Falls(key: try key($0, "key"), by: try key($0, "by")) }
            XCTAssertEqual(held.fallsWith(target, me: me), falls, "\(i)")
            func keys(_ field: String) throws -> [PersonKey] { try XCTUnwrap(row[field] as? [String], field).map { person($0).key } }
            XCTAssertEqual(held.removal(of: target, me: me, mine: try keys("ticked")), .sign(out: try keys("out"), stay: try keys("stay")), "\(i)")
        }
    }

    func testTheProofForTheMeetingServer() throws {
        for row in try rows("proofs", 3) {
            let own = try key(row, "key"), proof = try XCTUnwrap(PersonProof(of: own, in: try list(row["holds"])))
            XCTAssertEqual(Json.write(proof.json), Json.write(row["proof"]))
            XCTAssertEqual(PersonProof(row["proof"], for: own), proof)
        }
        for row in try rows("people", 2) {
            let long = PersonNumber.long(try key(row, "root")), number = try XCTUnwrap(Json.str(row, "number"))
            XCTAssertEqual(long, Json.str(row, "long"))
            XCTAssertEqual(PersonNumber.digits(long), number)
            XCTAssertTrue(PersonNumber.isNumber(number))
        }
    }

    func testTheProofsADeviceMayShow() throws {
        let cases = try rows("shown", 17)
        XCTAssertEqual(cases.filter { $0["holds"] as? Bool == true }.count, 4)
        for row in cases {
            let holds = try XCTUnwrap(row["holds"] as? Bool), key = PersonKey(row["key"])
            guard let key else { XCTAssertFalse(holds, why(row)); continue } // not even spelled like a key: there is nobody to ask for
            XCTAssertEqual(PersonProof(row["proof"], for: key) != nil, holds, why(row))
        }
    }

    func testNoSectionIsLeftOut() {
        XCTAssertEqual(v.keys.sorted(), ["asks", "entries", "gives", "hears", "joins", "keys", "library", "limits", "lists", "people", "points", "proofs", "refused", "shown", "spelling", "takes"])
    }
}
